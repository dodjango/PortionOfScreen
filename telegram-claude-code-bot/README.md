# Telegram Claude Code Bot

Chat with Claude Code from your iPhone (or anywhere) via Telegram. Runs as a Docker container on your home server, giving Claude Code direct access to your project files through bind mounts.

## Features

- **Full Claude Code sessions** — Uses the Claude Agent SDK for real Claude Code capabilities (file editing, bash commands, web search, etc.)
- **Session management** — Start, resume, and list conversations. Sessions persist in SQLite and can be restored across restarts
- **Streaming responses** — See Claude's response as it types, with live Telegram message updates
- **Project switching** — Configure named projects and switch between them with `/project`
- **File support** — Send photos/documents to Claude, download files from the server with `/file`
- **MCP server support** — Connect external tools via Model Context Protocol
- **Persistent memory** — Key-value store for remembering things across sessions
- **Configurable access** — Control which host directories Claude can see via Docker bind mounts
- **Single-user auth** — Locked to your Telegram user ID

## Quick Start

### 1. Create a Telegram bot

1. Message [@BotFather](https://t.me/BotFather) on Telegram
2. Send `/newbot` and follow the prompts
3. Copy the bot token

### 2. Get your Telegram user ID

Message [@userinfobot](https://t.me/userinfobot) — it will reply with your user ID.

### 3. Configure

```bash
cp .env.example .env
# Edit .env with your tokens and project paths
```

### 4. Set up project mounts

Edit `docker-compose.yml` to mount your project directories:

```yaml
volumes:
  - bot-data:/data
  - /home/you/myproject:/projects/myproject
  - /home/you/webapp:/projects/webapp
```

Then set matching names in `.env`:

```
ALLOWED_PROJECTS=myproject=/projects/myproject,webapp=/projects/webapp
```

### 5. Run

```bash
docker compose up -d
```

Open Telegram, find your bot, and send `/start`.

## Commands

| Command | Description |
|---------|-------------|
| `/new` | Start a new session |
| `/sessions` | List recent sessions |
| `/resume <id>` | Resume a previous session |
| `/project <name>` | Switch working directory |
| `/projects` | List available projects |
| `/model <name>` | Change Claude model |
| `/cost` | Show current session cost |
| `/cancel` | Cancel running operation |
| `/file <path>` | Send a server file to chat |
| `/memory` | View/set persistent memory |
| `/help` | Show help |

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `TELEGRAM_BOT_TOKEN` | Yes | — | Bot token from @BotFather |
| `TELEGRAM_USER_ID` | Yes | — | Your Telegram user ID |
| `ANTHROPIC_API_KEY` | Yes | — | Anthropic API key |
| `ALLOWED_PROJECTS` | No | — | Named projects (`name=/path,...`) |
| `DEFAULT_CWD` | No | `/projects` | Default working directory |
| `DEFAULT_MODEL` | No | `sonnet` | Claude model |
| `PERMISSION_MODE` | No | `bypassPermissions` | Tool permission level |
| `MAX_BUDGET_USD` | No | `0` (unlimited) | Max cost per session |
| `MCP_SERVERS` | No | — | JSON MCP server config |
| `ALLOWED_TOOLS` | No | All standard tools | Comma-separated tool list |
| `STREAM_UPDATE_INTERVAL_MS` | No | `800` | Streaming update frequency |
| `SYSTEM_PROMPT_APPEND` | No | — | Extra system prompt text |

## MCP Server Configuration

Pass MCP servers as a JSON string in `MCP_SERVERS`:

```bash
MCP_SERVERS='{"github":{"command":"npx","args":["-y","@modelcontextprotocol/server-github"],"env":{"GITHUB_TOKEN":"ghp_..."}}}'
```

## Architecture

```
iPhone (Telegram) → Telegram API → Bot Container → Claude Agent SDK → Claude API
                                        ↕                    ↕
                                   SQLite DB          Host filesystem
                                  (sessions,          (bind-mounted
                                   messages,           project dirs)
                                   memory)
```

The bot runs a grammy-based Telegram bot that forwards your messages to the Claude Agent SDK. Claude Code runs inside the container with access to your project files through Docker bind mounts. Responses stream back to Telegram in real-time.

## Development

```bash
npm install
npm run dev  # Runs with tsx watch for hot reload
```

## Security

- Bot only responds to the configured `TELEGRAM_USER_ID`
- `bypassPermissions` mode means Claude can run any tool without confirmation — suitable for personal use on a trusted server
- Bind mounts control exactly which host directories are accessible
- No data leaves your server except through the Anthropic API and Telegram API
