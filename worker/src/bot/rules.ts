/**
 * Alert triggers: pure functions, no I/O (unit-tested in selftest.ts).
 *
 *  1. light_worse   traffic light worsens (recovery is not alerted)
 *  2. distance      distance to liquidation crosses below 10/5/3/2/1 %; a level
 *                   fires once and re-arms after recovering >= 1 pp above it
 *  3. rule          distance crosses below the chat's Calm Me rule (same hysteresis)
 *  4. funding_flip  funding $/day goes from >= 0 to < 0
 *  5. liquidated    position vanished and Phoenix's liquidation history shows it
 * Critical (bypasses the daily budget): distance < 2 % or liquidated.
 */
import type { AspisPosition, AspisPositionsResponse, LiquidationEntry, Light } from "./api.js";
import type { PosState, Rule, Subscription } from "./store.js";

export const LEVELS = [10, 5, 3, 2, 1] as const;
export const REARM_PP = 1;
export const CRITICAL_PCT = 2;

export type Trigger = "liquidated" | "distance" | "light_worse" | "rule" | "funding_flip";

const LIGHT_RANK: Record<Light, number> = { green: 0, amber: 1, red: 2 };

export interface AlertEvent {
  wallet: string;
  key: string;
  /** Most important trigger first. */
  triggers: Trigger[];
  critical: boolean;
  /** Current data (null when the position is gone). */
  position: AspisPosition | null;
  prev: PosState;
  /** Lowest distance level crossed in this poll. */
  level?: number;
  fromLight?: Light;
  toLight?: Light;
  prevFunding?: number | null;
  /** Rule to quote (crossed now, or distance still below it during a distance alert). */
  rule?: Rule;
  liquidation?: LiquidationEntry;
}

export const posKey = (wallet: string, p: { symbol: string; subaccount: number }) =>
  `${wallet}:${p.symbol}:${p.subaccount}`;

export const isBelow = (distance: number | null, pct: number) => distance !== null && distance < pct;

/** Levels already below on first sight: recorded as fired so they don't alert. */
export const initialFired = (distance: number | null) => LEVELS.filter((l) => isBelow(distance, l));

export function snapshot(wallet: string, p: AspisPosition, now: number, prev?: PosState): PosState {
  return {
    key: posKey(wallet, p),
    symbol: p.symbol,
    side: p.side,
    subaccount: p.subaccount,
    light: p.light,
    distance: p.distanceToLiqPct,
    fundingUsdPerDay: p.funding.usdPerDay,
    notionalUsd: p.notionalUsd,
    sizeBase: p.sizeBase,
    markPrice: p.markPrice,
    liqPrice: p.liqPrice,
    shieldUsd: p.shield.usdToLiq,
    burstUsd: p.shield.biggestBurstUsd,
    solflareUrl: p.actions.solflareUrl,
    lastSeenAt: now,
    fired: prev?.fired ?? [],
    ruleFired: prev?.ruleFired ?? false,
  };
}

/** First sight of a position: remember it, arm nothing that is already crossed. */
export function baselineState(wallet: string, p: AspisPosition, rule: Rule | null, now: number): PosState {
  const s = snapshot(wallet, p, now);
  s.fired = initialFired(p.distanceToLiqPct);
  s.ruleFired = rule !== null && isBelow(p.distanceToLiqPct, rule.pct);
  return s;
}

export function evaluatePosition(
  wallet: string,
  prev: PosState,
  cur: AspisPosition,
  rule: Rule | null,
  now: number,
): { next: PosState; event: AlertEvent | null } {
  const d = cur.distanceToLiqPct;
  const next = snapshot(wallet, cur, now, prev);

  // distance levels: re-arm after recovering >= 1 pp above the level, then fire new crossings
  const stillFired = prev.fired.filter((l) => d !== null && d < l + REARM_PP);
  const crossed = LEVELS.filter((l) => isBelow(d, l) && !stillFired.includes(l));
  next.fired = [...new Set([...stillFired, ...crossed])].sort((a, b) => b - a);

  // Calm Me rule, same hysteresis
  let ruleCrossed = false;
  if (!rule) next.ruleFired = false;
  else {
    const armed = !prev.ruleFired || d === null || d >= rule.pct + REARM_PP;
    next.ruleFired = armed ? false : true;
    if (armed && isBelow(d, rule.pct)) {
      ruleCrossed = true;
      next.ruleFired = true;
    }
  }

  const lightWorse = LIGHT_RANK[cur.light] > LIGHT_RANK[prev.light];
  const f0 = prev.fundingUsdPerDay;
  const f1 = cur.funding.usdPerDay;
  const fundingFlip = f0 !== null && f1 !== null && f0 >= 0 && f1 < 0;

  const triggers: Trigger[] = [];
  if (crossed.length) triggers.push("distance");
  if (lightWorse) triggers.push("light_worse");
  if (ruleCrossed) triggers.push("rule");
  if (fundingFlip) triggers.push("funding_flip");
  if (!triggers.length) return { next, event: null };

  const quoteRule = rule !== null && (ruleCrossed || (crossed.length > 0 && isBelow(d, rule.pct)));
  return {
    next,
    event: {
      wallet,
      key: next.key,
      triggers,
      critical: isBelow(d, CRITICAL_PCT),
      position: cur,
      prev,
      level: crossed.length ? Math.min(...crossed) : undefined,
      fromLight: lightWorse ? prev.light : undefined,
      toLight: lightWorse ? cur.light : undefined,
      prevFunding: fundingFlip ? f0 : undefined,
      rule: quoteRule && rule ? rule : undefined,
    },
  };
}

export interface SnapshotResult {
  positions: Record<string, PosState>;
  events: AlertEvent[];
  /** Positions that vanished since the last poll (liquidated or closed: caller decides). */
  gone: PosState[];
}

/**
 * Compare a fresh API response with what a subscription last saw.
 * First poll of a newly watched wallet records a baseline and alerts nothing.
 */
export function evaluateSnapshot(
  sub: Subscription,
  resp: AspisPositionsResponse,
  rule: Rule | null,
  now: number,
): SnapshotResult {
  const positions: Record<string, PosState> = {};
  const events: AlertEvent[] = [];
  const seen = new Set<string>();

  for (const p of resp.positions) {
    const key = posKey(sub.wallet, p);
    seen.add(key);
    const prev = sub.positions[key];
    if (!sub.baselined || !prev) {
      // new wallet, or a position opened since the last poll: record silently
      positions[key] = baselineState(sub.wallet, p, rule, now);
      continue;
    }
    const { next, event } = evaluatePosition(sub.wallet, prev, p, rule, now);
    positions[key] = next;
    if (event) events.push(event);
  }

  const gone = sub.baselined ? Object.values(sub.positions).filter((s) => !seen.has(s.key)) : [];
  return { positions, events, gone };
}

/** Grace window: the liquidation may predate our last sighting by a little (clock skew, API lag). */
const LIQ_SLACK_MS = 15 * 60 * 1000;

/** Find a Phoenix liquidation matching a vanished position, if any. */
export function matchLiquidation(gone: PosState, entries: LiquidationEntry[]): LiquidationEntry | null {
  const since = gone.lastSeenAt - LIQ_SLACK_MS;
  return (
    entries.find(
      (e) => e.symbol === gone.symbol && Number(e.subaccountIndex) === gone.subaccount && e.timestamp * 1000 >= since,
    ) ?? null
  );
}

export function liquidatedEvent(wallet: string, gone: PosState, entry: LiquidationEntry): AlertEvent {
  return {
    wallet,
    key: gone.key,
    triggers: ["liquidated"],
    critical: true,
    position: null,
    prev: gone,
    liquidation: entry,
  };
}

// ---------- daily budget ----------

export interface Budget {
  day: string;
  sent: number;
}

/** Decide delivery of one alert under the daily budget; mutates `budget`. */
export function admit(budget: Budget, critical: boolean, limit: number, today: string): "send" | "digest" {
  if (budget.day !== today) {
    budget.day = today;
    budget.sent = 0;
  }
  if (critical) return "send"; // critical alerts bypass the budget and don't use it up
  if (budget.sent < limit) {
    budget.sent++;
    return "send";
  }
  return "digest";
}
