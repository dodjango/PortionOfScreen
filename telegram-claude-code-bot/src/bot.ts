import { Bot, Context, session, InputFile, type SessionFlavor } from "grammy";
import {
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_USER_ID,
  DEFAULT_CWD,
  DEFAULT_MODEL,
  STREAM_UPDATE_INTERVAL_MS,
  MAX_MESSAGE_LENGTH,
} from "./config.js";
import * as claude from "./claude.js";
import * as store from "./store.js";
import {
  claudeToTelegramHtml,
  splitMessage,
  formatCost,
  formatDuration,
  escapeHtml,
} from "./format.js";
import { downloadTelegramFile, cleanupOldFiles } from "./files.js";

// --- Session data stored per-chat ---

export interface SessionData {
  /** Current active conversation session ID */
  activeSessionId: string | undefined;
  /** Current working directory */
  cwd: string;
  /** Current model */
  model: string;
  /** Abort controller for current operation */
  abortController: AbortController | undefined;
  /** Whether bot is currently processing */
  busy: boolean;
}

export type BotContext = Context & SessionFlavor<SessionData>;

function initialSessionData(): SessionData {
  return {
    activeSessionId: undefined,
    cwd: DEFAULT_CWD,
    model: DEFAULT_MODEL,
    busy: false,
    abortController: undefined,
  };
}

export function createBot(): Bot<BotContext> {
  const bot = new Bot<BotContext>(TELEGRAM_BOT_TOKEN);

  // --- Session middleware (in-memory, persisted to SQLite on important events) ---
  bot.use(
    session({
      initial: initialSessionData,
    })
  );

  // --- Auth middleware: only allow configured user ---
  bot.use(async (ctx, next) => {
    if (ctx.from?.id !== TELEGRAM_USER_ID) {
      if (ctx.message) {
        await ctx.reply("Unauthorized. This bot is private.");
      }
      return;
    }
    await next();
  });

  // --- Register commands ---
  registerCommands(bot);

  // --- Handle messages (text, photos, documents) ---
  bot.on("message:text", handleTextMessage);
  bot.on("message:photo", handlePhotoMessage);
  bot.on("message:document", handleDocumentMessage);

  // --- Error handler ---
  bot.catch(async (err) => {
    console.error("Bot error:", err);
    try {
      await err.ctx.reply(`Error: ${(err.error as Error)?.message || "Unknown error"}`);
    } catch {
      // Ignore send errors
    }
  });

  // Schedule periodic cleanup
  setInterval(cleanupOldFiles, 60 * 60 * 1000);

  return bot;
}

function registerCommands(bot: Bot<BotContext>): void {
  // Dynamic imports to avoid circular deps
  bot.command("start", async (ctx) => {
    const { startCommand } = await import("./commands/start.js");
    await startCommand(ctx);
  });

  bot.command("help", async (ctx) => {
    const { helpCommand } = await import("./commands/start.js");
    await helpCommand(ctx);
  });

  bot.command("new", async (ctx) => {
    const { newSessionCommand } = await import("./commands/sessions.js");
    await newSessionCommand(ctx);
  });

  bot.command("sessions", async (ctx) => {
    const { sessionsCommand } = await import("./commands/sessions.js");
    await sessionsCommand(ctx);
  });

  bot.command("resume", async (ctx) => {
    const { resumeCommand } = await import("./commands/sessions.js");
    await resumeCommand(ctx);
  });

  bot.command("project", async (ctx) => {
    const { projectCommand } = await import("./commands/project.js");
    await projectCommand(ctx);
  });

  bot.command("projects", async (ctx) => {
    const { projectsCommand } = await import("./commands/project.js");
    await projectsCommand(ctx);
  });

  bot.command("model", async (ctx) => {
    const { modelCommand } = await import("./commands/model.js");
    await modelCommand(ctx);
  });

  bot.command("cost", async (ctx) => {
    const { costCommand } = await import("./commands/misc.js");
    await costCommand(ctx);
  });

  bot.command("cancel", async (ctx) => {
    const { cancelCommand } = await import("./commands/misc.js");
    await cancelCommand(ctx);
  });

  bot.command("compact", async (ctx) => {
    const { compactCommand } = await import("./commands/misc.js");
    await compactCommand(ctx);
  });

  bot.command("file", async (ctx) => {
    const { fileCommand } = await import("./commands/misc.js");
    await fileCommand(ctx);
  });

  bot.command("memory", async (ctx) => {
    const { memoryCommand } = await import("./commands/misc.js");
    await memoryCommand(ctx);
  });
}

// --- Message handlers ---

async function handleTextMessage(ctx: BotContext): Promise<void> {
  const text = ctx.message?.text;
  if (!text) return;

  // Skip if it's a command (already handled)
  if (text.startsWith("/")) return;

  await processUserMessage(ctx, text);
}

async function handlePhotoMessage(ctx: BotContext): Promise<void> {
  const photo = ctx.message?.photo;
  if (!photo || photo.length === 0) return;

  // Get the largest photo
  const largest = photo[photo.length - 1]!;
  const statusMsg = await ctx.reply("📥 Downloading image...");

  try {
    const localPath = await downloadTelegramFile(ctx.api, largest.file_id, "photo.jpg");
    const caption = ctx.message?.caption || "";
    const prompt = caption
      ? `[User sent an image saved at ${localPath}]\n\n${caption}`
      : `[User sent an image saved at ${localPath}]. Please analyze this image.`;

    await ctx.api.deleteMessage(ctx.chat!.id, statusMsg.message_id).catch(() => {});
    await processUserMessage(ctx, prompt);
  } catch (err: any) {
    await ctx.api.editMessageText(
      ctx.chat!.id,
      statusMsg.message_id,
      `Failed to download image: ${err.message}`
    );
  }
}

async function handleDocumentMessage(ctx: BotContext): Promise<void> {
  const doc = ctx.message?.document;
  if (!doc) return;

  const statusMsg = await ctx.reply(`📥 Downloading ${doc.file_name || "file"}...`);

  try {
    const localPath = await downloadTelegramFile(ctx.api, doc.file_id, doc.file_name || undefined);
    const caption = ctx.message?.caption || "";
    const prompt = caption
      ? `[User sent a file: ${doc.file_name || "unknown"}, saved at ${localPath}]\n\n${caption}`
      : `[User sent a file: ${doc.file_name || "unknown"}, saved at ${localPath}]. Please review this file.`;

    await ctx.api.deleteMessage(ctx.chat!.id, statusMsg.message_id).catch(() => {});
    await processUserMessage(ctx, prompt);
  } catch (err: any) {
    await ctx.api.editMessageText(
      ctx.chat!.id,
      statusMsg.message_id,
      `Failed to download file: ${err.message}`
    );
  }
}

// --- Core message processing ---

async function processUserMessage(ctx: BotContext, prompt: string): Promise<void> {
  if (ctx.session.busy) {
    await ctx.reply("⏳ Still processing previous message. Use /cancel to abort it.");
    return;
  }

  ctx.session.busy = true;
  const abortController = new AbortController();
  ctx.session.abortController = abortController;

  // Send initial "thinking" message
  const thinkingMsg = await ctx.reply("💭 <i>Thinking...</i>", { parse_mode: "HTML" });
  const chatId = ctx.chat!.id;
  const messageId = thinkingMsg.message_id;

  let lastUpdateText = "";
  let lastUpdateTime = 0;
  let activeTools: string[] = [];
  let accumulatedText = "";

  // Track sent continuation messages for long responses
  const sentMessages: number[] = [messageId];
  let currentMessageText = "";

  const callbacks: claude.StreamCallbacks = {
    onText: (fullText: string, _delta: string) => {
      accumulatedText = fullText;

      const now = Date.now();
      if (now - lastUpdateTime < STREAM_UPDATE_INTERVAL_MS) return;
      lastUpdateTime = now;

      scheduleUpdate();
    },
    onToolUse: (toolName: string, status: "start" | "end") => {
      if (status === "start") {
        activeTools = [...new Set([...activeTools, toolName])];
      } else {
        activeTools = activeTools.filter((t) => t !== toolName);
      }
      scheduleUpdate();
    },
    onStatus: (_status: string) => {
      // Could show initialization status
    },
  };

  let updateScheduled = false;

  function scheduleUpdate(): void {
    if (updateScheduled) return;
    updateScheduled = true;
    setTimeout(() => {
      updateScheduled = false;
      doUpdate().catch(console.error);
    }, 100);
  }

  async function doUpdate(): Promise<void> {
    if (!accumulatedText) return;

    let displayText = claudeToTelegramHtml(accumulatedText);

    // Add tool indicator
    if (activeTools.length > 0) {
      const toolStr = activeTools.map((t) => `<code>${escapeHtml(t)}</code>`).join(" ");
      displayText = `🔧 ${toolStr}\n\n${displayText}`;
    }

    // Truncate for current message if too long
    if (displayText.length > MAX_MESSAGE_LENGTH) {
      // We'll handle splitting in the final send
      displayText = displayText.slice(0, MAX_MESSAGE_LENGTH - 20) + "\n\n<i>...</i>";
    }

    if (displayText === lastUpdateText) return;
    lastUpdateText = displayText;

    try {
      await ctx.api.editMessageText(chatId, messageId, displayText, {
        parse_mode: "HTML",
      });
    } catch (err: any) {
      // Telegram may reject if message hasn't changed or is too frequent
      // Also try without parse mode if HTML is invalid
      if (err.message?.includes("can't parse")) {
        try {
          const plainText = accumulatedText.slice(0, MAX_MESSAGE_LENGTH);
          await ctx.api.editMessageText(chatId, messageId, plainText);
        } catch {
          // Give up on this update
        }
      }
    }
  }

  try {
    let response: claude.ClaudeResponse;

    if (ctx.session.activeSessionId) {
      // Continue existing session
      response = await claude.continueConversation({
        localSessionId: ctx.session.activeSessionId,
        prompt,
        signal: abortController.signal,
        callbacks,
      });
    } else {
      // Start new session
      const result = await claude.startConversation({
        prompt,
        cwd: ctx.session.cwd,
        model: ctx.session.model,
        signal: abortController.signal,
        callbacks,
      });
      response = result.response;
      ctx.session.activeSessionId = result.localSessionId;
    }

    // Send final response
    const finalHtml = claudeToTelegramHtml(response.text || "(no response)");
    const chunks = splitMessage(finalHtml);

    // Update the first message with the first chunk
    const footer =
      `\n\n<i>${formatCost(response.costUsd)} · ${formatDuration(response.durationMs)}</i>` +
      (response.interrupted ? " · ⚠️ interrupted" : "");

    const firstChunk = chunks.length === 1
      ? chunks[0]! + footer
      : chunks[0]!;

    try {
      await ctx.api.editMessageText(chatId, messageId, firstChunk, {
        parse_mode: "HTML",
      });
    } catch {
      // Fallback to plain text
      await ctx.api.editMessageText(
        chatId,
        messageId,
        response.text?.slice(0, MAX_MESSAGE_LENGTH) || "(no response)"
      ).catch(() => {});
    }

    // Send remaining chunks as new messages
    for (let i = 1; i < chunks.length; i++) {
      const isLast = i === chunks.length - 1;
      const chunkText = isLast ? chunks[i]! + footer : chunks[i]!;
      try {
        await ctx.api.sendMessage(chatId, chunkText, { parse_mode: "HTML" });
      } catch {
        // Fallback without HTML
        await ctx.api.sendMessage(chatId, chunks[i]!).catch(() => {});
      }
    }
  } catch (err: any) {
    const errMsg = err.message || "Unknown error";
    try {
      await ctx.api.editMessageText(
        chatId,
        messageId,
        `❌ <b>Error:</b> ${escapeHtml(errMsg)}`,
        { parse_mode: "HTML" }
      );
    } catch {
      await ctx.api.editMessageText(chatId, messageId, `Error: ${errMsg}`).catch(() => {});
    }
  } finally {
    ctx.session.busy = false;
    ctx.session.abortController = undefined;
  }
}
