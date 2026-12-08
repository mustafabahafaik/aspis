/**
 * Aspis engine — pure functions, no I/O.
 *
 * Book-walk on Phoenix's live order book:
 *  - shield: dollars of market selling (long) / buying (short) needed to push
 *    the price from mid to the position's liquidation price
 *  - exit:   slippage cost of closing the position right now
 * plus funding in dollars per day, a traffic light and a one-line explanation.
 */
import type { AspisPosition, Light, ShieldWall } from "@/types/aspis";

export type Level = [price: number, size: number];
export interface Book {
  bids: Level[]; // best (highest) first
  asks: Level[]; // best (lowest) first
  mid: number | null;
}
export interface Candle {
  time: number;
  open: number;
  close: number;
  volume: number;
  volumeQuote?: number;
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export function normalizeBook(raw: { bids?: Level[]; asks?: Level[]; mid?: number | null }): Book {
  const bids = [...(raw.bids ?? [])].filter(([p, q]) => p > 0 && q > 0).sort((a, b) => b[0] - a[0]);
  const asks = [...(raw.asks ?? [])].filter(([p, q]) => p > 0 && q > 0).sort((a, b) => a[0] - b[0]);
  const mid =
    raw.mid && raw.mid > 0 ? raw.mid : bids.length && asks.length ? (bids[0][0] + asks[0][0]) / 2 : null;
  return { bids, asks, mid };
}

export interface ShieldResult {
  usdToLiq: number | null;
  bookExhausted: boolean;
  bookCoversPct: number | null;
  /** True when the visible book ends before the liquidation price: usdToLiq (and the ratio) are lower bounds. */
  shieldIsLowerBound: boolean;
}

/**
 * Long: sum bid notional from the top of book down to the liquidation price.
 * Short: sum ask notional from the top of book up to the liquidation price.
 * If the visible book ends before the liquidation price, bookExhausted=true and
 * usdToLiq is the whole visible side (a lower bound).
 */
/**
 * How far from mid the "real" book reaches: the distance at which 99% of the
 * side's visible dollar notional has accumulated. Ignores the long tail of
 * stray far-away orders (e.g. a lone bid at $1) that would make the book look
 * infinitely deep.
 *
 * Weighted by notional, not size: on live SOL (Dec 2026) the bid ladder runs
 * evenly to -2.5% and then gaps to stray orders worth <0.5% of the side. A
 * 90%-of-size cut put the edge at -2.2%, inside the ladder; 99% of notional
 * lands on the ladder's real last level.
 */
export function denseReachPct(levels: Level[], mid: number, share = 0.99): number | null {
  const total = levels.reduce((s, [p, q]) => s + p * q, 0);
  if (!total) return null;
  let acc = 0;
  for (const [p, q] of levels) {
    acc += p * q;
    if (acc >= total * share) return round((Math.abs(p - mid) / mid) * 100, 2);
  }
  return round((Math.abs(levels[levels.length - 1][0] - mid) / mid) * 100, 2);
}

export function shield(book: Book, side: "long" | "short", liq: number | null): ShieldResult {
  const levels = side === "long" ? book.bids : book.asks;
  const mid = book.mid;
  if (!mid || levels.length === 0) return { usdToLiq: null, bookExhausted: false, bookCoversPct: null, shieldIsLowerBound: false };
  const bookCoversPct = denseReachPct(levels, mid);
  if (liq === null) return { usdToLiq: null, bookExhausted: false, bookCoversPct, shieldIsLowerBound: false };

  // already through the liquidation price (shouldn't happen for a live position)
  if ((side === "long" && liq >= mid) || (side === "short" && liq <= mid)) {
    return { usdToLiq: 0, bookExhausted: false, bookCoversPct, shieldIsLowerBound: false };
  }
  let usd = 0;
  for (const [p, q] of levels) {
    const beyond = side === "long" ? p < liq : p > liq;
    if (beyond) break;
    usd += p * q;
  }
  // liquidation price lies past the dense part of the book
  const liqDistPct = (Math.abs(mid - liq) / mid) * 100;
  const bookExhausted = bookCoversPct !== null && liqDistPct > bookCoversPct;
  return { usdToLiq: Math.round(usd), bookExhausted, bookCoversPct, shieldIsLowerBound: bookExhausted };
}

const WALL_BUCKETS = 32;
const sig = (n: number) => Number(n.toPrecision(6));

/**
 * The Shield wall: the same book walk as shield(), bucketed. Splits the price range from mid to the
 * liquidation price (or to where the dense visible book ends, if that comes first or there is no
 * liquidation price) into equal buckets and sums the resting dollar notional in each. Stray orders
 * past the dense book's end are left out. burstReachPrice is where cumulative liquidity from mid
 * first covers `burstUsd`; if the whole range holds less than the burst, it is the far end of the range.
 */
export function shieldWall(
  book: Book,
  side: "long" | "short",
  liq: number | null,
  burstUsd: number | null,
  buckets = WALL_BUCKETS,
  /** Optional: stop the range this far from mid (percent), for a finer view near the price. */
  maxSpanPct?: number,
): ShieldWall | null {
  const levels = side === "long" ? book.bids : book.asks;
  const mid = book.mid;
  if (!mid || levels.length === 0) return null;
  const dir = side === "long" ? -1 : 1; // which way the price moves toward liquidation
  const reachPct = denseReachPct(levels, mid);
  const edge = reachPct !== null ? mid * (1 + (dir * reachPct) / 100) : null;
  if (liq !== null && (liq - mid) * dir <= 0) return null; // already through liquidation
  const bookEndsFirst = liq !== null && edge !== null && Math.abs(edge - mid) < Math.abs(liq - mid);
  let end = bookEndsFirst ? edge : (liq ?? edge);
  if (end === null || end === mid) return null;
  const capped = maxSpanPct !== undefined && Math.abs(end - mid) / mid > maxSpanPct / 100;
  if (capped) end = mid * (1 + (dir * maxSpanPct!) / 100);

  const span = Math.abs(end - mid);
  const usd = new Array<number>(buckets).fill(0);
  let cum = 0;
  let burstReachPrice: number | null = null;
  for (const [p, q] of levels) {
    const dist = (p - mid) * dir; // levels are sorted outward from mid
    if (dist > span) break;
    const i = Math.min(buckets - 1, Math.max(0, Math.floor((Math.max(0, dist) / span) * buckets)));
    usd[i] += p * q;
    cum += p * q;
    if (burstReachPrice === null && burstUsd && cum >= burstUsd) burstReachPrice = sig(p);
  }
  if (burstReachPrice === null && burstUsd && !capped) burstReachPrice = sig(end);

  const prices = Array.from({ length: buckets + 1 }, (_, i) => sig(mid + (dir * span * i) / buckets));
  const bookEndPrice = bookEndsFirst && !capped ? sig(end) : null;
  return { prices, usd: usd.map((u) => Math.round(u)), burstReachPrice, bookEndPrice };
}

/**
 * Cost of closing `size` base units now with a market order:
 * long -> sell into bids, short -> buy from asks. Slippage measured vs mid.
 */
export function exitCost(
  book: Book,
  side: "long" | "short",
  size: number,
): { slippagePct: number | null; slippageUsd: number | null; filledAll: boolean } {
  const levels = side === "long" ? book.bids : book.asks;
  if (!book.mid || size <= 0 || levels.length === 0) return { slippagePct: null, slippageUsd: null, filledAll: false };
  let remaining = size;
  let quote = 0;
  for (const [p, q] of levels) {
    const take = Math.min(q, remaining);
    quote += take * p;
    remaining -= take;
    if (remaining <= 1e-12) break;
  }
  const filled = size - remaining;
  if (filled <= 0) return { slippagePct: null, slippageUsd: null, filledAll: false };
  const avg = quote / filled;
  const slipPerUnit = side === "long" ? book.mid - avg : avg - book.mid;
  return {
    slippagePct: round((slipPerUnit / book.mid) * 100, 3),
    slippageUsd: round(slipPerUnit * filled, 2),
    filledAll: remaining <= 1e-12,
  };
}

/**
 * Biggest one-minute burst against the position over the candles given:
 * longs fear red candles (selling), shorts fear green candles (buying).
 * Uses quote volume when present, else base volume x close.
 */
export function biggestBurst(candles: Candle[], side: "long" | "short"): number | null {
  let best = 0;
  for (const c of candles) {
    const against = side === "long" ? c.close < c.open : c.close > c.open;
    if (!against) continue;
    const usd = c.volumeQuote ?? c.volume * c.close;
    if (Number.isFinite(usd) && usd > best) best = usd;
  }
  return best > 0 ? Math.round(best) : null;
}

/**
 * Funding in signed dollars per day from the trader's point of view
 * (negative = pays). Positive rate = longs pay shorts.
 *
 * UNITS — verified against live data on 2026-12-05:
 * `current_funding_rate` from /v1/markets/stats/latest is PERCENT PER HOUR.
 *  - eight_hour_funding_rate == current x 8 and annualized_funding_rate ==
 *    current x 8760 for every market, so all three share one unit.
 *  - SOL current = 0.0012257 -> annualized 10.74, i.e. the usual 0.01%/8h
 *    baseline (10.95% APR). As a fraction it would be 1,074% APR.
 *  - /v1/funding/overview/SOL settles hourly: fundingAmountPerUnit 0.0007 USD
 *    at mark 56.57 = 1.24e-5/h = 0.00124%/h (its `fundingRate` field, 0.124,
 *    is the same rate in basis points).
 *  - Trader state: a 81.25 SOL long ($4,642) had unsettledFundingOwed
 *    -$0.0569 = 4,642 x 0.0012257 / 100, exactly one hour, and negative for
 *    the long, confirming both the unit and the sign.
 * Hence: rate / 100 x notional x 24 per day.
 */
export function fundingPerDay(hourlyRatePct: number | null, side: "long" | "short", notionalUsd: number): number | null {
  if (hourlyRatePct === null || !Number.isFinite(hourlyRatePct)) return null;
  const perDay = (hourlyRatePct / 100) * Math.abs(notionalUsd) * 24;
  return round(side === "long" ? -perDay : perDay, 2);
}

export function trafficLight(p: {
  distanceToLiqPct: number | null;
  riskTier: string | null;
  bookExhausted: boolean;
  ratio: number | null;
}): Light {
  const tier = (p.riskTier ?? "").toLowerCase();
  const tierBad = tier !== "" && tier !== "safe";
  if (tierBad || (p.distanceToLiqPct !== null && p.distanceToLiqPct < 3)) return "red";
  // A liquidation price beyond the visible book is only a concern when it is close.
  if (
    (p.distanceToLiqPct !== null && p.distanceToLiqPct < 10) ||
    (p.ratio !== null && p.ratio < 3 && !p.bookExhausted)
  )
    return "amber";
  return "green";
}

/** "≥ " when the shield is a lower bound, for "≥ $846K" and "≥ 7.2×". */
export const lowerBoundMark = (s: Pick<AspisPosition["shield"], "shieldIsLowerBound">) => (s.shieldIsLowerBound ? "≥ " : "");

const pctShort = (n: number) => `${n >= 10 ? Math.round(n) : n.toFixed(1)}%`;

/** "Visible book ends 2.0% away; liquidation is 47% away." when the shield is a lower bound, else null. */
export function bookEndsNote(p: Pick<AspisPosition, "distanceToLiqPct" | "shield">): string | null {
  if (!p.shield.shieldIsLowerBound || p.shield.bookCoversPct == null || p.distanceToLiqPct == null) return null;
  return `Visible book ends ${pctShort(p.shield.bookCoversPct)} away; liquidation is ${pctShort(p.distanceToLiqPct)} away.`;
}

const money = (n: number) =>
  Math.abs(n) >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${n.toFixed(0)}`;

export function explain(p: Pick<AspisPosition, "symbol" | "side" | "liqPrice" | "distanceToLiqPct" | "shield">): string {
  const move = p.side === "long" ? "fall" : "rise";
  const flow = p.side === "long" ? "selling" : "buying";
  const burst = p.side === "long" ? "sell" : "buy";
  if (p.liqPrice === null || p.distanceToLiqPct === null) {
    return "No price can liquidate this position right now — the account holds enough collateral.";
  }
  const pct = p.distanceToLiqPct;
  const d = pct >= 1000 ? "more than 10×" : pct >= 100 ? `${Math.round(pct)}%` : `${pct.toFixed(1)}%`;
  const head = `${p.symbol} would have to ${move} ${d} to reach your liquidation price`;
  const times =
    p.shield.ratio === null
      ? ""
      : p.shield.shieldIsLowerBound && p.shield.ratio >= 1
        ? ` — at least ${p.shield.ratio >= 10 ? Math.round(p.shield.ratio) : p.shield.ratio.toFixed(1)}× today's biggest one-minute ${burst} burst`
        : p.shield.ratio >= 1.5
        ? ` — roughly ${Math.round(p.shield.ratio)}× today's biggest one-minute ${burst} burst`
        : p.shield.ratio >= 1
          ? ` — about the size of today's biggest one-minute ${burst} burst`
          : ` — less than today's biggest one-minute ${burst} burst`;
  if (p.shield.bookExhausted && p.shield.usdToLiq !== null) {
    const reach = p.shield.bookCoversPct !== null ? ` about ${p.shield.bookCoversPct.toFixed(1)}% away` : "";
    return pct >= 10
      ? `${head}, further than Phoenix's visible order book reaches (it thins out${reach}).`
      : `${head}. Phoenix's visible order book thins out${reach}; at least ${money(p.shield.usdToLiq)} of ${flow} stands in the way${times}.`;
  }
  if (p.shield.usdToLiq !== null) {
    return `${head}; about ${money(p.shield.usdToLiq)} of ${flow} on Phoenix would get it there${times}.`;
  }
  return `${head}.`;
}

export function solflareUrl(): string {
  const target = "https://phoenix.trade";
  return `https://solflare.com/ul/v1/browse/${encodeURIComponent(target)}?ref=${encodeURIComponent(target)}`;
}
