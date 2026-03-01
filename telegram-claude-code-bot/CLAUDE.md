# Telegram Claude Code Bot

TypeScript project using the Claude Agent SDK (`@anthropic-ai/claude-code`) and grammy (Telegram bot framework).

## Project structure

- `src/index.ts` — Entry point, bot startup and shutdown
- `src/bot.ts` — grammy bot setup, session middleware, auth, message routing, streaming response handler
- `src/claude.ts` — Claude Agent SDK integration: sendMessage, startConversation, continueConversation
- `src/store.ts` — SQLite storage via better-sqlite3: sessions, messages, memory
- `src/config.ts` — Environment variable configuration
- `src/format.ts` — Markdown to Telegram HTML conversion, message splitting, formatting utilities
- `src/files.ts` — File download/upload handling for Telegram ↔ filesystem
- `src/commands/` — Telegram bot command handlers (start, sessions, project, model, misc)

## Build & run

```bash
npm install
npm run build     # TypeScript → dist/
npm start         # Run from dist/
npm run dev       # Dev mode with tsx watch
```

## Key dependencies

- `@anthropic-ai/claude-code` — Claude Agent SDK
- `grammy` — Telegram Bot API framework
- `better-sqlite3` — SQLite for local session/message storage

## Docker

```bash
docker compose build
docker compose up -d
```

## Conventions

- ESM modules (type: "module" in package.json)
- All imports use `.js` extension (Node16 module resolution)
- HTML parse mode for Telegram messages (not MarkdownV2)
- Session data managed per-chat via grammy session middleware
