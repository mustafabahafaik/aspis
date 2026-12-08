/**
 * Aspis alert ledger — outcome resolver.
 *
 * Every 5 minutes: collects events (Telegram alerts + radar crossings), computes the outcomes that
 * have come due (+15 min, +1 h, liquidated/closed/open) and rewrites data/ledger/ledger.json
 * atomically. Resolved outcomes are never recomputed, so restarts are safe and results are stable.
 *
 * Run:  npm run ledger            (loop)
 *       npm run ledger -- --once  (single pass)
 *       or as part of `npm start` (src/main.ts)
 * Env:  PHOENIX_REST, LEDGER_EVERY_MS (default 300000), DATA_DIR (default <repo>/data)
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { recordActivity, shortWallet } from "../activity.js";
import { agents, dur, opPath } from "../agents.js";
import { DATA_DIR, LEDGER_DIR, RAW_DIR } from "../paths.js";
import { anchorNewEvents, anchorEnabled } from "./anchor.js";
import { type Candle, PhoenixClient, candles1m, liquidationHistory, openPositionsNow } from "./phoenix.js";
import {
  H1,
  H15,
  MIN,
  PRESENCE_SLACK_MS,
  SETTLE_MS,
  type PriceSeries,
  candleSeries,
  horizonOutcome,
  needsRelabel,
  recordedSeries,
  relabelStatus,
  statusOutcome,
  trackedRows,
} from "./resolve.js";
import { readBotAlerts, readLiquidationFills, readPositionRows, readRecordedMarks, radarEvents } from "./sources.js";
import type { LedgerEvent, LedgerFile } from "./types.js";

const ALERTS = join(LEDGER_DIR, "alerts.ndjson");
export const LEDGER = join(LEDGER_DIR, "ledger.json");
const EVERY_MS = Number(process.env.LEDGER_EVERY_MS ?? 5 * 60_000);
const REST = process.env.PHOENIX_REST ?? "https://perp-api.phoenix.trade";
/** Live open/closed check for untracked wallets only if we're this close to the 1 h mark. */
const LIVE_CHECK_WINDOW_MS = 20 * MIN;

const METHOD = [
  "Events: 'telegram' = alerts the Aspis bot actually sent; 'radar' = the first time a watched position's distance to liquidation fell below 5 %, 3 % or 2 % (a level re-arms after recovering 1 pp; positions are baselined when first seen).",
  "Prices are Phoenix mark prices from 1-minute candles (close of the candle ending at or just before the horizon); if candles are unavailable, the recorder's own market feed is used.",
  "Adverse move = price change against the position since the alert, in % (long: price down is positive).",
  "Worst price / closest distance = most adverse 1-minute mark low (long) or high (short) between the alert and the horizon, measured against the liquidation price recorded with the alert.",
  "Liquidated = confirmed only: Phoenix's liquidation history for the wallet lists this market/subaccount/side between the alert and the time the position disappeared (+5 min), or a liquidation fill names the trader. Closed = vanished without a confirmed liquidation; if a liquidation fill printed on that market at the time, it is noted (liqPrintedNearby) but not counted. Still open = still present ~1 h later.",
  "Outcomes resolved under the earlier rule (vanished + any liquidation fill on the market = liquidated) were re-checked against this rule once; changed entries carry 'relabeled'.",
];

const client = new PhoenixClient(REST, 2_000);
const agent = agents.ledger;
client.onRequest = (path, status, ms) => {
  const candles = path.match(/^\/v1\/candles\/([^?]+)\?timeframe=(\w+)/);
  const label = candles ? `candles ${decodeURIComponent(candles[1])} ${candles[2]}` : `GET ${opPath(path)}`;
  agent.op(`${label} → ${status} · ${dur(ms)}`, status === 200 || status === 404);
  agent.count("requests");
};

function loadLedger(): Map<string, LedgerEvent> {
  if (!existsSync(LEDGER)) return new Map();
  try {
    const f = JSON.parse(readFileSync(LEDGER, "utf8")) as LedgerFile;
    return new Map((f.events ?? []).map((e) => [e.id, e]));
  } catch (err) {
    // never silently drop history: refuse to run on a corrupt ledger
    throw new Error(`could not parse ${LEDGER}: ${(err as Error).message}`);
  }
}

function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  for (let i = 0; ; i++) {
    try {
      renameSync(tmp, path);
      return;
    } catch (err) {
      // Windows: the target may be open in a reader for a moment
      if (i >= 10 || !["EPERM", "EBUSY", "EACCES"].includes((err as NodeJS.ErrnoException).code ?? "")) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

function save(events: Map<string, LedgerEvent>): void {
  const list = [...events.values()].sort((a, b) => b.ts.localeCompare(a.ts) || a.id.localeCompare(b.id));
  const file: LedgerFile = { version: 1, generatedAt: new Date().toISOString(), method: METHOD, events: list };
  writeAtomic(LEDGER, JSON.stringify(file, null, 1) + "\n");
}

/** Merge fresh events from the sources into the stored ledger; stored outcomes and proofs win. */
function merge(stored: Map<string, LedgerEvent>, fresh: LedgerEvent[]): number {
  let added = 0;
  for (const ev of fresh) {
    const old = stored.get(ev.id);
    if (old) continue; // events are immutable once recorded
    stored.set(ev.id, ev);
    added++;
  }
  return added;
}

const due = (ev: LedgerEvent, now: number) => {
  const ts = Date.parse(ev.ts);
  return {
    m15: !ev.outcome.m15 && now >= ts + H15 + SETTLE_MS,
    h1: !ev.outcome.h1 && now >= ts + H1 + SETTLE_MS,
    status: !ev.outcome.status && now >= ts + H1 + PRESENCE_SLACK_MS + MIN,
  };
};

/** Merge [from, to] intervals per symbol so each minute is fetched once. */
function intervals(list: Array<[number, number]>): Array<[number, number]> {
  const sorted = [...list].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 30 * MIN) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Time of the last completed resolver pass (ms), for /health. */
export let lastLedgerRunAt: number | null = null;

const STATUS_WORDS: Record<string, string> = {
  liquidated: "position liquidated",
  closed: "position closed",
  open: "position still open",
  unknown: "position status unknown",
};
const moveWords = (pct: number) => `${Math.abs(pct).toFixed(2)}% ${pct >= 0 ? "adverse" : "favourable"}`;

/** Set once the startup relabel has run to completion (it retries next cycle if a history fetch failed). */
let relabelDone = false;

/** Re-applies the confirmed-liquidation rule to outcomes resolved under the old rule. Returns whether all were checked. */
async function relabelOldLiquidations(stored: Map<string, LedgerEvent>, fills: Awaited<ReturnType<typeof readLiquidationFills>>): Promise<boolean> {
  const todo = [...stored.values()].filter(needsRelabel);
  let complete = true;
  for (const ev of todo) {
    agent.step(`Re-checking liquidation · ${shortWallet(ev.wallet)} ${ev.symbol}`);
    let history;
    try {
      history = await liquidationHistory(client, ev.wallet, Date.parse(ev.ts) - 20 * MIN);
    } catch (err) {
      console.warn(`[ledger] relabel: liquidation history ${ev.wallet.slice(0, 4)}…: ${(err as Error).message}`);
      complete = false;
      continue;
    }
    const st = relabelStatus(ev, history, fills, Date.now());
    if (!st) continue;
    ev.outcome.status = st;
    console.log(`[ledger] relabeled ${ev.id} ${ev.symbol} ${ev.side}: liquidated → ${st.status}${st.liqPrintedNearby ? " (liquidation printed nearby)" : ""}`);
  }
  if (todo.length) save(stored);
  return complete;
}

export async function runLedgerCycle(): Promise<void> {
  const t0 = Date.now();
  agent.begin("Reading recorded positions, fills and alerts");
  const stored = loadLedger();
  const rows = await readPositionRows(RAW_DIR);
  const fills = await readLiquidationFills(RAW_DIR);
  const tg = readBotAlerts(ALERTS);
  const radar = radarEvents(rows);
  const added = merge(stored, [...tg, ...radar]);
  if (added) save(stored); // new events show up as pending right away
  if (!relabelDone) relabelDone = await relabelOldLiquidations(stored, fills);

  const now = Date.now();
  const work = [...stored.values()].map((ev) => ({ ev, d: due(ev, now) })).filter((w) => w.d.m15 || w.d.h1 || w.d.status);
  const totalDue = work.filter((w) => w.d.m15 || w.d.h1).length + work.filter((w) => w.d.status).length;
  let doneDue = 0;
  agent.step(
    `${stored.size} events, ${work.length} with an outcome due${added ? ` · ${added} new` : ""}`,
    0,
    totalDue,
  );

  // ---- prices: candles per symbol over the needed windows ----
  const priceWork = work.filter((w) => w.d.m15 || w.d.h1);
  const needs = new Map<string, Array<[number, number]>>();
  for (const { ev, d } of priceWork) {
    const ts = Date.parse(ev.ts);
    const list = needs.get(ev.symbol) ?? [];
    list.push([ts - 5 * MIN, ts + (d.h1 ? H1 : H15)]);
    needs.set(ev.symbol, list);
  }
  const candles = new Map<string, Candle[]>();
  for (const [symbol, list] of needs) {
    const got: Candle[] = [];
    for (const [a, b] of intervals(list)) {
      agent.step(`Fetching ${symbol} 1-minute candles`);
      try {
        got.push(...(await candles1m(client, symbol, a, b)));
      } catch (err) {
        console.warn(`[ledger] candles ${symbol}: ${(err as Error).message}`);
      }
    }
    candles.set(symbol, got);
  }

  let recorded: Map<string, Array<{ t: number; px: number }>> | null = null;
  const loadRecorded = async () => {
    if (recorded) return recorded;
    const all = priceWork.map((w) => Date.parse(w.ev.ts));
    recorded = await readRecordedMarks(
      RAW_DIR,
      new Set(priceWork.map((w) => w.ev.symbol)),
      Math.min(...all) - 5 * MIN,
      Math.max(...all) + H1 + MIN,
    );
    return recorded;
  };

  let resolved = 0;
  // for the Watch room: one line per ledger event that got an outcome in this pass
  const resolvedNow = new Map<string, { ev: LedgerEvent; parts: string[]; tag?: string }>();
  const noteResolved = (ev: LedgerEvent, part: string, tag?: string) => {
    const r = resolvedNow.get(ev.id) ?? { ev, parts: [] };
    r.parts.push(part);
    if (tag) r.tag = tag;
    resolvedNow.set(ev.id, r);
  };
  for (const { ev, d } of priceWork) {
    agent.step(`Resolving outcome ${doneDue + 1}/${totalDue} · ${ev.symbol} ${ev.side}`, doneDue);
    const series: PriceSeries[] = [candleSeries(candles.get(ev.symbol) ?? [])];
    const attempt = (h: number) => horizonOutcome(ev, h, series, now);
    let m15 = d.m15 ? attempt(H15) : null;
    let h1 = d.h1 ? attempt(H1) : null;
    if ((d.m15 && !m15) || (d.h1 && !h1)) {
      series.push(recordedSeries((await loadRecorded()).get(ev.symbol) ?? []));
      if (d.m15 && !m15) m15 = attempt(H15);
      if (d.h1 && !h1) h1 = attempt(H1);
    }
    if (m15) (ev.outcome.m15 = m15), resolved++, noteResolved(ev, `after 15 min ${moveWords(m15.adverseMovePct)}`);
    if (h1) (ev.outcome.h1 = h1), resolved++, noteResolved(ev, `after 1 h ${moveWords(h1.adverseMovePct)}`);
    doneDue++;
  }

  // ---- liquidated / closed / open ----
  const statusWork = work.filter((w) => w.d.status);
  const history = new Map<string, Awaited<ReturnType<typeof liquidationHistory>> | null>();
  for (const wallet of new Set(statusWork.map((w) => w.ev.wallet))) {
    const since = Math.min(...statusWork.filter((w) => w.ev.wallet === wallet).map((w) => Date.parse(w.ev.ts))) - 20 * MIN;
    agent.step(`Reading liquidation history · ${shortWallet(wallet)}`);
    try {
      history.set(wallet, await liquidationHistory(client, wallet, since));
    } catch (err) {
      console.warn(`[ledger] liquidation history ${wallet.slice(0, 4)}…: ${(err as Error).message}`);
      history.set(wallet, null);
    }
  }
  const live = new Map<string, Awaited<ReturnType<typeof openPositionsNow>>>();
  for (const { ev } of statusWork) {
    agent.step(`Resolving outcome ${doneDue + 1}/${totalDue} · ${ev.symbol} ${ev.side}`, doneDue);
    const end = Date.parse(ev.ts) + H1;
    let liveOpen: boolean | null = null;
    if (!trackedRows(ev, rows).length && now - end <= LIVE_CHECK_WINDOW_MS) {
      if (!live.has(ev.wallet)) live.set(ev.wallet, await openPositionsNow(client, ev.wallet).catch(() => null));
      const pos = live.get(ev.wallet);
      if (pos) liveOpen = pos.some((p) => p.symbol === ev.symbol && p.subaccount === ev.subaccount && p.side === ev.side);
    }
    const st = statusOutcome(ev, { rows, fills, history: history.get(ev.wallet) ?? null, liveOpen, now });
    if (st) (ev.outcome.status = st), resolved++, noteResolved(ev, STATUS_WORDS[st.status], st.status);
    doneDue++;
  }
  agent.count("outcomesResolved", resolved);

  save(stored); // generatedAt doubles as "last checked"
  for (const { ev, parts, tag } of resolvedNow.values()) {
    const hhmm = ev.ts.slice(11, 16);
    recordActivity({
      kind: "outcome",
      text: `Ledger: ${shortWallet(ev.wallet)} ${ev.symbol} ${ev.side} (alert ${hhmm} UTC) — ${parts.join(", ")}`,
      wallet: shortWallet(ev.wallet),
      symbol: ev.symbol,
      side: ev.side,
      tag: tag ?? "horizon",
    });
  }

  // ---- optional: anchor new events on Solana devnet ----
  let anchored = "";
  if (anchorEnabled()) {
    try {
      const n = await anchorNewEvents(stored);
      if (n) {
        save(stored);
        anchored = `, anchored ${n} on devnet`;
      }
    } catch (err) {
      anchored = `, devnet anchor failed: ${(err as Error).message}`;
    }
  }

  const all = [...stored.values()];
  const pending = all.filter((e) => !e.outcome.h1 || !e.outcome.status).length;
  agent.end(`${resolved} outcome${resolved === 1 ? "" : "s"} resolved, ${pending} pending in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  console.log(
    `[ledger] ${new Date().toISOString()} ${all.length} events (telegram ${all.filter((e) => e.source === "telegram").length}, ` +
      `radar ${all.filter((e) => e.source === "radar").length}), +${added} new, ${resolved} outcomes resolved, ` +
      `${pending} pending, ${client.requests} Phoenix requests so far${anchored} — ${((Date.now() - t0) / 1000).toFixed(1)}s`,
  );
  lastLedgerRunAt = Date.now();
}

let stopping = false;
let wake: (() => void) | null = null;

/** Runs a pass every LEDGER_EVERY_MS until stopLedger(); a failed pass is logged and retried next time. */
export async function startLedger(opts: { once?: boolean } = {}): Promise<void> {
  stopping = false;
  console.log(`[ledger] data ${DATA_DIR}; writing ${LEDGER}; every ${EVERY_MS / 1000}s${opts.once ? " (once)" : ""}`);
  for (;;) {
    try {
      await runLedgerCycle();
    } catch (err) {
      console.error("[ledger] cycle failed:", (err as Error).message);
      agent.op(`cycle failed: ${(err as Error).message.slice(0, 60)}`, false);
      if (opts.once) process.exitCode = 1;
    }
    if (opts.once || stopping) return;
    agent.wait("Waiting for outcomes to come due", Date.now() + EVERY_MS);
    await new Promise<void>((r) => {
      const t = setTimeout(r, EVERY_MS);
      wake = () => {
        clearTimeout(t);
        r();
      };
    });
    wake = null;
    if (stopping) return;
  }
}

export function stopLedger(): void {
  stopping = true;
  wake?.();
}

// `npm run ledger`: run on its own
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.on("SIGINT", () => {
    console.log("[ledger] stopping");
    process.exit(0);
  });
  void startLedger({ once: process.argv.includes("--once") });
}
