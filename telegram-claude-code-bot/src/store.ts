import Database from "better-sqlite3";
import { DB_PATH, ensureDataDirs } from "./config.js";

export interface StoredSession {
  id: string;
  /** Claude SDK session ID (for resuming) */
  claude_session_id: string;
  /** Display title / summary */
  title: string;
  /** Project path (working directory) */
  cwd: string;
  /** Model used */
  model: string;
  /** Total cost in USD */
  total_cost_usd: number;
  /** Message count */
  message_count: number;
  /** Created timestamp (ISO) */
  created_at: string;
  /** Last activity timestamp (ISO) */
  updated_at: string;
  /** Whether session is still active / can be resumed */
  active: number;
}

export interface StoredMessage {
  id: number;
  session_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  /** Telegram message ID (for editing) */
  telegram_message_id: number | null;
  /** Cost of this turn in USD */
  cost_usd: number;
  created_at: string;
}

export interface MemoryEntry {
  id: number;
  key: string;
  value: string;
  created_at: string;
  updated_at: string;
}

let db: Database.Database;

export function initDb(): void {
  ensureDataDirs();
  db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      claude_session_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT 'New Session',
      cwd TEXT NOT NULL,
      model TEXT NOT NULL,
      total_cost_usd REAL NOT NULL DEFAULT 0,
      message_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
      content TEXT NOT NULL,
      telegram_message_id INTEGER,
      cost_usd REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id);

    CREATE TABLE IF NOT EXISTS memory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL UNIQUE,
      value TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}

// --- Session operations ---

export function createSession(params: {
  id: string;
  claudeSessionId: string;
  cwd: string;
  model: string;
  title?: string;
}): StoredSession {
  const stmt = db.prepare(`
    INSERT INTO sessions (id, claude_session_id, cwd, model, title)
    VALUES (?, ?, ?, ?, ?)
  `);
  stmt.run(params.id, params.claudeSessionId, params.cwd, params.model, params.title || "New Session");
  return getSession(params.id)!;
}

export function getSession(id: string): StoredSession | undefined {
  return db.prepare("SELECT * FROM sessions WHERE id = ?").get(id) as StoredSession | undefined;
}

export function updateSession(id: string, updates: Partial<Pick<StoredSession, "title" | "claude_session_id" | "total_cost_usd" | "message_count" | "active" | "model">>): void {
  const fields: string[] = [];
  const values: unknown[] = [];

  for (const [key, value] of Object.entries(updates)) {
    if (value !== undefined) {
      fields.push(`${key} = ?`);
      values.push(value);
    }
  }

  if (fields.length === 0) return;

  fields.push("updated_at = datetime('now')");
  values.push(id);

  db.prepare(`UPDATE sessions SET ${fields.join(", ")} WHERE id = ?`).run(...values);
}

export function listSessions(opts?: { limit?: number; activeOnly?: boolean }): StoredSession[] {
  const limit = opts?.limit ?? 20;
  const where = opts?.activeOnly ? "WHERE active = 1" : "";
  return db.prepare(`SELECT * FROM sessions ${where} ORDER BY updated_at DESC LIMIT ?`).all(limit) as StoredSession[];
}

export function deactivateSession(id: string): void {
  updateSession(id, { active: 0 });
}

// --- Message operations ---

export function addMessage(params: {
  sessionId: string;
  role: "user" | "assistant" | "system";
  content: string;
  telegramMessageId?: number;
  costUsd?: number;
}): void {
  db.prepare(`
    INSERT INTO messages (session_id, role, content, telegram_message_id, cost_usd)
    VALUES (?, ?, ?, ?, ?)
  `).run(params.sessionId, params.role, params.content, params.telegramMessageId ?? null, params.costUsd ?? 0);

  // Update session counters
  db.prepare(`
    UPDATE sessions
    SET message_count = message_count + 1,
        total_cost_usd = total_cost_usd + ?,
        updated_at = datetime('now')
    WHERE id = ?
  `).run(params.costUsd ?? 0, params.sessionId);
}

export function getMessages(sessionId: string, opts?: { limit?: number }): StoredMessage[] {
  const limit = opts?.limit ?? 100;
  return db.prepare("SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC LIMIT ?").all(sessionId, limit) as StoredMessage[];
}

// --- Memory operations ---

export function setMemory(key: string, value: string): void {
  db.prepare(`
    INSERT INTO memory (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `).run(key, value);
}

export function getMemory(key: string): string | undefined {
  const row = db.prepare("SELECT value FROM memory WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value;
}

export function getAllMemory(): MemoryEntry[] {
  return db.prepare("SELECT * FROM memory ORDER BY key").all() as MemoryEntry[];
}

export function deleteMemory(key: string): void {
  db.prepare("DELETE FROM memory WHERE key = ?").run(key);
}

export function closeDb(): void {
  db?.close();
}
