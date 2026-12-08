/**
 * Builds the Aspis view of a wallet: Phoenix trader state + live order book +
 * 1m candles + funding -> AspisPositionsResponse.
 */
import type { AspisPosition, AspisPositionsResponse, PipelineStep } from "@/types/aspis";
import {
  biggestBurst,
  exitCost,
  explain,
  fundingPerDay,
  normalizeBook,
  shield,
  shieldWall,
  solflareUrl,
  trafficLight,
} from "@/lib/engine";
import { price, shortWallet, usdCompact } from "@/lib/format";
import {
  type FetchInfo,
  getCandles1m,
  getMarketStats,
  getOrderbook,
  RateLimitedError,
  resolveTraderState,
} from "@/lib/phoenix";

import { MAX_DETAILED, byClosestToLiq } from "@/lib/limits"; // book-walk only the positions closest to liquidation (Phoenix rate-limits bursts)

/** Span of the fine "near" wall, percent from mid. */
const NEAR_WALL_PCT = 3;

function errorWords(err: unknown): string {
  return err instanceof RateLimitedError ? "Phoenix rate limit; retry in a few seconds" : "Phoenix didn't answer";
}

const num = (v: unknown): number | null => {
  const n = Number(typeof v === "object" && v !== null ? (v as { ui?: unknown }).ui : v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Base units from Phoenix lots. The lot size isn't in the state payload, so
 * infer it as the power of ten closest to (notional / mark) / lots
 * (SOL: 0.01, BTC: 0.0001), then multiply exactly.
 */
function baseSize(lots: number, notional: number, mark: number | null): number {
  const abs = Math.abs(lots);
  if (!mark || !notional || !abs) return mark ? Number((notional / mark).toPrecision(6)) : 0;
  const lotSize = 10 ** Math.round(Math.log10(notional / mark / abs));
  return Number((abs * lotSize).toPrecision(12));
}

/** Called as each real step of the pipeline finishes (the agent console streams these). */
export type StepSink = (step: PipelineStep) => void;

/** Runs fn with a FetchInfo and measures it. */
async function timed<T>(fn: (info: FetchInfo) => Promise<T>): Promise<{ v: T; ms: number; cached: boolean }> {
  const info: FetchInfo = {};
  const t = performance.now();
  const v = await fn(info);
  return { v, ms: Math.round(performance.now() - t), cached: !!info.cached };
}

const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

export async function buildPositions(wallet: string, onStep?: StepSink): Promise<AspisPositionsResponse> {
  const warnings: string[] = [];
  const t0 = performance.now();
  // Steps expected so far; grows once the positions are known (drives the console's shield drawing).
  let expected = 3;
  const emit = (st: Omit<PipelineStep, "at" | "expected">) =>
    onStep?.({ ...st, at: Math.round(performance.now() - t0), expected });

  // Trader state and market stats in parallel; each step is reported as soon as it lands.
  const stateTask = timed((info: FetchInfo & { viaTraderKey?: boolean }) =>
    resolveTraderState(wallet, info).then((v) => ({ v, via: !!info.viaTraderKey })),
  ).then(
    (r) => {
      const st = r.v.v;
      emit({
        id: "wallet",
        label: `Resolving ${shortWallet(wallet)}`,
        result: !st.snapshot?.subaccounts?.length
          ? "no Phoenix trader account yet"
          : r.v.via
            ? `trader key of ${shortWallet(st.authority)}, trader account #${st.traderPdaIndex}`
            : `Phoenix trader account #${st.traderPdaIndex}`,
        ms: r.ms,
        cached: r.cached,
        status: "ok",
      });
      return { state: st, ms: r.ms };
    },
    (err: unknown) => {
      emit({ id: "wallet", label: `Resolving ${shortWallet(wallet)}`, result: errorWords(err), ms: 0, status: "error" });
      throw err;
    },
  );
  const statsTask = timed((info) => getMarketStats(info)).then(
    (r) => {
      emit({
        id: "stats",
        label: "Fetching market stats",
        result: `${plural(r.v.markets.length, "market")}: mark prices and funding`,
        ms: r.ms,
        cached: r.cached,
        status: "ok",
      });
      return r.v;
    },
    (err: unknown) => {
      emit({ id: "stats", label: "Fetching market stats", result: errorWords(err), ms: 0, status: "error" });
      throw err;
    },
  );
  const [{ state }, stats] = await Promise.all([stateTask, statsTask]);
  const tParse = performance.now();
  const statBySymbol = new Map(stats.markets.map((m) => [m.symbol, m]));

  // 1) flatten Phoenix rows
  type Row = Omit<AspisPosition, "shield" | "exit" | "light" | "explanation"> & { detailed: boolean };
  const rows: Row[] = [];
  for (const sub of state.snapshot?.subaccounts ?? []) {
    if (sub.marginError) warnings.push(`Subaccount ${sub.subaccountIndex}: margin unavailable (${sub.marginError})`);
    for (const p of sub.positions ?? []) {
      const lots = Number(p.basePositionLots);
      if (!lots) continue;
      const side = lots > 0 ? "long" : "short";
      const pm = sub.margin?.positions?.[p.symbol];
      const stat = statBySymbol.get(p.symbol);
      const mark = stat?.mark_price ?? null;
      const value = num(pm?.positionValue);
      const liqRaw = num(pm?.liquidationPrice);
      const liq = liqRaw !== null && liqRaw > 0 ? liqRaw : null; // Phoenix returns -1 for "no liquidation price"
      const notional = value !== null ? Math.abs(value) : 0;
      const size = baseSize(lots, notional, mark);
      // margin.unrealizedPnl is per subaccount (all cross positions share it), so
      // compute per position: signed position value + virtual quote position.
      const vq = Number(p.virtualQuotePositionLots);
      const entry = Number(p.entryPriceUsd);
      const upnl =
        value !== null && Number.isFinite(vq)
          ? value + vq / 1e6
          : mark && Number.isFinite(entry)
            ? (mark - entry) * size * (side === "long" ? 1 : -1)
            : null;
      const distance =
        liq !== null && mark ? ((side === "long" ? mark - liq : liq - mark) / mark) * 100 : null;
      const hourly = stat?.current_funding_rate ?? null;
      rows.push({
        id: `${p.symbol}-${sub.subaccountIndex}`,
        symbol: p.symbol,
        subaccount: sub.subaccountIndex,
        isolated: sub.subaccountIndex !== 0,
        side,
        sizeBase: size,
        notionalUsd: Math.round(notional * 100) / 100,
        entryPrice: Number(p.entryPriceUsd ?? NaN),
        markPrice: mark ?? NaN,
        liqPrice: liq,
        distanceToLiqPct: distance !== null ? Math.round(distance * 100) / 100 : null,
        uPnlUsd: upnl !== null ? Math.round(upnl * 100) / 100 : null,
        riskState: sub.margin?.riskState ?? null,
        riskTier: sub.margin?.riskTier ?? null,
        funding: { hourlyRatePct: hourly, usdPerDay: fundingPerDay(hourly, side, notional) },
        actions: { solflareUrl: solflareUrl() },
        detailed: false,
      });
    }
  }

  // 2) book-walk the positions closest to liquidation
  const order = [...rows].sort(byClosestToLiq);
  order.slice(0, MAX_DETAILED).forEach((r) => (r.detailed = true));
  const detailedCount = Math.min(rows.length, MAX_DETAILED);
  const skipped = rows.length - detailedCount;
  expected = 3 + detailedCount * 4 + (skipped > 0 ? 1 : 0);
  const subs = state.snapshot?.subaccounts?.length ?? 0;
  emit({
    id: "state",
    label: "Reading trader state",
    result: `${plural(subs, "subaccount")} · ${plural(rows.length, "position")} · slot ${state.slot?.toLocaleString("en-US") ?? "—"}`,
    ms: Math.round(performance.now() - tParse),
    status: "ok",
  });
  if (skipped > 0) {
    warnings.push(`Shield and exit cost computed for the ${MAX_DETAILED} positions closest to liquidation, of ${rows.length}.`);
    emit({
      id: "skip",
      label: `Skipping the book walk for ${plural(skipped, "position further from liquidation")}`,
      result: `Aspis walks the ${MAX_DETAILED} closest to liquidation (Phoenix rate-limits bursts)`,
      ms: 0,
      status: "skip",
    });
  }

  const out: AspisPosition[] = [];
  for (const r of rows) {
    let sh: AspisPosition["shield"] = { usdToLiq: null, bookExhausted: false, bookCoversPct: null, shieldIsLowerBound: false, biggestBurstUsd: null, ratio: null, wall: null };
    let ex: AspisPosition["exit"] = { slippagePct: null, slippageUsd: null };
    let spark: number[] | undefined;
    if (r.detailed) {
      let emitted = 0;
      const protect = r.side === "long" ? "bid" : "ask";
      const burstWord = r.side === "long" ? "sell" : "buy";
      try {
        // Book and candles in parallel; each step is reported when its own work is done.
        const bookTask = timed((info) => getOrderbook(r.symbol, info)).then((res) => {
          const t = performance.now();
          const book = normalizeBook(res.v);
          const s = shield(book, r.side, r.liqPrice);
          const levels = r.side === "long" ? book.bids : book.asks;
          const liq = r.liqPrice;
          const walked = liq == null ? levels.length : levels.filter(([px]) => (r.side === "long" ? px >= liq : px <= liq)).length;
          emit({
            id: `book:${r.id}`,
            label: `Walking ${r.symbol} order book`,
            result:
              liq == null
                ? `${plural(levels.length, `${protect} level`)} · no liquidation price`
                : s.usdToLiq == null
                  ? `no visible ${protect}s`
                  : s.bookExhausted
                    ? `${plural(walked, `${protect} level`)} walked · the visible book ends before ${price(liq)}: ${usdCompact(s.usdToLiq)} in all`
                    : `${plural(walked, `${protect} level`)} walked · ${usdCompact(s.usdToLiq)} between ${price(r.markPrice)} and liquidation at ${price(liq)}`,
            ms: res.ms + Math.round(performance.now() - t),
            cached: res.cached,
            status: "ok",
          });
          emitted++;
          return { book, s };
        });
        const candleTask = timed((info) => getCandles1m(r.symbol, info)).then((res) => {
          const t = performance.now();
          const burst = biggestBurst(res.v, r.side);
          emit({
            id: `candles:${r.id}`,
            label: `Scanning ${r.symbol} candles`,
            result: `${plural(res.v.length, "one-minute candle")} · biggest ${burstWord} burst ${burst ? usdCompact(burst) : "none"}`,
            ms: res.ms + Math.round(performance.now() - t),
            cached: res.cached,
            status: "ok",
          });
          emitted++;
          return { candles: res.v, burst };
        });
        const [bookRes, candleRes] = await Promise.allSettled([bookTask, candleTask]);
        if (bookRes.status === "rejected") throw bookRes.reason;
        if (candleRes.status === "rejected") throw candleRes.reason;
        const { book, s } = bookRes.value;
        const { candles, burst } = candleRes.value;
        const tShield = performance.now();
        // usdToLiq is all visible liquidity between mid and the liquidation price;
        // once it is gone nothing visible stands in the way, so the burst
        // comparison holds even when the book thins out before liq.
        const ratio = s.usdToLiq !== null && burst ? Math.round((s.usdToLiq / burst) * 10) / 10 : null;
        const wall = shieldWall(book, r.side, r.liqPrice, burst);
        // A finer wall over the first few percent, for the chart when the full wall is too coarse to read.
        const wallNear =
          wall && Math.abs(wall.prices[wall.prices.length - 1] - wall.prices[0]) / wall.prices[0] > NEAR_WALL_PCT / 100
            ? shieldWall(book, r.side, r.liqPrice, burst, undefined, NEAR_WALL_PCT)
            : null;
        sh = { ...s, biggestBurstUsd: burst, ratio, wall, ...(wallNear ? { wallNear } : {}) };
        emit({
          id: `shield:${r.id}`,
          label: `${r.symbol} ${r.side} shield`,
          result:
            ratio != null
              ? `${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}× today's biggest one-minute ${burstWord}`
              : r.liqPrice == null
                ? "nothing can liquidate it right now"
                : "no ratio: no visible book or no burst today",
          ms: Math.round(performance.now() - tShield),
          status: "ok",
        });
        emitted++;
        const fund = r.funding.usdPerDay;
        emit({
          id: `funding:${r.id}`,
          label: `Checking ${r.symbol} funding`,
          result:
            fund == null
              ? "no funding rate published"
              : `you ${fund > 0 ? "earn" : "pay"} $${Math.abs(fund).toFixed(2)}/day (${r.funding.hourlyRatePct?.toFixed(4)}%/h)`,
          ms: 0,
          status: "ok",
        });
        emitted++;
        // last hour of closes for the card's sparkline (same candles, no extra request)
        spark = candles
          .slice(-60)
          .map((c) => c.close)
          .filter(Number.isFinite);
        const e = exitCost(book, r.side, r.sizeBase);
        ex = { slippagePct: e.slippagePct, slippageUsd: e.slippageUsd };
        if (!e.filledAll && e.slippagePct !== null) warnings.push(`${r.symbol}: visible book too thin to close the whole position at once.`);
      } catch (err) {
        warnings.push(
          err instanceof RateLimitedError
            ? `${r.symbol}: Phoenix rate limit — shield will appear on the next refresh.`
            : `${r.symbol}: order book unavailable.`,
        );
        expected -= 4 - emitted - 1; // the error line stands in for the steps that didn't happen
        emit({
          id: `error:${r.id}`,
          label: `${r.symbol} ${r.side}`,
          result:
            err instanceof RateLimitedError ? "Phoenix rate limit; the shield appears on the next refresh" : "order book unavailable just now",
          ms: 0,
          status: "error",
        });
      }
    }
    const base: Omit<Row, "detailed"> = { ...r };
    delete (base as Partial<Row>).detailed;
    const light = trafficLight({
      distanceToLiqPct: base.distanceToLiqPct,
      riskTier: base.riskTier,
      bookExhausted: sh.bookExhausted,
      ratio: sh.ratio,
    });
    const pos: AspisPosition = { ...base, shield: sh, exit: ex, light, explanation: "", ...(spark?.length ? { spark } : {}) };
    pos.explanation = explain(pos);
    out.push(pos);
  }

  const rank = { red: 0, amber: 1, green: 2 } as const;
  out.sort((a, b) => rank[a.light] - rank[b.light] || b.notionalUsd - a.notionalUsd);

  return { wallet: state.authority ?? wallet, asOf: new Date().toISOString(), positions: out, warnings };
}
