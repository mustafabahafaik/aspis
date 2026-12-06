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
const utcDay = () => new Date().toISOString().slice(0, 10);

function append(bucket: string, obj: unknown): void {
  const dir = join(RAW_DIR, utcDay());
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, `${bucket}.ndjson`), JSON.stringify({ rt: Date.now(), msg: obj }) + "\n");
}

// ---------- HTTP with 429 backoff ----------
let cooldownUntil = 0;
async function getJson(path: string): Promise<{ status: number; body: any }> {
  const wait = cooldownUntil - Date.now();
  if (wait > 0) await sleep(wait);
  const res = await fetch(`${REST_URL}${path}`);
  const text = await res.text();
  if (res.status === 429) {
    cooldownUntil = Date.now() + 15_000;
    console.warn(`[http] 429 rate limited on ${path} — pausing 15s`);
  }
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* keep text */
  }
  return { status: res.status, body };
}

// ---------- shared: mark prices for all markets ----------
async function markPrices(): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const r = await getJson("/v1/markets/stats/latest");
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
  const marks = await markPrices();
  await sleep(GAP_MS);
  let rows = 0;
  for (const { wallet, pda } of list) {
    if (stopping) return;
    try {
      const q = pda !== undefined ? `?traderPdaIndex=${pda}` : "";
      const r = await getJson(`/v1/trader/state/${encodeURIComponent(wallet)}${q}`);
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
    await sleep(GAP_MS);
  }
  lastPositionsPollAt = Date.now();
  console.log(`[pos] ${new Date().toISOString()} ${list.length} wallets, ${rows} positions recorded`);
}

// ---------- 2) liquidation fills ----------
const seenFills = new Set<string>();
let fillsChecked = 0;

async function pollFills(): Promise<void> {
  for (const symbol of SYMBOLS) {
    try {
      const r = await getJson(`/v1/trades/${encodeURIComponent(symbol)}/fills?limit=200`);
      if (r.status === 200) {
        for (const f of r.body?.data ?? []) {
          const key = `${f.transactionSignature}|${f.price}|${f.baseQty}|${f.instructionType}`;
          if (seenFills.has(key)) continue;
          seenFills.add(key);
          fillsChecked++;
          if (/liquidat/i.test(String(f.instructionType ?? ""))) {
            append("liquidations", f);
            console.log(
              `[liq] ${f.timestamp} ${f.marketSymbol} ${f.instructionType} qty=${f.baseQty} @ ${f.price} (quote ${f.quoteQty})`,
            );
          }
        }
      }
    } catch (err: any) {
      console.log(`[liq] ${symbol} error ${err?.message ?? err}`);
    }
    await sleep(GAP_MS);
  }
  if (seenFills.size > 50_000) seenFills.clear(); // keep memory bounded
}

// ---------- loops (sequential, so requests never overlap) ----------
async function loop(name: string, fn: () => Promise<void>, every: number): Promise<void> {
  while (!stopping) {
    const t0 = Date.now();
    try {
      await fn();
    } catch (err: any) {
      console.log(`[${name}] ${err?.message ?? err}`);
    }
    await sleep(Math.max(1_000, every - (Date.now() - t0)));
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
      loop("pos", pollPositions, POS_EVERY_MS),
      (async () => {
        await sleep(5_000); // offset the two loops a little
        await loop("liq", pollFills, FILLS_EVERY_MS);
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
