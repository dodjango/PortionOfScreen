import { ensureDataDirs } from "./config.js";
import { initDb, closeDb } from "./store.js";
import { createBot } from "./bot.js";

async function main(): Promise<void> {
  console.log("Telegram Claude Code Bot starting...");

  // Initialize
  ensureDataDirs();
  initDb();

  const bot = createBot();

  // Set bot commands for Telegram menu
  await bot.api.setMyCommands([
    { command: "new", description: "Start a new session" },
    { command: "sessions", description: "List recent sessions" },
    { command: "resume", description: "Resume a session by ID" },
    { command: "project", description: "Switch project directory" },
    { command: "projects", description: "List available projects" },
    { command: "model", description: "Change Claude model" },
    { command: "cost", description: "Show session cost" },
    { command: "cancel", description: "Cancel current operation" },
    { command: "file", description: "Send a file from server" },
    { command: "memory", description: "View/set persistent memory" },
    { command: "help", description: "Show help message" },
  ]);

  // Graceful shutdown
  const shutdown = async () => {
    console.log("Shutting down...");
    await bot.stop();
    closeDb();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  // Start polling
  console.log("Bot is running. Waiting for messages...");
  await bot.start({
    onStart: (botInfo) => {
      console.log(`Logged in as @${botInfo.username} (${botInfo.id})`);
    },
  });
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
