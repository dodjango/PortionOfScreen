import fs from "node:fs";
import path from "node:path";
import { FILES_DIR } from "./config.js";
import type { Api } from "grammy";

/**
 * Download a file from Telegram and save it locally.
 * Returns the local file path.
 */
export async function downloadTelegramFile(
  api: Api,
  fileId: string,
  originalName?: string
): Promise<string> {
  const file = await api.getFile(fileId);
  const filePath = file.file_path;
  if (!filePath) throw new Error("Could not get file path from Telegram");

  // Determine local filename
  const ext = path.extname(filePath) || path.extname(originalName || "") || "";
  const timestamp = Date.now();
  const localName = originalName
    ? `${timestamp}-${sanitizeFilename(originalName)}`
    : `${timestamp}${ext}`;
  const localPath = path.join(FILES_DIR, localName);

  // Download file using fetch
  const token = process.env.TELEGRAM_BOT_TOKEN!;
  const url = `https://api.telegram.org/file/bot${token}/${filePath}`;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download file: ${response.statusText}`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  fs.writeFileSync(localPath, buffer);

  return localPath;
}

/**
 * Get a file from the host filesystem for sending via Telegram.
 * Returns buffer and filename.
 */
export function readLocalFile(filePath: string): { buffer: Buffer; filename: string } {
  if (!fs.existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }
  const buffer = fs.readFileSync(filePath);
  const filename = path.basename(filePath);
  return { buffer, filename };
}

/** Sanitize a filename for local storage */
function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 200);
}

/** Check if a file path is an image */
export function isImageFile(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return [".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".svg"].includes(ext);
}

/** Clean up old temp files (older than 24 hours) */
export function cleanupOldFiles(): void {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;

  try {
    const files = fs.readdirSync(FILES_DIR);
    for (const file of files) {
      const filePath = path.join(FILES_DIR, file);
      const stat = fs.statSync(filePath);
      if (stat.mtimeMs < cutoff) {
        fs.unlinkSync(filePath);
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}
