/**
 * Aspis Telegram bot on its own (long polling). In production it runs inside src/main.ts.
 *
 * Run:  npm run bot      (from worker/)
 * Env (worker/.env):  TELEGRAM_BOT_TOKEN, ADMIN_CHAT_ID (optional),
 *                     ASPIS_API_BASE, PUBLIC_WEB_URL, DATA_DIR (optional)
 */
import { BotService } from "./service.js";

const service = new BotService();

process.on("unhandledRejection", (err) => console.error("[bot] unhandled rejection:", (err as Error)?.message ?? err));

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[bot] ${signal}: saving state and stopping`);
  void service.stop().finally(() => process.exit(0));
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

service.run().then(
  () => process.exit(0),
  (err: Error) => {
    console.error(`[bot] ${err.message}`);
    process.exit(1);
  },
);
