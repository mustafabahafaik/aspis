/**
 * Offline checks for the ledger logic against the recorded data (no Phoenix calls).
 * Run: npx tsx src/ledger/selftest.ts
 */
import { join, resolve } from "node:path";
import { candleSeries, horizonOutcome, relabelStatus, statusOutcome, H15, H1 } from "./resolve.js";
import { radarEvents, readLiquidationFills, readPositionRows, type PosRow } from "./sources.js";
import type { LedgerEvent } from "./types.js";

const RAW = resolve(join(import.meta.dirname, "..", "..", "..", "data", "raw"));
let fails = 0;
const check = (name: string, ok: boolean, info = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${info ? ` — ${info}` : ""}`);
};

const base = { id: "t", source: "radar", trigger: "distance", triggers: ["distance"], level: 2, critical: true, light: "red",
  outcome: { m15: null, h1: null, status: null } } as const;
const ev = (o: Partial<LedgerEvent>): LedgerEvent => ({ ...base, wallet: "W", symbol: "SOL", side: "long", subaccount: 0,
  ts: new Date(0).toISOString(), markPrice: 100, liqPrice: 95, distanceToLiqPct: 5, ...o, outcome: { m15: null, h1: null, status: null } } as LedgerEvent);

// --- radar hysteresis on synthetic rows ---
const T0 = Date.UTC(2026, 0, 1);
const row = (min: number, d: number): PosRow => ({ rt: T0 + min * 60_000, wallet: "W", sub: 0, symbol: "SOL", side: "long", mark: 100, liq: 100 - d, distPct: d, risk: null, tier: "safe" });
const seq = [8, 6, 4.9, 4.5, 2.9, 3.5, 4.1, 2.95, 1.5, 1.9, 2.5, 3.1, 1.8].map((d, i) => row(i * 2, d));
const r = radarEvents(seq).map((e) => e.level);
check("radar: 5 → 3 → (re-arm 3 at ≥4) 3 → 2 → (re-arm 2 at ≥3) 2", JSON.stringify(r) === JSON.stringify([5, 3, 3, 2, 2]), JSON.stringify(r));
check("radar: baseline on first sight", radarEvents([row(0, 1.5), row(2, 1.4)]).length === 0);
check("radar: new position after a 10+ min gap is baselined", radarEvents([row(0, 6), row(30, 2.5)]).length === 0);

// --- horizon outcomes on synthetic candles ---
const c = (min: number, close: number, low: number, high: number) => ({ time: T0 + min * 60_000, open: close, close, low, high, markClose: close, markLow: low, markHigh: high });
const candles = Array.from({ length: 70 }, (_, m) => c(m, 100 - (m === 30 ? 2 : 0) - m * 0.01, 99.9 - m * 0.01 - (m === 30 ? 2.5 : 0), 100.1));
const e1 = ev({ ts: new Date(T0 + 30_000).toISOString() });
const m15 = horizonOutcome(e1, H15, [candleSeries(candles)], Date.now());
check("+15m price = close of candle ending at the horizon", m15?.price === candles[14].close, String(m15?.price));
check("+15m adverse move (long, price down = positive)", Math.abs((m15?.adverseMovePct ?? 0) - 0.14) < 1e-9, String(m15?.adverseMovePct));
const h1 = horizonOutcome(e1, H1, [candleSeries(candles)], Date.now());
check("+1h worst price is the window's mark low", h1?.worstPrice === candles[30].markLow, `${h1?.worstPrice}`);
check("+1h closest distance uses the alert's liq price", Math.abs((h1?.minDistanceToLiqPct ?? 0) - ((candles[30].markLow - 95) / candles[30].markLow) * 100) < 1e-3, `${h1?.minDistanceToLiqPct}`);
const short = horizonOutcome({ ...e1, side: "short", liqPrice: 105 }, H15, [candleSeries(candles)], Date.now());
check("short: price down = negative adverse", (short?.adverseMovePct ?? 0) < 0 && short?.worstPrice === 100.1, JSON.stringify(short));
check("no candles → null (stays pending)", horizonOutcome(e1, H15, [candleSeries([])], Date.now()) === null);

// --- status against the real recording ---
const rows = await readPositionRows(RAW);
const fills = await readLiquidationFills(RAW);
const hcte = rows.find((x) => x.wallet.startsWith("HCTe"))!.wallet;
const at = (hhmm: string) => new Date(`2026-12-05T${hhmm}:00Z`).toISOString();
const now = Date.now();
const s1 = statusOutcome(ev({ wallet: hcte, symbol: "BTC", side: "long", subaccount: 1, ts: at("21:30") }), { rows, fills, history: [], liveOpen: null, now });
check("HCTe BTC long (vanished after 21:58, no liq) → closed", s1?.status === "closed", s1?.evidence);
const gapFill = { ts: Date.parse(at("21:59")), symbol: "BTC", price: 1, qty: 1, signature: "x", trader: null };
const s2 = statusOutcome(ev({ wallet: hcte, symbol: "BTC", side: "long", subaccount: 1, ts: at("21:30") }), { rows, fills: [...fills, gapFill], history: [], liveOpen: null, now });
check("same, with an anonymous BTC liquidation fill in the gap → closed + liqPrintedNearby", s2?.status === "closed" && s2.liqPrintedNearby?.at === at("21:59"), s2?.evidence);
const s2b = statusOutcome(ev({ wallet: hcte, symbol: "BTC", side: "long", subaccount: 1, ts: at("21:30") }), { rows, fills: [...fills, { ...gapFill, trader: hcte }], history: [], liveOpen: null, now });
check("a fill that names the trader → liquidated (fill-trader)", s2b?.status === "liquidated" && s2b.liquidation?.evidence === "fill-trader");
const oldLiq = ev({ wallet: hcte, symbol: "SOL", side: "long", subaccount: 1, ts: at("22:35") });
oldLiq.outcome.status = { status: "liquidated", liquidatedWithin1h: true, closedWithin1h: false, liquidation: { at: at("22:59"), price: 56.07, size: -1.49, positionClosed: true, signature: "s", evidence: "vanished+market-fill" }, evidence: "old", resolvedAt: at("23:40") };
const r1 = relabelStatus(oldLiq, [], fills, now);
check("relabel: old vanished+market-fill, empty history → closed + liqPrintedNearby", r1?.status === "closed" && r1.liqPrintedNearby?.price === 56.07 && r1.relabeled?.from === "liquidated", r1?.evidence);
const r2 = relabelStatus(oldLiq, [{ timestamp: Date.parse(at("22:58")) / 1000, symbol: "SOL", subaccountIndex: 1, side: "LONG", size: "1.49", price: "56.1", positionClosed: true, signature: "s" }], fills, now);
check("relabel: history lists it → stays liquidated (liquidation-history)", r2?.status === "liquidated" && r2.liquidation?.evidence === "liquidation-history");
const s3 = statusOutcome(ev({ wallet: hcte, symbol: "BTC", side: "long", subaccount: 1, ts: at("21:30") }), { rows, fills, history: [{ timestamp: Date.parse(at("21:45")) / 1000, symbol: "BTC", subaccountIndex: 1, side: "LONG", size: "0.1", price: "44000", positionClosed: false, signature: "sig" }], liveOpen: null, now });
check("liquidation-history match wins", s3?.status === "liquidated" && s3.liquidation?.evidence === "liquidation-history");
const a73 = rows.find((x) => x.wallet.startsWith("73aU"))!.wallet;
const s4 = statusOutcome(ev({ wallet: a73, symbol: "SOL", side: "long", subaccount: 1, ts: at("21:07") }), { rows, fills, history: [], liveOpen: null, now });
check("73aU SOL long still there at +1h → open", s4?.status === "open");
const s5 = statusOutcome(ev({ wallet: "NotWatched", ts: at("21:07") }), { rows, fills, history: [], liveOpen: null, now });
check("untracked wallet, no live check → unknown", s5?.status === "unknown");
check("history fetch failed → retry later", statusOutcome(e1, { rows, fills, history: null, liveOpen: null, now }) === null);

console.log(fails ? `\n${fails} check(s) failed` : "\nall checks passed");
process.exit(fails ? 1 : 0);
