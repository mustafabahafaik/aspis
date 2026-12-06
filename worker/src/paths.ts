/**
 * Where the worker keeps its data. One root for every component:
 *
 *   DATA_DIR (default: <repo>/data)
 *     watchlist.txt   wallets the watcher follows (seeded from worker/seed/watchlist.txt if missing)
 *     raw/<day>/      recorder + watcher output (positions.ndjson, liquidations.ndjson, …)
 *     ledger/         alerts.ndjson (bot), ledger.json (resolver)
 *     bot/            state.json
 *
 * worker/.env is loaded here (without overriding variables already set), so DATA_DIR
 * and the rest can live there for local runs. On Railway, set them in the dashboard.
 */
import { config as loadEnv } from "dotenv";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // worker/src
export const WORKER_DIR = resolve(here, "..");

loadEnv({ path: join(WORKER_DIR, ".env"), quiet: true });

export const DATA_DIR = resolve(process.env.DATA_DIR?.trim() || join(WORKER_DIR, "..", "data"));
export const RAW_DIR = join(DATA_DIR, "raw");
export const WATCHLIST = join(DATA_DIR, "watchlist.txt");
export const LEDGER_DIR = join(DATA_DIR, "ledger");
export const BOT_DIR = join(DATA_DIR, "bot");
export const SEED_WATCHLIST = join(WORKER_DIR, "seed", "watchlist.txt");
export const SEED_LEDGER = join(WORKER_DIR, "seed", "ledger.json");

/** First boot on an empty volume: copy the committed watchlist. Returns true if it seeded. */
export function seedWatchlist(): boolean {
  if (existsSync(WATCHLIST) || !existsSync(SEED_WATCHLIST)) return false;
  mkdirSync(DATA_DIR, { recursive: true });
  copyFileSync(SEED_WATCHLIST, WATCHLIST);
  return true;
}

/**
 * First boot on an empty volume: start the public ledger from the committed snapshot
 * (events recorded before deployment), so the track record carries over. Never overwrites.
 */
export function seedLedger(): boolean {
  const target = join(LEDGER_DIR, "ledger.json");
  if (existsSync(target) || !existsSync(SEED_LEDGER)) return false;
  mkdirSync(LEDGER_DIR, { recursive: true });
  copyFileSync(SEED_LEDGER, target);
  return true;
}
