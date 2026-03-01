import fs from "node:fs";
import type { BotContext } from "../bot.js";
import { getAllowedProjects, DEFAULT_CWD } from "../config.js";
import { escapeHtml } from "../format.js";

export async function projectCommand(ctx: BotContext): Promise<void> {
  const args = (ctx.match as string)?.trim();

  if (!args) {
    await ctx.reply(
      `Current project directory: <code>${escapeHtml(ctx.session.cwd)}</code>\n\n` +
        `Usage: <code>/project &lt;name-or-path&gt;</code>\n` +
        `Use /projects to see available projects.`,
      { parse_mode: "HTML" }
    );
    return;
  }

  const projects = getAllowedProjects();

  // Try named project first
  if (projects.has(args)) {
    const dir = projects.get(args)!;
    ctx.session.cwd = dir;
    await ctx.reply(
      `Switched to project <b>${escapeHtml(args)}</b>\n` +
        `Directory: <code>${escapeHtml(dir)}</code>`,
      { parse_mode: "HTML" }
    );
    return;
  }

  // Try as a direct path (must exist and be within allowed paths)
  const resolvedPath = args.startsWith("/") ? args : `${DEFAULT_CWD}/${args}`;

  if (!fs.existsSync(resolvedPath)) {
    await ctx.reply(
      `Directory not found: <code>${escapeHtml(resolvedPath)}</code>\n\n` +
        `Available projects:\n` +
        Array.from(projects.entries())
          .map(([name, dir]) => `  • <code>${escapeHtml(name)}</code> → <code>${escapeHtml(dir)}</code>`)
          .join("\n"),
      { parse_mode: "HTML" }
    );
    return;
  }

  ctx.session.cwd = resolvedPath;
  await ctx.reply(
    `Working directory set to: <code>${escapeHtml(resolvedPath)}</code>`,
    { parse_mode: "HTML" }
  );
}

export async function projectsCommand(ctx: BotContext): Promise<void> {
  const projects = getAllowedProjects();

  if (projects.size === 0) {
    await ctx.reply(
      "No named projects configured.\n\n" +
        "Set <code>ALLOWED_PROJECTS</code> env var to configure projects.\n" +
        `Format: <code>name1=/path/to/project1,name2=/path/to/project2</code>\n\n` +
        `Current directory: <code>${escapeHtml(ctx.session.cwd)}</code>`,
      { parse_mode: "HTML" }
    );
    return;
  }

  const lines: string[] = [];
  for (const [name, dir] of projects) {
    const exists = fs.existsSync(dir);
    const status = exists ? "✓" : "✗";
    const current = ctx.session.cwd === dir ? " ← current" : "";
    lines.push(
      `${status} <b>${escapeHtml(name)}</b> → <code>${escapeHtml(dir)}</code>${current}`
    );
  }

  await ctx.reply(
    `<b>Available Projects</b>\n\n${lines.join("\n")}\n\n` +
      `Use <code>/project &lt;name&gt;</code> to switch.`,
    { parse_mode: "HTML" }
  );
}
