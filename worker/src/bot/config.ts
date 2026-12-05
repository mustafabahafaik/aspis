/**
 * Bot configuration from worker/.env (never logged).
 */
import { config as loadEnv } from "dotenv";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // worker/src/bot
export const WORKER_DIR = resolve(here, "..", "..");
const DATA_DIR = resolve(WORKER_DIR, "..", "data");

loadEnv({ path: join(WORKER_DIR, ".env"), quiet: true });

export interface BotConfig {
  token: string;
  /** Chat allowed to run admin commands; null disables them. */
  adminChatId: string | null;
  apiBase: string;
  publicWebUrl: string;
  phoenixBase: string;
  statePath: string;
  ledgerPath: string;
  /** Minimum spacing between outgoing API calls. */
  apiGapMs: number;
  /** A full polling cycle starts at most this often. */
  cycleMs: number;
  /** Pause after a 503/429. */
  backoffMs: number;
  dailyBudget: number;
  digestEveryMs: number;
  maxWalletsPerChat: number;
}

const trimSlash = (s: string) => s.replace(/\/+$/, "");

export function loadConfig(env: NodeJS.ProcessEnv = process.env): BotConfig {
  const admin = (env.ADMIN_CHAT_ID ?? "").trim();
  return {
    token: (env.TELEGRAM_BOT_TOKEN ?? "").trim(),
    adminChatId: admin === "" ? null : admin,
    apiBase: trimSlash(env.ASPIS_API_BASE ?? "http://localhost:3000"),
    publicWebUrl: trimSlash(env.PUBLIC_WEB_URL ?? "http://localhost:3000"),
    phoenixBase: trimSlash(env.PHOENIX_REST ?? "https://perp-api.phoenix.trade"),
    statePath: resolve(env.BOT_STATE_PATH ?? join(DATA_DIR, "bot", "state.json")),
    ledgerPath: resolve(env.BOT_LEDGER_PATH ?? join(DATA_DIR, "ledger", "alerts.ndjson")),
    apiGapMs: 3_000,
    cycleMs: 120_000,
    backoffMs: 30_000,
    dailyBudget: 5,
    digestEveryMs: 60 * 60 * 1000,
    maxWalletsPerChat: 3,
  };
}
