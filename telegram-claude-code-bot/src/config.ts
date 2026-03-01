import { config } from "dotenv";
import path from "node:path";
import fs from "node:fs";

config();

function required(name: string): string {
  const val = process.env[name];
  if (!val) {
    console.error(`Missing required environment variable: ${name}`);
    process.exit(1);
  }
  return val;
}

/** Telegram bot token from @BotFather */
export const TELEGRAM_BOT_TOKEN = required("TELEGRAM_BOT_TOKEN");

/** Your Telegram user ID - only this user can interact with the bot */
export const TELEGRAM_USER_ID = Number(required("TELEGRAM_USER_ID"));

/** Anthropic API key */
export const ANTHROPIC_API_KEY = required("ANTHROPIC_API_KEY");

/** Default Claude model */
export const DEFAULT_MODEL = process.env.DEFAULT_MODEL || "sonnet";

/** Default permission mode for Claude sessions */
export const PERMISSION_MODE = (process.env.PERMISSION_MODE || "bypassPermissions") as
  | "default"
  | "acceptEdits"
  | "bypassPermissions";

/** Max budget per session in USD (0 = unlimited) */
export const MAX_BUDGET_USD = Number(process.env.MAX_BUDGET_USD || "0") || undefined;

/** Data directory for SQLite DB and file storage */
export const DATA_DIR = process.env.DATA_DIR || "/data";

/** SQLite database path */
export const DB_PATH = path.join(DATA_DIR, "sessions.db");

/** Temporary file storage for uploads */
export const FILES_DIR = path.join(DATA_DIR, "files");

/** Default working directory for Claude sessions */
export const DEFAULT_CWD = process.env.DEFAULT_CWD || "/projects";

/**
 * Parse ALLOWED_PROJECTS env var.
 * Format: name1=/path/to/project1,name2=/path/to/project2
 * These become selectable projects and their paths are bind-mounted.
 */
export function getAllowedProjects(): Map<string, string> {
  const raw = process.env.ALLOWED_PROJECTS || "";
  const projects = new Map<string, string>();
  if (!raw) return projects;

  for (const entry of raw.split(",")) {
    const eq = entry.indexOf("=");
    if (eq === -1) continue;
    const name = entry.slice(0, eq).trim();
    const dir = entry.slice(eq + 1).trim();
    if (name && dir) {
      projects.set(name, dir);
    }
  }
  return projects;
}

/**
 * Parse MCP_SERVERS env var.
 * Format: JSON object matching Claude Code SDK McpServerConfig format.
 * Example: {"github":{"command":"npx","args":["-y","@modelcontextprotocol/server-github"]}}
 */
export function getMcpServers(): Record<string, unknown> | undefined {
  const raw = process.env.MCP_SERVERS;
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.error("Failed to parse MCP_SERVERS env var:", err);
    return undefined;
  }
}

/**
 * Parse ALLOWED_TOOLS env var.
 * Format: comma-separated list of tool names.
 * Defaults to all standard Claude Code tools + MCP wildcards.
 */
export function getAllowedTools(): string[] {
  const raw = process.env.ALLOWED_TOOLS;
  if (raw) return raw.split(",").map((t) => t.trim());

  return [
    "Read",
    "Write",
    "Edit",
    "Bash",
    "Glob",
    "Grep",
    "WebSearch",
    "WebFetch",
    "TodoWrite",
    "NotebookEdit",
    "Agent",
    "mcp__*",
  ];
}

/** Streaming update interval in ms for Telegram message edits */
export const STREAM_UPDATE_INTERVAL_MS = Number(process.env.STREAM_UPDATE_INTERVAL_MS || "800");

/** Max Telegram message length (API limit is 4096) */
export const MAX_MESSAGE_LENGTH = 4000;

/** System prompt append - extra instructions added to Claude's system prompt */
export const SYSTEM_PROMPT_APPEND = process.env.SYSTEM_PROMPT_APPEND || "";

/** Ensure data directories exist */
export function ensureDataDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(FILES_DIR, { recursive: true });
}
