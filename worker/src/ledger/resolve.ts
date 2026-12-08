/**
 * Outcome computation. Pure functions over candles / recorded prices / watcher rows,
 * so the same inputs always give the same outcome.
 */
import type { Candle, LiquidationRecord } from "./phoenix.js";
import type { LiqFill, PosRow } from "./sources.js";
import { rowKey } from "./sources.js";
import type { HorizonOutcome, LedgerEvent, PriceSource, Side, StatusOutcome } from "./types.js";

export const MIN = 60_000;
export const H15 = 15 * MIN;
export const H1 = 60 * MIN;
/** Wait this long after a horizon so its 1-minute candle is final. */
export const SETTLE_MS = 2 * MIN;
/** The watcher snapshots every ~2 min; look this far around the 1 h mark for the position. */
export const PRESENCE_SLACK_MS = 5 * MIN;

const floorMin = (t: number) => Math.floor(t / MIN) * MIN;
const round = (n: number, d = 4) => Number(n.toFixed(d));

/** A price series: either candles or recorded mark ticks, reduced to what we need. */
export interface PriceSeries {
  source: PriceSource;
  /** Price at time t, or null if the series has no data close enough. */
  at(t: number): number | null;
  /** Worst price for `side` in (from, to]. */
  worst(side: Side, from: number, to: number): number | null;
}

export function candleSeries(candles: Candle[]): PriceSeries {
  const byTime = new Map(candles.map((c) => [c.time, c]));
  const close = (c: Candle) => c.markClose ?? c.close;
  return {
    source: "candles",
    at(t) {
      // close of the candle ending at or just before t; tolerate up to 2 missing minutes
      for (let k = 1; k <= 3; k++) {
        const c = byTime.get(floorMin(t) - k * MIN);
        if (c && Number.isFinite(close(c))) return close(c);
      }
      return null;
    },
    worst(side, from, to) {
      let w: number | null = null;
      for (const c of candles) {
        // candles overlapping (from, to], up to the one whose close is the horizon price
        if (c.time <= from - MIN || c.time > floorMin(to) - MIN) continue;
        const v = side === "long" ? (c.markLow ?? c.low) : (c.markHigh ?? c.high);
        if (!Number.isFinite(v)) continue;
        if (w === null || (side === "long" ? v < w : v > w)) w = v;
      }
      return w;
    },
  };
}

export function recordedSeries(ticks: Array<{ t: number; px: number }>): PriceSeries {
  return {
    source: "recorded",
    at(t) {
      let best: number | null = null;
      for (const p of ticks) {
        if (p.t > t) break;
        if (p.t >= t - 3 * MIN) best = p.px;
      }
      return best;
    },
    worst(side, from, to) {
      let w: number | null = null;
      for (const p of ticks) {
        if (p.t <= from || p.t > to) continue;
        if (w === null || (side === "long" ? p.px < w : p.px > w)) w = p.px;
      }
      return w;
    },
  };
}

/** Positive = moved against the position. */
export const adversePct = (side: Side, ref: number, px: number) =>
  ((side === "long" ? ref - px : px - ref) / ref) * 100;

export const distanceToLiqPct = (side: Side, px: number, liq: number) =>
  ((side === "long" ? px - liq : liq - px) / px) * 100;

/** Price the event's adverse move is measured from: the mark recorded with the alert, else the series at that time. */
export function referencePrice(ev: LedgerEvent, series: PriceSeries[]): number | null {
  if (ev.markPrice !== null && ev.markPrice > 0) return ev.markPrice;
  for (const s of series) {
    const p = s.at(Date.parse(ev.ts));
    if (p !== null) return p;
  }
  return null;
}

export function horizonOutcome(
  ev: LedgerEvent,
  horizonMs: number,
  series: PriceSeries[],
  now: number,
): HorizonOutcome | null {
  const ts = Date.parse(ev.ts);
  const T = ts + horizonMs;
  const ref = referencePrice(ev, series);
  if (ref === null) return null;
  for (const s of series) {
    const price = s.at(T);
    if (price === null) continue;
    let worst = s.worst(ev.side, ts, T);
    // the horizon price is part of the window too
    if (worst === null || (ev.side === "long" ? price < worst : price > worst)) worst = price;
    return {
      price,
      adverseMovePct: round(adversePct(ev.side, ref, price)),
      worstPrice: worst,
      worstAdverseMovePct: round(adversePct(ev.side, ref, worst)),
      minDistanceToLiqPct: ev.liqPrice !== null ? round(distanceToLiqPct(ev.side, worst, ev.liqPrice), 3) : null,
      priceSource: s.source,
      resolvedAt: new Date(now).toISOString(),
    };
  }
  return null;
}

// ---------- liquidated / closed / still open ----------

export interface StatusInputs {
  /** Watcher rows (all wallets), oldest first. */
  rows: PosRow[];
  fills: LiqFill[];
  /** Phoenix liquidation history for the wallet; null if it could not be fetched. */
  history: LiquidationRecord[] | null;
  /** Live check for wallets the watcher doesn't follow (only right after the 1 h mark). */
  liveOpen: boolean | null;
  now: number;
}

/** Watcher rows of this position around the event window; empty if the watcher didn't see it at alert time. */
export function trackedRows(ev: LedgerEvent, rows: PosRow[]): PosRow[] {
  const ts = Date.parse(ev.ts);
  const key = rowKey({ wallet: ev.wallet, sub: ev.subaccount, symbol: ev.symbol, side: ev.side });
  const mine = rows.filter((r) => rowKey(r) === key && r.rt >= ts - PRESENCE_SLACK_MS && r.rt <= ts + H1 + PRESENCE_SLACK_MS);
  return mine.some((r) => Math.abs(r.rt - ts) <= PRESENCE_SLACK_MS) ? mine : [];
}

type Liquidation = NonNullable<StatusOutcome["liquidation"]>;

/**
 * A liquidation of this position confirmed by a source that names the trader:
 *  a) Phoenix's liquidation history for the wallet lists this market/subaccount/side in [from, to], or
 *  b) a recorded liquidation fill on this market in [from, to] names this wallet.
 */
export function confirmedLiquidation(
  ev: LedgerEvent,
  history: LiquidationRecord[],
  fills: LiqFill[],
  from: number,
  to: number,
): Liquidation | null {
  const hit = history
    .filter(
      (h) =>
        h.symbol === ev.symbol &&
        Number(h.subaccountIndex) === ev.subaccount &&
        String(h.side).toLowerCase() === ev.side &&
        h.timestamp * 1000 >= from &&
        h.timestamp * 1000 <= to,
    )
    .sort((a, b) => a.timestamp - b.timestamp)[0];
  if (hit) {
    return {
      at: new Date(hit.timestamp * 1000).toISOString(),
      price: Number(hit.price) || null,
      size: Number(hit.size) || null,
      positionClosed: typeof hit.positionClosed === "boolean" ? hit.positionClosed : null,
      signature: hit.signature ?? null,
      evidence: "liquidation-history",
    };
  }
  const named = fills.find((f) => f.trader === ev.wallet && f.symbol === ev.symbol && f.ts >= from && f.ts <= to);
  if (named) {
    return {
      at: new Date(named.ts).toISOString(),
      price: named.price,
      size: named.qty,
      positionClosed: null,
      signature: named.signature,
      evidence: "fill-trader",
    };
  }
  return null;
}

const liquidatedOutcome = (liquidation: Liquidation, resolvedAt: string): StatusOutcome => ({
  status: "liquidated",
  liquidatedWithin1h: true,
  closedWithin1h: false,
  liquidation,
  evidence:
    liquidation.evidence === "liquidation-history"
      ? "Phoenix liquidation history lists a liquidation of this position within 1 h."
      : "A liquidation fill on this market names this wallet.",
  resolvedAt,
});

/** Start of the window in which a liquidation counts for this event. */
const windowStart = (ev: LedgerEvent) => Date.parse(ev.ts) - (ev.trigger === "liquidated" ? 15 * MIN : MIN);

export function statusOutcome(ev: LedgerEvent, inp: StatusInputs): StatusOutcome | null {
  const ts = Date.parse(ev.ts);
  const end = ts + H1;
  const resolvedAt = new Date(inp.now).toISOString();
  if (inp.history === null) return null; // retry next cycle

  // the watcher's snapshots, if it follows this wallet: still there, gone (and when), or unknown
  const mine = trackedRows(ev, inp.rows);
  const stillThere = mine.some((r) => r.rt >= end - PRESENCE_SLACK_MS);
  let gone: { lastSeen: number; next: number } | null = null;
  let watcherStopped = false;
  if (mine.length && !stillThere) {
    const lastSeen = Math.max(...mine.filter((r) => r.rt <= end).map((r) => r.rt));
    // the watcher must have kept running: two more snapshot cycles after the last sighting
    const later = inp.rows.filter((r) => r.rt > lastSeen + 4 * MIN && r.rt <= end + PRESENCE_SLACK_MS);
    if (!later.length) watcherStopped = true;
    else gone = { lastSeen, next: inp.rows.find((r) => r.rt > lastSeen + 60_000)?.rt ?? lastSeen + 2 * MIN };
  }

  // 1) confirmed liquidation, between the alert and the time the position disappeared (+5 min slack)
  const confirmed = confirmedLiquidation(
    ev,
    inp.history,
    inp.fills,
    windowStart(ev),
    gone ? gone.next + PRESENCE_SLACK_MS : end,
  );
  if (confirmed) return liquidatedOutcome(confirmed, resolvedAt);

  // 2) tracked by the watcher
  if (mine.length) {
    if (stillThere) {
      return {
        status: "open",
        liquidatedWithin1h: false,
        closedWithin1h: false,
        liquidation: null,
        evidence: "Still in the watcher's snapshots 1 h after the alert.",
        resolvedAt,
      };
    }
    if (watcherStopped || !gone) {
      return {
        status: "unknown",
        liquidatedWithin1h: false,
        closedWithin1h: false,
        liquidation: null,
        evidence: "The watcher stopped recording before the 1 h mark.",
        resolvedAt,
      };
    }
    // a liquidation printed on this market as it vanished, but nothing ties it to this trader
    const { lastSeen, next } = gone;
    const fill = inp.fills.find((f) => f.symbol === ev.symbol && f.ts >= lastSeen - MIN && f.ts <= next + MIN);
    return {
      status: "closed",
      liquidatedWithin1h: false,
      closedWithin1h: true,
      liquidation: null,
      liqPrintedNearby: fill ? { at: new Date(fill.ts).toISOString(), price: fill.price } : null,
      evidence: fill
        ? `Vanished from the snapshots between ${iso(lastSeen)} and ${iso(next)}. A ${ev.symbol} liquidation printed at ${iso(fill.ts)}, but Phoenix doesn't list it for this wallet.`
        : `Vanished from the snapshots after ${iso(lastSeen)} with no liquidation on record.`,
      resolvedAt,
    };
  }

  // 3) wallets the watcher doesn't follow: a live check right after the 1 h mark, else unknown
  if (inp.liveOpen !== null) {
    return {
      status: inp.liveOpen ? "open" : "closed",
      liquidatedWithin1h: false,
      closedWithin1h: !inp.liveOpen,
      liquidation: null,
      evidence: `Phoenix trader state checked at ${iso(inp.now)} (${Math.round((inp.now - end) / MIN)} min after the 1 h mark).`,
      resolvedAt,
    };
  }
  return {
    status: "unknown",
    liquidatedWithin1h: false,
    closedWithin1h: false,
    liquidation: null,
    evidence: "No liquidation on record; the wallet was not tracked, so open/closed is unknown.",
    resolvedAt,
  };
}

/** Outcomes labeled "liquidated" under the old rule (vanished + a fill on the market), which need a recheck. */
export const needsRelabel = (ev: LedgerEvent) => ev.outcome.status?.liquidation?.evidence === "vanished+market-fill";

/**
 * Re-applies the confirmed-liquidation rule to an outcome resolved under the old rule. The old fill
 * printed at most ~3 min after the position was last seen missing, so the window ends 3 min + slack after it.
 */
export function relabelStatus(
  ev: LedgerEvent,
  history: LiquidationRecord[],
  fills: LiqFill[],
  now: number,
): StatusOutcome | null {
  const old = ev.outcome.status;
  const l = old?.liquidation;
  if (!old || !l || l.evidence !== "vanished+market-fill") return null;
  const fillAt = Date.parse(l.at);
  const relabeled = { at: new Date(now).toISOString(), from: old.status };
  const confirmed = confirmedLiquidation(ev, history, fills, windowStart(ev), fillAt + 3 * MIN + PRESENCE_SLACK_MS);
  if (confirmed) return { ...liquidatedOutcome(confirmed, old.resolvedAt), relabeled };
  return {
    status: "closed",
    liquidatedWithin1h: false,
    closedWithin1h: true,
    liquidation: null,
    liqPrintedNearby: { at: l.at, price: l.price },
    evidence: `Vanished from the watcher's snapshots. A ${ev.symbol} liquidation printed at ${iso(fillAt)}, but Phoenix doesn't list it for this wallet.`,
    resolvedAt: old.resolvedAt,
    relabeled,
  };
}

const iso = (t: number) => new Date(t).toISOString().slice(11, 16) + " UTC";
