import type { BotContext } from "../bot.js";
import * as store from "../store.js";
import { formatSessionListItem, escapeHtml, formatCost } from "../format.js";

export async function sessionsCommand(ctx: BotContext): Promise<void> {
  const sessions = store.listSessions({ limit: 10 });

  if (sessions.length === 0) {
    await ctx.reply("No sessions yet. Send a message to start one!");
    return;
  }

  const lines = sessions.map((s, i) => formatSessionListItem(s, i));
  await ctx.reply(
    `<b>Recent Sessions</b>\n\n${lines.join("\n\n")}\n\n` +
      `Use <code>/resume &lt;id&gt;</code> to continue a session.`,
    { parse_mode: "HTML" }
  );
}

export async function resumeCommand(ctx: BotContext): Promise<void> {
  const args = ctx.match as string;
  if (!args) {
    await ctx.reply(
      "Usage: <code>/resume &lt;session-id&gt;</code>\n\nUse /sessions to see available sessions.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const sessionIdPrefix = args.trim().toLowerCase();

  // Try exact match first, then prefix match
  let session = store.getSession(sessionIdPrefix);
  if (!session) {
    const all = store.listSessions({ limit: 50 });
    session = all.find((s) => s.id.toLowerCase().startsWith(sessionIdPrefix));
  }

  if (!session) {
    await ctx.reply(`Session not found: <code>${escapeHtml(sessionIdPrefix)}</code>`, {
      parse_mode: "HTML",
    });
    return;
  }

  // Set as active session in context
  ctx.session.activeSessionId = session.id;
  ctx.session.cwd = session.cwd;
  ctx.session.model = session.model;

  const msgs = store.getMessages(session.id, { limit: 5 });
  const recentPreview = msgs
    .slice(-3)
    .map((m) => {
      const prefix = m.role === "user" ? "You" : "Claude";
      const text = m.content.length > 80 ? m.content.slice(0, 77) + "..." : m.content;
      return `<b>${prefix}:</b> ${escapeHtml(text)}`;
    })
    .join("\n");

  await ctx.reply(
    `<b>Session resumed</b>\n\n` +
      `ID: <code>${session.id.slice(0, 8)}</code>\n` +
      `Project: <code>${escapeHtml(session.cwd)}</code>\n` +
      `Model: <code>${escapeHtml(session.model)}</code>\n` +
      `Messages: ${session.message_count} | Cost: ${formatCost(session.total_cost_usd)}\n\n` +
      `<b>Recent messages:</b>\n${recentPreview || "None"}\n\n` +
      `Send a message to continue this conversation.`,
    { parse_mode: "HTML" }
  );
}

export async function newSessionCommand(ctx: BotContext): Promise<void> {
  // Deactivate current session if any
  if (ctx.session.activeSessionId) {
    store.deactivateSession(ctx.session.activeSessionId);
  }

  ctx.session.activeSessionId = undefined;

  await ctx.reply(
    "New session started. Send a message to begin.\n\n" +
      `Working directory: <code>${escapeHtml(ctx.session.cwd)}</code>\n` +
      `Model: <code>${escapeHtml(ctx.session.model)}</code>`,
    { parse_mode: "HTML" }
  );
}
