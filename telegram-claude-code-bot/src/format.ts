import { MAX_MESSAGE_LENGTH } from "./config.js";

/**
 * Escape text for Telegram MarkdownV2.
 * Must escape: _ * [ ] ( ) ~ ` > # + - = | { } . !
 */
export function escapeMarkdownV2(text: string): string {
  return text.replace(/([_*\[\]()~`>#+\-=|{}.!\\])/g, "\\$&");
}

/**
 * Convert Claude's markdown output to Telegram-safe HTML.
 * HTML is more forgiving than MarkdownV2 for streaming updates.
 */
export function claudeToTelegramHtml(text: string): string {
  let result = text;

  // Convert code blocks: ```lang\n...\n``` → <pre><code class="language-lang">...</code></pre>
  result = result.replace(/```(\w*)\n([\s\S]*?)```/g, (_match, lang, code) => {
    const langAttr = lang ? ` class="language-${escapeHtml(lang)}"` : "";
    return `<pre><code${langAttr}>${escapeHtml(code.trimEnd())}</code></pre>`;
  });

  // Convert inline code: `...` → <code>...</code>
  result = result.replace(/`([^`\n]+)`/g, (_match, code) => {
    return `<code>${escapeHtml(code)}</code>`;
  });

  // Convert bold: **text** or __text__ → <b>text</b>
  result = result.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  result = result.replace(/__(.+?)__/g, "<b>$1</b>");

  // Convert italic: *text* or _text_ → <i>text</i>
  result = result.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, "<i>$1</i>");
  result = result.replace(/(?<!_)_(?!_)(.+?)(?<!_)_(?!_)/g, "<i>$1</i>");

  // Convert strikethrough: ~~text~~ → <s>text</s>
  result = result.replace(/~~(.+?)~~/g, "<s>$1</s>");

  // Convert links: [text](url) → <a href="url">text</a>
  result = result.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');

  return result;
}

/** Escape HTML special characters */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Split a long message into chunks that fit Telegram's limit.
 * Tries to split at line boundaries or code block boundaries.
 */
export function splitMessage(text: string, maxLen = MAX_MESSAGE_LENGTH): string[] {
  if (text.length <= maxLen) return [text];

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > 0) {
    if (remaining.length <= maxLen) {
      chunks.push(remaining);
      break;
    }

    // Try to split at a code block boundary
    let splitIdx = remaining.lastIndexOf("\n```", maxLen);
    if (splitIdx > maxLen * 0.5) {
      // Split before the code block start
      chunks.push(remaining.slice(0, splitIdx));
      remaining = remaining.slice(splitIdx);
      continue;
    }

    // Try to split at a double newline
    splitIdx = remaining.lastIndexOf("\n\n", maxLen);
    if (splitIdx > maxLen * 0.3) {
      chunks.push(remaining.slice(0, splitIdx));
      remaining = remaining.slice(splitIdx + 1);
      continue;
    }

    // Try to split at a single newline
    splitIdx = remaining.lastIndexOf("\n", maxLen);
    if (splitIdx > maxLen * 0.3) {
      chunks.push(remaining.slice(0, splitIdx));
      remaining = remaining.slice(splitIdx + 1);
      continue;
    }

    // Hard split
    chunks.push(remaining.slice(0, maxLen));
    remaining = remaining.slice(maxLen);
  }

  return chunks;
}

/** Format cost for display */
export function formatCost(usd: number): string {
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

/** Format duration for display */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainSec = seconds % 60;
  return `${minutes}m ${remainSec}s`;
}

/** Format a session for display in session list */
export function formatSessionListItem(session: {
  id: string;
  title: string;
  cwd: string;
  model: string;
  message_count: number;
  total_cost_usd: number;
  updated_at: string;
  active: number;
}, index: number): string {
  const status = session.active ? "●" : "○";
  const shortId = session.id.slice(0, 8);
  const title = session.title.length > 50 ? session.title.slice(0, 47) + "..." : session.title;
  return `${status} <b>${index + 1}.</b> <code>${shortId}</code>\n   ${escapeHtml(title)}\n   ${escapeHtml(session.cwd)} | ${session.message_count} msgs | ${formatCost(session.total_cost_usd)}`;
}

/**
 * Build a typing indicator / status text shown while Claude is working.
 */
export function buildStatusText(opts: {
  prompt: string;
  activeTools: string[];
  textPreview?: string;
}): string {
  let status = "🔄 <i>Processing...</i>\n";

  if (opts.activeTools.length > 0) {
    const tools = opts.activeTools.map((t) => `<code>${escapeHtml(t)}</code>`).join(", ");
    status += `🔧 Using: ${tools}\n`;
  }

  if (opts.textPreview) {
    const preview = opts.textPreview.length > 200
      ? opts.textPreview.slice(0, 197) + "..."
      : opts.textPreview;
    status += `\n${claudeToTelegramHtml(preview)}`;
  }

  return status;
}
