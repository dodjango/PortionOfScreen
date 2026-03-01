import { query } from "@anthropic-ai/claude-code";
import { randomUUID } from "node:crypto";
import {
  DEFAULT_MODEL,
  PERMISSION_MODE,
  MAX_BUDGET_USD,
  getAllowedTools,
  getMcpServers,
  SYSTEM_PROMPT_APPEND,
} from "./config.js";
import * as store from "./store.js";

export interface ClaudeResponse {
  /** Accumulated assistant text */
  text: string;
  /** Claude SDK session ID (for resuming) */
  sessionId: string;
  /** Cost of this turn in USD */
  costUsd: number;
  /** Total duration in ms */
  durationMs: number;
  /** Whether it was cancelled / interrupted */
  interrupted: boolean;
}

export interface StreamCallbacks {
  /** Called with partial text as it streams in */
  onText: (fullText: string, delta: string) => void;
  /** Called when a tool is being used */
  onToolUse: (toolName: string, status: "start" | "end") => void;
  /** Called with status updates */
  onStatus: (status: string) => void;
}

/**
 * Send a message to Claude Code and stream the response.
 */
export async function sendMessage(opts: {
  prompt: string;
  cwd: string;
  model?: string;
  /** Resume a previous Claude session */
  resumeSessionId?: string;
  /** Abort signal for cancellation */
  signal?: AbortSignal;
  /** Streaming callbacks */
  callbacks?: StreamCallbacks;
  /** Additional directories Claude can access */
  additionalDirs?: string[];
}): Promise<ClaudeResponse> {
  const model = opts.model || DEFAULT_MODEL;
  const abortController = new AbortController();

  // Wire external signal to our controller
  if (opts.signal) {
    opts.signal.addEventListener("abort", () => abortController.abort());
  }

  let accumulatedText = "";
  let sessionId = "";
  let costUsd = 0;
  let durationMs = 0;
  let interrupted = false;

  const mcpServers = getMcpServers();

  const systemPrompt = SYSTEM_PROMPT_APPEND
    ? { type: "preset" as const, preset: "claude_code" as const, append: SYSTEM_PROMPT_APPEND }
    : undefined;

  try {
    const response = query({
      prompt: opts.prompt,
      options: {
        cwd: opts.cwd,
        model,
        resume: opts.resumeSessionId,
        allowedTools: getAllowedTools(),
        permissionMode: PERMISSION_MODE,
        maxBudgetUsd: MAX_BUDGET_USD,
        abortController,
        includePartialMessages: true,
        additionalDirectories: opts.additionalDirs,
        ...(mcpServers ? { mcpServers: mcpServers as Record<string, any> } : {}),
        ...(systemPrompt ? { systemPrompt } : {}),
      },
    });

    for await (const message of response) {
      if (abortController.signal.aborted) {
        interrupted = true;
        break;
      }

      switch (message.type) {
        case "system": {
          if (message.subtype === "init") {
            sessionId = message.session_id;
            opts.callbacks?.onStatus(`Session initialized (${model})`);
          }
          break;
        }

        case "assistant": {
          // Complete assistant message - extract text from content blocks
          const textBlocks = message.message.content.filter(
            (b: any) => b.type === "text"
          );
          const fullText = textBlocks.map((b: any) => b.text).join("");
          if (fullText && fullText !== accumulatedText) {
            const delta = fullText.slice(accumulatedText.length);
            accumulatedText = fullText;
            opts.callbacks?.onText(accumulatedText, delta);
          }

          // Check for tool use blocks
          const toolBlocks = message.message.content.filter(
            (b: any) => b.type === "tool_use"
          );
          for (const tool of toolBlocks) {
            opts.callbacks?.onToolUse((tool as any).name, "start");
          }
          break;
        }

        case "stream_event": {
          const event = message.event;
          if (event.type === "content_block_delta") {
            const delta = (event as any).delta;
            if (delta?.type === "text_delta" && delta.text) {
              accumulatedText += delta.text;
              opts.callbacks?.onText(accumulatedText, delta.text);
            }
          }
          break;
        }

        case "result": {
          costUsd = message.total_cost_usd ?? 0;
          durationMs = message.duration_ms ?? 0;
          sessionId = message.session_id || sessionId;

          // Use the final result text if we haven't accumulated anything
          if (!accumulatedText && message.result) {
            accumulatedText = message.result;
            opts.callbacks?.onText(accumulatedText, accumulatedText);
          }
          break;
        }
      }
    }
  } catch (err: any) {
    if (err.name === "AbortError" || abortController.signal.aborted) {
      interrupted = true;
    } else {
      throw err;
    }
  }

  return {
    text: accumulatedText,
    sessionId,
    costUsd,
    durationMs,
    interrupted,
  };
}

/**
 * Start a new Claude Code conversation.
 * Creates a local session record and sends the first message.
 */
export async function startConversation(opts: {
  prompt: string;
  cwd: string;
  model?: string;
  signal?: AbortSignal;
  callbacks?: StreamCallbacks;
  additionalDirs?: string[];
}): Promise<{ response: ClaudeResponse; localSessionId: string }> {
  const localSessionId = randomUUID();
  const model = opts.model || DEFAULT_MODEL;

  const response = await sendMessage(opts);

  // Create local session record
  store.createSession({
    id: localSessionId,
    claudeSessionId: response.sessionId,
    cwd: opts.cwd,
    model,
    title: opts.prompt.slice(0, 100),
  });

  // Store messages
  store.addMessage({
    sessionId: localSessionId,
    role: "user",
    content: opts.prompt,
  });

  store.addMessage({
    sessionId: localSessionId,
    role: "assistant",
    content: response.text,
    costUsd: response.costUsd,
  });

  return { response, localSessionId };
}

/**
 * Continue an existing conversation.
 */
export async function continueConversation(opts: {
  localSessionId: string;
  prompt: string;
  signal?: AbortSignal;
  callbacks?: StreamCallbacks;
}): Promise<ClaudeResponse> {
  const session = store.getSession(opts.localSessionId);
  if (!session) {
    throw new Error(`Session not found: ${opts.localSessionId}`);
  }

  const response = await sendMessage({
    prompt: opts.prompt,
    cwd: session.cwd,
    model: session.model,
    resumeSessionId: session.claude_session_id,
    signal: opts.signal,
    callbacks: opts.callbacks,
  });

  // Update session with new Claude session ID if it changed
  if (response.sessionId && response.sessionId !== session.claude_session_id) {
    store.updateSession(opts.localSessionId, {
      claude_session_id: response.sessionId,
    });
  }

  // Store messages
  store.addMessage({
    sessionId: opts.localSessionId,
    role: "user",
    content: opts.prompt,
  });

  store.addMessage({
    sessionId: opts.localSessionId,
    role: "assistant",
    content: response.text,
    costUsd: response.costUsd,
  });

  store.updateSession(opts.localSessionId, {
    total_cost_usd: session.total_cost_usd + response.costUsd,
  });

  return response;
}
