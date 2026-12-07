/**
 * Aspis watcher
 * -------------
 * Runs next to the recorder and polls Phoenix's REST API, gently:
 *
 *  1. Positions: every POS_EVERY_MS, reads each wallet in data/watchlist.txt
 *     (/v1/trader/state/<wallet>) and appends a compact snapshot per position,
 *     including Phoenix's own liquidation price and the distance to it, to
 *     data/raw/<UTC-date>/positions.ndjson. Prints a line when a position is
 *     close to liquidation or its risk state changes.
 *
 *  2. Liquidations: every FILLS_EVERY_MS, reads recent fills per market
 *     (/v1/trades/<symbol>/fills) and appends new fills whose instructionType
 *     mentions liquidation to data/raw/<UTC-date>/liquidations.ndjson.
 *
 * Run:  npm run watch   (or as part of `npm start`, see src/main.ts)
 * Env:  SYMBOLS=SOL,BTC,ETH,NVDA,TSLA  POS_EVERY_MS=120000  FILLS_EVERY_MS=30000  DATA_DIR
 *
 * <DATA_DIR>/watchlist.txt: one wallet per line, optional ",<traderPdaIndex>".
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hasActivity, hashRef, recordActivity, shortWallet } from "./activity.js";
import { type Agent, agents, dur, opPath } from "./agents.js";
import { RAW_DIR, WATCHLIST, seedWatchlist } from "./paths.js";

const REST_URL = process.env.PHOENIX_REST ?? "https://perp-api.phoenix.trade";
const SYMBOLS = (process.env.SYMBOLS ?? "SOL,BTC,ETH,NVDA,TSLA").split(",").map((s) => s.trim()).filter(Boolean);
const POS_EVERY_MS = Number(process.env.POS_EVERY_MS ?? 120_000);
const FILLS_EVERY_MS = Number(process.env.FILLS_EVERY_MS ?? 30_000);
const GAP_MS = 2_000; // spacing between requests (Phoenix rate-limits bursts)
const NEAR_LIQ_PCT = 5; // print a warning when a position is within this % of liquidation

let stopping = false;
const sleepers = new Set<() => void>();
/** Interruptible by stopWatcher(), so shutdown doesn't wait out a 2-minute pause. */
const sleep = (ms: number) =>
  new Promise<void>((r) => {
    if (stopping) return r();
    const done = () => {
      clearTimeout(t);
      sleepers.delete(done);
      r();
    };
    const t = setTimeout(done, ms);
    sleepers.add(done);
  });

/** Time of the last completed positions poll (ms), for /health. */
export let lastPositionsPollAt: number | null = null;

/** What the last positions poll saw, for the Watch room (/activity.json). */
export interface RiskiestPosition {
  wallet: string;
  sub: number;
  symbol: string;
  side: "long" | "short";
  distPct: number;
  mark: number | null;
  liq: number;
  valueUsd: number | null;
  at: number;
}
export const watcherState: {
  lastPoll: { at: number; wallets: number; positions: number; ms: number } | null;
  riskiest: RiskiestPosition | null;
  wallets: string[];
} = { lastPoll: null, riskiest: null, wallets: [] };

// Distance thresholds, the same as the Telegram bot's: an event when a position first goes below
// one of them; it re-arms once the position is back 1 point above it.
const LEVELS = [10, 5, 3, 2, 1];
const REARM_PP = 1;
const fired = new Map<string, Set<number>>();
const utcDay = () => new Date().toISOString().slice(0, 10);

function append(bucket: string, obj: unknown): void {
  const dir = join(RAW_DIR, utcDay());
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, `${bucket}.ndjson`), JSON.stringify({ rt: Date.now(), msg: obj }) + "\n");
}

// ---------- HTTP with 429 backoff ----------
let cooldownUntil = 0;
/** GET from Phoenix; `agent` gets an op line for it unless `quiet` (the caller writes its own). */
async function getJson(path: string, agent: Agent, quiet = false): Promise<{ status: number; body: any; ms: number }> {
  const wait = cooldownUntil - Date.now();
  if (wait > 0) {
    agent.step(`Phoenix asked to slow down · pausing ${Math.ceil(wait / 1000)} s`);
    await sleep(wait);
  }
  const t0 = performance.now();
  let res: Response;
  try {
    res = await fetch(`${REST_URL}${path}`);
  } catch (err) {
    agent.op(`GET ${opPath(path)} → network error`, false);
    throw err;
  }
  const text = await res.text();
  const ms = performance.now() - t0;
  if (res.status === 429) {
    cooldownUntil = Date.now() + 15_000;
    console.warn(`[http] 429 rate limited on ${path} — pausing 15s`);
    agent.op(`GET ${opPath(path)} → 429 · pausing 15 s`, false);
  } else if (!quiet) {
    agent.op(`GET ${opPath(path)} → ${res.status} · ${dur(ms)}`, res.ok);
  }
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* keep text */
  }
  return { status: res.status, body, ms };
}

// ---------- shared: mark prices for all markets ----------
async function markPrices(agent: Agent): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const r = await getJson("/v1/markets/stats/latest", agent);
  for (const m of r.body?.markets ?? []) {
    if (m?.symbol && Number.isFinite(Number(m.mark_price))) out.set(m.symbol, Number(m.mark_price));
  }
  return out;
}

const ui = (v: any): number | null => {
  if (v == null) return null;
  const n = Number(typeof v === "object" ? v.ui : v);
  return Number.isFinite(n) ? n : null;
};

// ---------- 1) positions ----------
function readWatchlist(): Array<{ wallet: string; pda?: number }> {
  if (!existsSync(WATCHLIST)) return [];
  return readFileSync(WATCHLIST, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => {
      const [wallet, pda] = l.split(",").map((s) => s.trim());
      return { wallet, pda: pda !== undefined && pda !== "" ? Number(pda) : undefined };
    });
}

const lastRisk = new Map<string, string>();

async function pollPositions(): Promise<void> {
  const list = readWatchlist();
  if (list.length === 0) {
    console.log(`[pos] ${WATCHLIST} is empty or missing — nothing to watch`);
    return;
  }
  const t0 = Date.now();
  const agent = agents.watcher;
  agent.begin("Reading mark prices for all markets", list.length);
  const marks = await markPrices(agent);
  await sleep(GAP_MS);
  let rows = 0;
  let riskiest: RiskiestPosition | null = null;
  const seen = new Set<string>();
  for (const [i, { wallet, pda }] of list.entries()) {
    if (stopping) return;
    agent.step(`Reading wallet ${i + 1}/${list.length} · ${shortWallet(wallet)}`, i);
    try {
      const q = pda !== undefined ? `?traderPdaIndex=${pda}` : "";
      const r = await getJson(`/v1/trader/state/${encodeURIComponent(wallet)}${q}`, agent);
      agent.count("walletsPolled");
      if (r.status !== 200) {
        console.log(`[pos] ${wallet.slice(0, 6)}… HTTP ${r.status}`);
        await sleep(GAP_MS);
        continue;
      }
      for (const sub of r.body?.snapshot?.subaccounts ?? []) {
        const m = sub.margin ?? {};
        const riskKey = `${wallet}:${sub.subaccountIndex}`;
        const risk = `${m.riskState ?? "?"}/${m.riskTier ?? "?"}`;
        if (sub.positions?.length && lastRisk.has(riskKey) && lastRisk.get(riskKey) !== risk) {
          console.log(`[pos] ⚠ ${wallet.slice(0, 6)}… sub${sub.subaccountIndex} risk ${lastRisk.get(riskKey)} -> ${risk}`);
        }
        lastRisk.set(riskKey, risk);

        for (const p of sub.positions ?? []) {
          const pm = m.positions?.[p.symbol] ?? {};
          const lots = Number(p.basePositionLots);
          const side = lots > 0 ? "long" : "short";
          const liq = ui(pm.liquidationPrice);
          const mark = marks.get(p.symbol) ?? null;
          // Phoenix returns -1 when no price would liquidate the subaccount
          const hasLiq = liq !== null && liq > 0;
          const distPct =
            hasLiq && mark ? (side === "long" ? (mark - liq!) / mark : (liq! - mark) / mark) * 100 : null;

          const row = {
            wallet,
            pda: r.body?.traderPdaIndex ?? pda ?? 0,
            sub: sub.subaccountIndex,
            symbol: p.symbol,
            side,
            lots,
            entry: Number(p.entryPriceUsd ?? NaN),
            value: ui(pm.positionValue),
            mark,
            liq: hasLiq ? liq : null,
            distPct: distPct !== null ? Number(distPct.toFixed(3)) : null,
            risk: m.riskState ?? null,
            tier: m.riskTier ?? null,
            uPnl: ui(m.unrealizedPnl),
            collateral: sub.collateral ?? null,
            slot: r.body?.slot ?? null,
          };
          append("positions", row);
          rows++;
          agent.count("positionsRead");
          if (distPct !== null && hasLiq) {
            if (!riskiest || distPct < riskiest.distPct) {
              riskiest = { wallet, sub: row.sub, symbol: p.symbol, side, distPct: row.distPct!, mark, liq: liq!, valueUsd: row.value, at: Date.now() };
            }
            const key = `${wallet}:${row.sub}:${p.symbol}:${side}`;
            seen.add(key);
            const had = fired.get(key);
            if (!had) {
              // first sight: levels already below are not news
              fired.set(key, new Set(LEVELS.filter((l) => distPct < l)));
            } else {
              for (const l of [...had]) if (distPct >= l + REARM_PP) had.delete(l);
              const crossed = LEVELS.filter((l) => distPct < l && !had.has(l));
              crossed.forEach((l) => had.add(l));
              if (crossed.length) {
                const level = Math.min(...crossed);
                recordActivity({
                  kind: "distance",
                  text: `${shortWallet(wallet)} ${p.symbol} ${side} crossed ${level}% — ${distPct.toFixed(2)}% from liquidation`,
                  wallet: shortWallet(wallet),
                  symbol: p.symbol,
                  side,
                  usd: row.value != null ? Math.abs(row.value) : undefined,
                  n: { level, distancePct: Number(distPct.toFixed(2)) },
                });
              }
            }
          }
          if (distPct !== null && distPct < NEAR_LIQ_PCT) {
            console.log(
              `[pos] ${wallet.slice(0, 6)}… sub${row.sub} ${p.symbol} ${side} $${Math.abs(row.value ?? 0).toFixed(0)} ` +
                `mark=${mark} liq=${liq} -> ${distPct.toFixed(2)}% from liquidation (${row.risk}/${row.tier})`,
            );
          }
        }
      }
    } catch (err: any) {
      console.log(`[pos] ${wallet.slice(0, 6)}… error ${err?.message ?? err}`);
    }
    agent.step(`Reading wallet ${i + 1}/${list.length} · ${shortWallet(wallet)}`, i + 1);
    await sleep(GAP_MS);
  }
  lastPositionsPollAt = Date.now();
  for (const k of [...fired.keys()]) if (!seen.has(k)) fired.delete(k); // closed positions
  const ms = Date.now() - t0;
  watcherState.lastPoll = { at: lastPositionsPollAt, wallets: list.length, positions: rows, ms };
  watcherState.riskiest = riskiest;
  watcherState.wallets = list.map((w) => w.wallet);
  agent.end(`${list.length} wallet${list.length === 1 ? "" : "s"}, ${rows} position${rows === 1 ? "" : "s"} in ${(ms / 1000).toFixed(1)} s`);
  recordActivity({
    kind: "poll",
    text: `Checked ${list.length} wallet${list.length === 1 ? "" : "s"}, ${rows} position${rows === 1 ? "" : "s"} in ${(ms / 1000).toFixed(1)} s`,
    n: { wallets: list.length, positions: rows, ms },
  });
  console.log(`[pos] ${new Date().toISOString()} ${list.length} wallets, ${rows} positions recorded`);
}

// ---------- 2) liquidation fills ----------
const seenFills = new Set<string>();
let fillsChecked = 0;

async function pollFills(): Promise<void> {
  const agent = agents.scanner;
  agent.begin(`Checking ${SYMBOLS[0]} fills`, SYMBOLS.length);
  let newTotal = 0;
  let liqTotal = 0;
  for (const [i, symbol] of SYMBOLS.entries()) {
    if (stopping) return;
    agent.step(`Checking ${symbol} fills · market ${i + 1}/${SYMBOLS.length}`, i);
    try {
      const r = await getJson(`/v1/trades/${encodeURIComponent(symbol)}/fills?limit=200`, agent, true);
      let fresh = 0;
      // one Watch room event per liquidation transaction (it can fill at several prices)
      const liqs = new Map<string, { market: string; at: number; usd: number; base: number }>();
      if (r.status === 200) {
        for (const f of r.body?.data ?? []) {
          const key = `${f.transactionSignature}|${f.price}|${f.baseQty}|${f.instructionType}`;
          if (seenFills.has(key)) continue;
          seenFills.add(key);
          fillsChecked++;
          fresh++;
          if (/liquidat/i.test(String(f.instructionType ?? ""))) {
            append("liquidations", f);
            const sig = String(f.transactionSignature ?? key);
            const g = liqs.get(sig) ?? { market: String(f.marketSymbol ?? symbol), at: Date.parse(f.timestamp) || Date.now(), usd: 0, base: 0 };
            g.usd += Math.abs(Number(f.quoteQty) || 0);
            g.base += Number(f.baseQty) || 0;
            liqs.set(sig, g);
            console.log(
              `[liq] ${f.timestamp} ${f.marketSymbol} ${f.instructionType} qty=${f.baseQty} @ ${f.price} (quote ${f.quoteQty})`,
            );
          }
        }
      }
      newTotal += fresh;
      agent.count("fillsChecked", fresh);
      let found = 0;
      for (const [sig, g] of liqs) {
        const ref = hashRef(sig);
        // only recent ones (the first poll after a start sees the last 200 fills), each once
        if (Date.now() - g.at > 6 * 3600_000 || hasActivity(ref)) continue;
        const sold = g.base < 0;
        const ev = recordActivity({
          at: g.at,
          kind: "liquidation",
          text: `${g.market} ${sold ? "long" : "short"} liquidated, ${sold ? "sold" : "bought"} into the book`,
          symbol: g.market,
          side: sold ? "long" : "short",
          usd: Math.round(g.usd * 100) / 100,
          ref,
        });
        found++;
        agent.count("liquidationsFound");
        agent.found(ev.id, g.at);
      }
      liqTotal += found;
      if (r.status === 200) {
        agent.op(
          `fills ${symbol} → 200 · ${fresh} new${found ? ` · ${found} liquidation${found === 1 ? "" : "s"}` : ""} · ${dur(r.ms)}`,
        );
      } else if (r.status !== 429) {
        agent.op(`fills ${symbol} → ${r.status} · ${dur(r.ms)}`, false);
      }
    } catch (err: any) {
      console.log(`[liq] ${symbol} error ${err?.message ?? err}`);
      agent.op(`fills ${symbol} → ${String(err?.message ?? err).slice(0, 60)}`, false);
    }
    agent.step(`Checking ${symbol} fills · market ${i + 1}/${SYMBOLS.length}`, i + 1);
    await sleep(GAP_MS);
  }
  if (seenFills.size > 50_000) seenFills.clear(); // keep memory bounded
  agent.end(
    `${SYMBOLS.length} markets, ${newTotal} new fill${newTotal === 1 ? "" : "s"}, ${liqTotal} liquidation${liqTotal === 1 ? "" : "s"}`,
  );
}

/** Distinct liquidation transactions with a fill timestamp today (UTC), from today's liquidations.ndjson. */
let liqTodayCache: { at: number; day: string; n: number } | null = null;
export function liquidationsToday(): number {
  const day = utcDay();
  if (liqTodayCache && liqTodayCache.day === day && Date.now() - liqTodayCache.at < 30_000) return liqTodayCache.n;
  const sigs = new Set<string>();
  const path = join(RAW_DIR, day, "liquidations.ndjson");
  if (existsSync(path)) {
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const f = JSON.parse(line).msg;
        if (String(f?.timestamp ?? "").slice(0, 10) === day) sigs.add(String(f.transactionSignature));
      } catch {
        /* skip */
      }
    }
  }
  liqTodayCache = { at: Date.now(), day, n: sigs.size };
  return sigs.size;
}

// ---------- loops (sequential, so requests never overlap) ----------
async function loop(name: string, fn: () => Promise<void>, every: number, agent: Agent, idle: string): Promise<void> {
  while (!stopping) {
    const t0 = Date.now();
    try {
      await fn();
    } catch (err: any) {
      console.log(`[${name}] ${err?.message ?? err}`);
      agent.op(`cycle failed: ${String(err?.message ?? err).slice(0, 60)}`, false);
    }
    const delay = Math.max(1_000, every - (Date.now() - t0));
    agent.wait(idle, Date.now() + delay);
    await sleep(delay);
  }
}

/** Starts both polling loops; resolves when they have stopped (after stopWatcher()). */
export async function startWatcher(): Promise<void> {
  stopping = false;
  if (seedWatchlist()) console.log(`[watcher] seeded ${WATCHLIST} from worker/seed/watchlist.txt`);
  const stats = setInterval(() => console.log(`[liq] ${new Date().toISOString()} fills checked so far: ${fillsChecked}`), 300_000);
  stats.unref();
  console.log(`[watcher] watchlist: ${WATCHLIST}`);
  console.log(`[watcher] positions every ${POS_EVERY_MS / 1000}s, liquidation fills for ${SYMBOLS.join(",")} every ${FILLS_EVERY_MS / 1000}s`);
  try {
    await Promise.all([
      loop("pos", pollPositions, POS_EVERY_MS, agents.watcher, "Waiting for the next wallet poll"),
      (async () => {
        agents.scanner.wait("Waiting for the next fills check", Date.now() + 5_000);
        await sleep(5_000); // offset the two loops a little
        await loop("liq", pollFills, FILLS_EVERY_MS, agents.scanner, "Waiting for the next fills check");
      })(),
    ]);
  } finally {
    clearInterval(stats);
  }
}

export function stopWatcher(): void {
  stopping = true;
  for (const wake of [...sleepers]) wake();
}

// `npm run watch`: run on its own
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void startWatcher();
}
