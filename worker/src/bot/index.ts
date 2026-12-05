/**
 * Aspis Telegram bot (long polling).
 *
 * Run:  npm run bot      (from worker/)
 * Env (worker/.env):  TELEGRAM_BOT_TOKEN, ADMIN_CHAT_ID (optional),
 *                     ASPIS_API_BASE, PUBLIC_WEB_URL
 */
import { GrammyError } from "grammy";
import { AspisBot, PUBLIC_COMMANDS } from "./app.js";
import { loadConfig } from "./config.js";
import { Store } from "./store.js";

const cfg = loadConfig();
if (!cfg.token) {
  console.error("[bot] TELEGRAM_BOT_TOKEN is missing in worker/.env");
  process.exit(1);
}

const store = new Store(cfg.statePath).load();
const app = new AspisBot(cfg, store);

process.on("unhandledRejection", (err) => console.error("[bot] unhandled rejection:", (err as Error)?.message ?? err));

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[bot] ${signal}: saving state and stopping`);
  app.stop();
  try {
    store.save();
  } catch (err) {
    console.error("[bot] could not save state:", (err as Error).message);
  }
  void app.bot.stop().finally(() => process.exit(0));
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

const chats = Object.values(store.state.chats);
const wallets = new Set(chats.flatMap((c) => Object.keys(c.wallets)));
console.log(`[bot] state: ${chats.length} chat(s), ${wallets.size} watched wallet(s) — ${cfg.statePath}`);
console.log(`[bot] numbers from ${cfg.apiBase}/api/positions; links to ${cfg.publicWebUrl}`);
if (!cfg.adminChatId) {
  console.log("[bot] Admin commands disabled. Send /whoami to the bot and put the id in worker/.env as ADMIN_CHAT_ID");
}

try {
  await app.bot.api.setMyCommands(PUBLIC_COMMANDS);
} catch (err) {
  console.error("[bot] setMyCommands failed:", err instanceof GrammyError ? err.description : (err as Error).message);
}

app.bot
  .start({
    onStart: (me) => {
      console.log(`[bot] @${me.username} is up (long polling). Ctrl+C to stop.`);
      void app.runLoop();
    },
  })
  .catch((err) => {
    if (err instanceof GrammyError && err.error_code === 409) {
      console.error("[bot] Another instance of this bot is already polling Telegram. Stop it first.");
    } else if (err instanceof GrammyError && err.error_code === 401) {
      console.error("[bot] Telegram rejected TELEGRAM_BOT_TOKEN (401). Check worker/.env.");
    } else {
      console.error("[bot] stopped:", (err as Error).message);
    }
    app.stop();
    process.exit(1);
  });
