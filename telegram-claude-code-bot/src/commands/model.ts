import type { BotContext } from "../bot.js";
import { escapeHtml } from "../format.js";

const KNOWN_MODELS = [
  "claude-opus-4-6",
  "claude-sonnet-4-6",
  "claude-haiku-4-5-20251001",
  "sonnet",
  "opus",
  "haiku",
];

export async function modelCommand(ctx: BotContext): Promise<void> {
  const args = (ctx.match as string)?.trim();

  if (!args) {
    await ctx.reply(
      `Current model: <code>${escapeHtml(ctx.session.model)}</code>\n\n` +
        `Usage: <code>/model &lt;model-name&gt;</code>\n\n` +
        `Common models:\n` +
        KNOWN_MODELS.map((m) => `  • <code>${m}</code>`).join("\n"),
      { parse_mode: "HTML" }
    );
    return;
  }

  ctx.session.model = args;
  await ctx.reply(`Model set to: <code>${escapeHtml(args)}</code>`, {
    parse_mode: "HTML",
  });
}
