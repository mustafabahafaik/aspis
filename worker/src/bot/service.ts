/**
 * The bot as a start/stop-able service, shared by `npm run bot` (src/bot/index.ts)
 * and the single-process worker (src/main.ts).
 */
import { GrammyError } from "grammy";
import { agents } from "../agents.js";
import { AspisBot, PUBLIC_COMMANDS } from "./app.js";
import { loadConfig } from "./config.js";
import { Store, usageStats, type UsageStats } from "./store.js";

/** Errors that restarting can't fix (missing or rejected token). */
export class PermanentBotError extends Error {}

export class BotService {
  running = false;
  private app: AspisBot | null = null;
  private store: Store | null = null;

  /** Starts long polling; resolves when stopped, rejects if polling fails. */
  async run(): Promise<void> {
    const cfg = loadConfig();
    if (!cfg.token) throw new PermanentBotError("TELEGRAM_BOT_TOKEN is missing");
    agents.bot.wait("Connecting to Telegram", null);
    const store = (this.store = new Store(cfg.statePath).load());
    const app = (this.app = new AspisBot(cfg, store));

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
      if (err instanceof GrammyError && err.error_code === 401)
        throw new PermanentBotError("Telegram rejected TELEGRAM_BOT_TOKEN (401). Check the token.");
      console.error("[bot] setMyCommands failed:", err instanceof GrammyError ? err.description : (err as Error).message);
    }

    try {
      await app.bot.start({
        onStart: (me) => {
          this.running = true;
          console.log(`[bot] @${me.username} is up (long polling).`);
          agents.bot.wait("Polling Telegram for commands", null);
          void app.runLoop();
        },
      });
    } catch (err) {
      if (err instanceof GrammyError && err.error_code === 401)
        throw new PermanentBotError("Telegram rejected TELEGRAM_BOT_TOKEN (401). Check the token.");
      if (err instanceof GrammyError && err.error_code === 409)
        throw new Error("Another instance of this bot is already polling Telegram (409). Stop the other one.");
      throw err;
    } finally {
      this.running = false;
      app.stop();
      this.save();
    }
  }

  /** Aggregate usage numbers: from the running bot, else from the state file on disk. */
  usage(): UsageStats {
    return usageStats((this.store ?? new Store(loadConfig().statePath).load()).state);
  }

  /** Distinct wallets watched in Telegram (for the worker's own counters; never published). */
  watchedWallets(): string[] {
    const state = (this.store ?? new Store(loadConfig().statePath).load()).state;
    return [...new Set(Object.values(state.chats).flatMap((c) => Object.keys(c.wallets)))];
  }

  save(): void {
    try {
      this.store?.save();
    } catch (err) {
      console.error("[bot] could not save state:", (err as Error).message);
    }
  }

  async stop(): Promise<void> {
    const app = this.app;
    if (!app) return;
    app.stop();
    this.save();
    if (app.bot.isRunning()) await app.bot.stop();
  }
}
