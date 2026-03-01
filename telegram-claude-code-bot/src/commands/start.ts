import type { BotContext } from "../bot.js";
import { getAllowedProjects } from "../config.js";
import { escapeHtml } from "../format.js";

export async function startCommand(ctx: BotContext): Promise<void> {
  const projects = getAllowedProjects();
  let projectList = "";
  if (projects.size > 0) {
    projectList = "\n\n<b>Available projects:</b>\n";
    for (const [name, dir] of projects) {
      projectList += `  • <code>${escapeHtml(name)}</code> → <code>${escapeHtml(dir)}</code>\n`;
    }
    projectList += `\nUse /project &lt;name&gt; to switch.`;
  }

  await ctx.reply(
    `<b>Claude Code Telegram Bot</b>\n\n` +
      `Chat with Claude Code from anywhere. Your messages are sent to a Claude Code session running on your server.\n\n` +
      `<b>Commands:</b>\n` +
      `/new — Start a new session\n` +
      `/sessions — List recent sessions\n` +
      `/resume &lt;id&gt; — Resume a session\n` +
      `/project &lt;name&gt; — Switch project/working dir\n` +
      `/projects — List available projects\n` +
      `/model &lt;name&gt; — Change model\n` +
      `/cost — Show current session cost\n` +
      `/cancel — Cancel current operation\n` +
      `/compact — Compact session context\n` +
      `/file &lt;path&gt; — Send a file from server\n` +
      `/memory — View/set persistent memory\n` +
      `/help — Show this help message\n` +
      projectList,
    { parse_mode: "HTML" }
  );
}

export async function helpCommand(ctx: BotContext): Promise<void> {
  return startCommand(ctx);
}
