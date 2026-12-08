/**
 * Aspis worker — one process for production (Railway):
 *   watcher (positions + liquidation fills) · ledger resolver · Telegram bot · HTTP server
 *
 * Each component runs in its own supervised loop: if one throws, it is logged and restarted
 * with back-off; the others keep running. SIGTERM/SIGINT stop everything and save the bot state.
 *
 * Run:  npm start
 * Env:  PORT (HTTP, default 8080), DATA_DIR, BOT_DISABLED=1, WATCHER_DISABLED=1, LEDGER_DISABLED=1,
 *       plus each component's own variables (see .env.example).
 * HTTP: GET /health, GET /ledger.json, GET /stats.json (aggregate usage counts only),
 *       GET /activity.json?since=<ms> (the Watch room feed: recent real events + live counters),
 *       GET /agents.json (live state of the four background agents, from memory)
 */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { activitySince } from "./activity.js";
import { type Agent, agents, agentsSnapshot } from "./agents.js";
import { BotService, PermanentBotError } from "./bot/service.js";
import { LEDGER, lastLedgerRunAt, startLedger, stopLedger } from "./ledger/index.js";
import { ledgerCounts, publicLedger } from "./ledger/public.js";
import type { LedgerFile } from "./ledger/types.js";
import { DATA_DIR, LEDGER_DIR, seedLedger, seedWatchlist, WATCHLIST } from "./paths.js";
import { lastPositionsPollAt, liquidationsToday, startWatcher, stopWatcher, watcherState } from "./watcher.js";

const flag = (name: string) => ["1", "true", "yes"].includes((process.env[name] ?? "").trim().toLowerCase());
const PORT = Number(process.env.PORT ?? 8080);
const started = Date.now();
let stopping = false;

process.on("unhandledRejection", (err) => console.error("[main] unhandled rejection:", (err as Error)?.message ?? err));
process.on("uncaughtException", (err) => console.error("[main] uncaught exception:", err?.message ?? err));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Keep `run` alive: restart after a failure or an unexpected return, backing off up to 5 min. */
async function supervise(
  name: string,
  run: () => Promise<void>,
  opts: { minBackoffMs?: number; agents?: Agent[] } = {},
): Promise<void> {
  let backoff = opts.minBackoffMs ?? 5_000;
  for (;;) {
    const t0 = Date.now();
    try {
      await run();
      if (stopping) return;
      console.error(`[main] ${name} stopped unexpectedly; restarting in ${backoff / 1000}s`);
      opts.agents?.forEach((a) => a.fail("Stopped unexpectedly; restarting", Date.now() + backoff));
    } catch (err) {
      if (stopping) return;
      if (err instanceof PermanentBotError) {
        console.error(`[main] ${name} disabled: ${err.message}`);
        opts.agents?.forEach((a) => a.disable(`Off: ${err.message}`));
        return;
      }
      console.error(`[main] ${name} crashed: ${(err as Error)?.message ?? err}; restarting in ${backoff / 1000}s`);
      opts.agents?.forEach((a) => a.fail((err as Error)?.message ?? String(err), Date.now() + backoff));
    }
    if (Date.now() - t0 > 10 * 60_000) backoff = opts.minBackoffMs ?? 5_000; // it ran fine for a while
    await sleep(backoff);
    if (stopping) return;
    backoff = Math.min(backoff * 2, 5 * 60_000);
  }
}

// ---------- components ----------
console.log(`[main] data ${DATA_DIR}`);
if (seedWatchlist()) console.log(`[main] seeded ${WATCHLIST} from worker/seed/watchlist.txt`);
if (seedLedger()) console.log(`[main] seeded ${join(LEDGER_DIR, "ledger.json")} from worker/seed/ledger.json`);

const bot = new BotService();
const enabled = { watcher: !flag("WATCHER_DISABLED"), ledger: !flag("LEDGER_DISABLED"), bot: !flag("BOT_DISABLED") };
const tasks: Promise<void>[] = [];
if (enabled.watcher) tasks.push(supervise("watcher", startWatcher, { agents: [agents.watcher, agents.scanner] }));
else {
  console.log("[main] watcher disabled (WATCHER_DISABLED)");
  agents.watcher.disable("Off on this server (WATCHER_DISABLED)");
  agents.scanner.disable("Off on this server (WATCHER_DISABLED)");
}
if (enabled.ledger) tasks.push(supervise("ledger", () => startLedger(), { agents: [agents.ledger] }));
else {
  console.log("[main] ledger resolver disabled (LEDGER_DISABLED)");
  agents.ledger.disable("Off on this server (LEDGER_DISABLED)");
}
// 409 (another instance polling, e.g. during a redeploy) clears up by itself: retry from 30 s
if (enabled.bot) tasks.push(supervise("bot", () => bot.run(), { minBackoffMs: 30_000, agents: [agents.bot] }));
else {
  console.log("[main] bot disabled (BOT_DISABLED)");
  agents.bot.disable("Off on this server (BOT_DISABLED)");
}

// ---------- HTTP ----------
const iso = (t: number | null) => (t ? new Date(t).toISOString() : null);

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, OPTIONS" };
  if (req.method === "OPTIONS") {
    res.writeHead(204, cors).end();
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { ...cors, allow: "GET, HEAD, OPTIONS" }).end();
    return;
  }
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...cors, ...headers });
    res.end(req.method === "HEAD" ? undefined : JSON.stringify(body));
  };

  if (url.pathname === "/health") {
    return json(200, {
      ok: true,
      uptimeSec: Math.round((Date.now() - started) / 1000),
      lastPositionsPollAt: iso(lastPositionsPollAt),
      lastLedgerRunAt: iso(lastLedgerRunAt),
      botRunning: bot.running,
      components: enabled,
    }, { "cache-control": "no-store" });
  }
  if (url.pathname === "/ledger.json") {
    try {
      const raw = JSON.parse(await readFile(LEDGER, "utf8")) as LedgerFile;
      return json(200, publicLedger(raw), { "cache-control": "public, max-age=30" });
    } catch (err) {
      const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
      return json(missing ? 404 : 500, { error: missing ? "ledger_not_generated" : "ledger_unreadable" }, { "cache-control": "no-store" });
    }
  }
  if (url.pathname === "/stats.json") {
    try {
      const u = bot.usage();
      let ledger: ReturnType<typeof ledgerCounts> | null = null;
      try {
        ledger = ledgerCounts((JSON.parse(await readFile(LEDGER, "utf8")) as LedgerFile).events ?? []);
      } catch {
        /* no ledger yet */
      }
      return json(200, { generatedAt: new Date().toISOString(), ...u, ledger }, { "cache-control": "public, max-age=60" });
    } catch (err) {
      console.error("[main] stats:", (err as Error).message);
      return json(500, { error: "stats_unavailable" }, { "cache-control": "no-store" });
    }
  }
  if (url.pathname === "/activity.json") {
    try {
      const sinceRaw = Number(url.searchParams.get("since") ?? 0);
      const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : 0;
      let telegram: string[] = [];
      let alertsToday = 0;
      try {
        telegram = bot.watchedWallets();
        alertsToday = bot.usage().alertsSentToday;
      } catch {
        /* no bot state yet */
      }
      const r = watcherState.riskiest;
      return json(
        200,
        {
          generatedAt: new Date().toISOString(),
          events: activitySince(since),
          stats: {
            // radar watchlist + Telegram watches, counted once
            walletsWatched: new Set([...watcherState.wallets, ...telegram]).size,
            positionsTracked: watcherState.lastPoll?.positions ?? null,
            liquidationsToday: liquidationsToday(),
            alertsToday,
            lastPollAt: iso(watcherState.lastPoll?.at ?? null),
            lastPollMs: watcherState.lastPoll?.ms ?? null,
            // From the radar watchlist only (public wallets the watcher follows), never a Telegram user's.
            riskiest: r && {
              wallet: r.wallet,
              positionId: `${r.symbol}-${r.sub}`,
              symbol: r.symbol,
              side: r.side,
              distancePct: r.distPct,
              markPrice: r.mark,
              liqPrice: r.liq,
              notionalUsd: r.valueUsd != null ? Math.abs(r.valueUsd) : null,
              at: iso(r.at),
            },
          },
        },
        { "cache-control": "no-store" },
      );
    } catch (err) {
      console.error("[main] activity:", (err as Error).message);
      return json(500, { error: "activity_unavailable" }, { "cache-control": "no-store" });
    }
  }
  if (url.pathname === "/agents.json") {
    return json(200, { serverTime: Date.now(), agents: agentsSnapshot() }, { "cache-control": "no-store" });
  }
  if (url.pathname === "/")
    return json(200, {
      service: "aspis-worker",
      endpoints: ["/health", "/ledger.json", "/stats.json", "/activity.json", "/agents.json"],
    });
  return json(404, { error: "not_found" });
});
server.listen(PORT, () =>
  console.log(`[main] http on :${PORT} (/health, /ledger.json, /stats.json, /activity.json, /agents.json)`),
);

// ---------- shutdown ----------
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`[main] ${signal}: stopping`);
  const force = setTimeout(() => process.exit(0), 15_000);
  force.unref();
  stopWatcher();
  stopLedger();
  await bot.stop().catch((err) => console.error("[main] bot stop:", (err as Error).message));
  server.close();
  await Promise.allSettled(tasks);
  console.log("[main] stopped");
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
