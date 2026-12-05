/**
 * Aspis engine — pure functions, no I/O.
 *
 * Book-walk on Phoenix's live order book:
 *  - shield: dollars of market selling (long) / buying (short) needed to push
 *    the price from mid to the position's liquidation price
 *  - exit:   slippage cost of closing the position right now
 * plus funding in dollars per day, a traffic light and a one-line explanation.
 */
import type { AspisPosition, Light } from "@/types/aspis";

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
}

/**
 * Long: sum bid notional from the top of book down to the liquidation price.
 * Short: sum ask notional from the top of book up to the liquidation price.
 * If the visible book ends before the liquidation price, bookExhausted=true and
 * usdToLiq is the whole visible side (a lower bound).
 */
/**
 * How far from mid the "real" book reaches: the distance at which 90% of the
 * side's visible size has accumulated. Ignores the long tail of stray far-away
 * orders (e.g. a lone bid at $1) that would make the book look infinitely deep.
 */
export function denseReachPct(levels: Level[], mid: number, share = 0.9): number | null {
  const total = levels.reduce((s, [, q]) => s + q, 0);
  if (!total) return null;
  let acc = 0;
  for (const [p, q] of levels) {
    acc += q;
    if (acc >= total * share) return round((Math.abs(p - mid) / mid) * 100, 2);
  }
  return round((Math.abs(levels[levels.length - 1][0] - mid) / mid) * 100, 2);
}

export function shield(book: Book, side: "long" | "short", liq: number | null): ShieldResult {
  const levels = side === "long" ? book.bids : book.asks;
  const mid = book.mid;
  if (!mid || levels.length === 0) return { usdToLiq: null, bookExhausted: false, bookCoversPct: null };
  const bookCoversPct = denseReachPct(levels, mid);
  if (liq === null) return { usdToLiq: null, bookExhausted: false, bookCoversPct };

  // already through the liquidation price (shouldn't happen for a live position)
  if ((side === "long" && liq >= mid) || (side === "short" && liq <= mid)) {
    return { usdToLiq: 0, bookExhausted: false, bookCoversPct };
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
  return { usdToLiq: Math.round(usd), bookExhausted, bookCoversPct };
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
 * Phoenix funding: positive rate = longs pay shorts. The API's
 * `current_funding_rate` is per hour and appears to be expressed in percent
 * (annualized_funding_rate == hourly x 8760). Returns signed dollars per day
 * from the trader's point of view (negative = pays).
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

const money = (n: number) =>
  Math.abs(n) >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${n.toFixed(0)}`;

export function explain(p: Pick<AspisPosition, "symbol" | "side" | "liqPrice" | "distanceToLiqPct" | "shield">): string {
  const dir = p.side === "long" ? "above" : "below";
  const flow = p.side === "long" ? "selling" : "buying";
  if (p.liqPrice === null || p.distanceToLiqPct === null) {
    return "No price can liquidate this position right now — the account holds enough collateral.";
  }
  const d = p.distanceToLiqPct >= 100 ? "more than 100%" : `${p.distanceToLiqPct.toFixed(1)}%`;
  if (p.shield.bookExhausted) {
    const reach = p.shield.bookCoversPct !== null ? ` (it thins out about ${p.shield.bookCoversPct.toFixed(1)}% from the price)` : "";
    return p.distanceToLiqPct >= 10
      ? `${p.symbol} is ${d} ${dir} your liquidation price — further than Phoenix's visible order book reaches${reach}.`
      : `${p.symbol} is ${d} ${dir} your liquidation price, and the visible order book thins out before reaching it${reach} — a large order could gap the price there.`;
  }
  if (p.shield.usdToLiq !== null && p.shield.ratio !== null) {
    const times =
      p.shield.ratio >= 1.5
        ? `roughly ${Math.round(p.shield.ratio)}× today's biggest one-minute ${flow} burst`
        : p.shield.ratio >= 1
          ? `about the size of today's biggest one-minute ${flow} burst`
          : `less than today's biggest one-minute ${flow} burst`;
    return `${p.symbol} is ${d} ${dir} your liquidation price; about ${money(p.shield.usdToLiq)} of ${flow} on Phoenix would get it there — ${times}.`;
  }
  if (p.shield.usdToLiq !== null) {
    return `${p.symbol} is ${d} ${dir} your liquidation price; about ${money(p.shield.usdToLiq)} of ${flow} on Phoenix would get it there.`;
  }
  return `${p.symbol} is ${d} ${dir} your liquidation price.`;
}

export function solflareUrl(): string {
  const target = "https://phoenix.trade";
  return `https://solflare.com/ul/v1/browse/${encodeURIComponent(target)}?ref=${encodeURIComponent(target)}`;
}
