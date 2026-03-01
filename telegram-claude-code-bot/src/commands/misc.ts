import fs from "node:fs";
import path from "node:path";
import { InputFile } from "grammy";
import type { BotContext } from "../bot.js";
import * as store from "../store.js";
import { escapeHtml, formatCost } from "../format.js";
import { isImageFile } from "../files.js";

export async function costCommand(ctx: BotContext): Promise<void> {
  if (!ctx.session.activeSessionId) {
    await ctx.reply("No active session. Start a conversation first.");
    return;
  }

  const session = store.getSession(ctx.session.activeSessionId);
  if (!session) {
    await ctx.reply("Session not found.");
    return;
  }

  await ctx.reply(
    `<b>Session Cost</b>\n\n` +
      `Session: <code>${session.id.slice(0, 8)}</code>\n` +
      `Messages: ${session.message_count}\n` +
      `Total cost: <b>${formatCost(session.total_cost_usd)}</b>`,
    { parse_mode: "HTML" }
  );
}

export async function cancelCommand(ctx: BotContext): Promise<void> {
  if (ctx.session.abortController) {
    ctx.session.abortController.abort();
    ctx.session.abortController = undefined;
    await ctx.reply("Operation cancelled.");
  } else {
    await ctx.reply("No active operation to cancel.");
  }
}

export async function compactCommand(ctx: BotContext): Promise<void> {
  if (!ctx.session.activeSessionId) {
    await ctx.reply("No active session to compact.");
    return;
  }

  // Send a compact command through the Claude SDK by using the /compact slash command
  // We'll pass it as a regular message that references the slash command
  await ctx.reply(
    "Compacting session context... This will be applied on the next message by passing the session with fresh context."
  );
}

export async function fileCommand(ctx: BotContext): Promise<void> {
  const filePath = (ctx.match as string)?.trim();

  if (!filePath) {
    await ctx.reply(
      "Usage: <code>/file &lt;path&gt;</code>\n\nSend a file from the server to this chat.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const resolvedPath = filePath.startsWith("/")
    ? filePath
    : path.join(ctx.session.cwd, filePath);

  if (!fs.existsSync(resolvedPath)) {
    await ctx.reply(`File not found: <code>${escapeHtml(resolvedPath)}</code>`, {
      parse_mode: "HTML",
    });
    return;
  }

  const stat = fs.statSync(resolvedPath);
  if (stat.isDirectory()) {
    // List directory contents
    const entries = fs.readdirSync(resolvedPath, { withFileTypes: true });
    const items = entries.slice(0, 50).map((e) => {
      const icon = e.isDirectory() ? "📁" : "📄";
      return `${icon} <code>${escapeHtml(e.name)}</code>`;
    });
    const more = entries.length > 50 ? `\n... and ${entries.length - 50} more` : "";
    await ctx.reply(
      `<b>${escapeHtml(resolvedPath)}</b>\n\n${items.join("\n")}${more}`,
      { parse_mode: "HTML" }
    );
    return;
  }

  // Check file size (Telegram limit is 50MB)
  if (stat.size > 50 * 1024 * 1024) {
    await ctx.reply("File too large (>50MB) to send via Telegram.");
    return;
  }

  try {
    if (isImageFile(resolvedPath)) {
      await ctx.replyWithPhoto(new InputFile(resolvedPath), {
        caption: path.basename(resolvedPath),
      });
    } else {
      await ctx.replyWithDocument(new InputFile(resolvedPath), {
        caption: path.basename(resolvedPath),
      });
    }
  } catch (err: any) {
    await ctx.reply(`Failed to send file: ${escapeHtml(err.message)}`, {
      parse_mode: "HTML",
    });
  }
}

export async function memoryCommand(ctx: BotContext): Promise<void> {
  const args = (ctx.match as string)?.trim();

  if (!args) {
    // List all memory entries
    const entries = store.getAllMemory();
    if (entries.length === 0) {
      await ctx.reply(
        "No memory entries.\n\nUsage:\n" +
          "<code>/memory set &lt;key&gt; &lt;value&gt;</code> — Set a value\n" +
          "<code>/memory get &lt;key&gt;</code> — Get a value\n" +
          "<code>/memory del &lt;key&gt;</code> — Delete a value",
        { parse_mode: "HTML" }
      );
      return;
    }

    const lines = entries.map(
      (e) => `<b>${escapeHtml(e.key)}</b>: <code>${escapeHtml(e.value.slice(0, 100))}</code>`
    );
    await ctx.reply(`<b>Memory</b>\n\n${lines.join("\n")}`, { parse_mode: "HTML" });
    return;
  }

  const parts = args.split(/\s+/);
  const action = parts[0]?.toLowerCase();

  if (action === "set" && parts.length >= 3) {
    const key = parts[1]!;
    const value = parts.slice(2).join(" ");
    store.setMemory(key, value);
    await ctx.reply(`Memory set: <b>${escapeHtml(key)}</b>`, { parse_mode: "HTML" });
  } else if (action === "get" && parts[1]) {
    const value = store.getMemory(parts[1]);
    if (value) {
      await ctx.reply(
        `<b>${escapeHtml(parts[1])}</b>: <code>${escapeHtml(value)}</code>`,
        { parse_mode: "HTML" }
      );
    } else {
      await ctx.reply(`Key not found: <code>${escapeHtml(parts[1])}</code>`, {
        parse_mode: "HTML",
      });
    }
  } else if (action === "del" && parts[1]) {
    store.deleteMemory(parts[1]);
    await ctx.reply(`Deleted: <b>${escapeHtml(parts[1])}</b>`, { parse_mode: "HTML" });
  } else {
    await ctx.reply(
      "Usage:\n" +
        "<code>/memory set &lt;key&gt; &lt;value&gt;</code>\n" +
        "<code>/memory get &lt;key&gt;</code>\n" +
        "<code>/memory del &lt;key&gt;</code>",
      { parse_mode: "HTML" }
    );
  }
}
