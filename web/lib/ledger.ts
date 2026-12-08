/**
 * Public alert ledger: types, public shaping (whitelist) and header stats.
 * The worker writes data/ledger/ledger.json; /api/ledger serves the shaped version.
 */
import type { Light } from "@/types/aspis";

export type LedgerSource = "telegram" | "radar";
export type PositionStatus = "liquidated" | "closed" | "open" | "unknown";

export interface HorizonOutcome {
  price: number;
  adverseMovePct: number;
  worstPrice: number;
  worstAdverseMovePct: number;
  minDistanceToLiqPct: number | null;
  priceSource: "candles" | "recorded";
}

export interface StatusOutcome {
  status: PositionStatus;
  liquidatedWithin1h: boolean;
  closedWithin1h: boolean;
  liquidation: {
    at: string;
    price: number | null;
    size: number | null;
    positionClosed: boolean | null;
    /** Confirmed only: Phoenix's liquidation history for the wallet, or a fill that names the trader. */
    evidence: "liquidation-history" | "fill-trader";
  } | null;
  /** Closed, but a liquidation fill printed on that market as it vanished; nothing ties it to this wallet. */
  liqPrintedNearby: { at: string; price: number | null } | null;
  evidence: string;
}

export interface PublicLedgerEvent {
  id: string;
  source: LedgerSource;
  ts: string;
  /** first4…last4 */
  wallet: string;
  symbol: string;
  side: "long" | "short";
  trigger: string;
  level: number | null;
  critical: boolean;
  light: Light;
  markPrice: number | null;
  liqPrice: number | null;
  distanceToLiqPct: number | null;
  outcome: { m15: HorizonOutcome | null; h1: HorizonOutcome | null; status: StatusOutcome | null };
  proof: { network: "devnet"; signature: string; sha256: string } | null;
}

export interface Rate {
  /** Events counted (the n shown next to the percentage). */
  n: number;
  hits: number;
}

export interface LedgerStats {
  total: number;
  bySource: Record<LedgerSource, number>;
  byLight: Record<Light, number>;
  /** Red events whose +1 h price is known: how many were further toward liquidation at +1 h. */
  redMovedTowardLiq: Rate;
  /** Red events whose 1 h status is known (unknown excluded): how many were liquidated within 1 h (confirmed only). */
  redLiquidated: Rate;
  /** Confirmed liquidations among all events. */
  liquidationsConfirmed: number;
  /** Closed positions where an unattributed liquidation printed on the market nearby (not counted as liquidations). */
  liqPrintedNearby: number;
}

export interface PublicLedger {
  generatedAt: string;
  method: string[];
  events: PublicLedgerEvent[];
  stats: LedgerStats;
  /** Set by /api/ledger when the source is down and this is the last good copy. */
  stale?: boolean;
}

// ---------- shaping (whitelist: anything not copied here never leaves the server) ----------

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

export const shortenWallet = (w: string) => (w.length > 10 ? `${w.slice(0, 4)}…${w.slice(-4)}` : w);

function horizon(v: unknown): HorizonOutcome | null {
  const h = obj(v);
  if (!h) return null;
  const price = num(h.price);
  const adverse = num(h.adverseMovePct);
  const worst = num(h.worstPrice);
  const worstAdverse = num(h.worstAdverseMovePct);
  if (price === null || adverse === null || worst === null || worstAdverse === null) return null;
  return {
    price,
    adverseMovePct: adverse,
    worstPrice: worst,
    worstAdverseMovePct: worstAdverse,
    minDistanceToLiqPct: num(h.minDistanceToLiqPct),
    priceSource: h.priceSource === "recorded" ? "recorded" : "candles",
  };
}

const STATUSES: PositionStatus[] = ["liquidated", "closed", "open", "unknown"];

function nearby(v: unknown): StatusOutcome["liqPrintedNearby"] {
  const n = obj(v);
  return n && str(n.at) ? { at: str(n.at)!, price: num(n.price) } : null;
}

function status(v: unknown): StatusOutcome | null {
  const s = obj(v);
  if (!s || !STATUSES.includes(s.status as PositionStatus)) return null;
  const l = obj(s.liquidation);
  // an outcome from the old rule (vanished + any liquidation fill on the market) is not a confirmed liquidation
  if (l && l.evidence === "vanished+market-fill") {
    return {
      status: "closed",
      liquidatedWithin1h: false,
      closedWithin1h: true,
      liquidation: null,
      liqPrintedNearby: { at: str(l.at) ?? "", price: num(l.price) },
      evidence: str(s.evidence) ?? "",
    };
  }
  return {
    status: s.status as PositionStatus,
    liquidatedWithin1h: s.liquidatedWithin1h === true,
    closedWithin1h: s.closedWithin1h === true,
    // the transaction signature is left out on purpose: it would reveal the full wallet
    liquidation: l
      ? {
          at: str(l.at) ?? "",
          price: num(l.price),
          size: num(l.size),
          positionClosed: typeof l.positionClosed === "boolean" ? l.positionClosed : null,
          evidence: l.evidence === "fill-trader" ? "fill-trader" : "liquidation-history",
        }
      : null,
    liqPrintedNearby: nearby(s.liqPrintedNearby),
    // evidence strings never contain wallets (they name times and markets only)
    evidence: str(s.evidence) ?? "",
  };
}

const LIGHTS: Light[] = ["red", "amber", "green"];

export function shapeEvent(v: unknown): PublicLedgerEvent | null {
  const e = obj(v);
  if (!e) return null;
  const id = str(e.id);
  const ts = str(e.ts);
  const wallet = str(e.wallet);
  const symbol = str(e.symbol);
  if (!id || !ts || !wallet || !symbol || !Number.isFinite(Date.parse(ts))) return null;
  if (e.side !== "long" && e.side !== "short") return null;
  const o = obj(e.outcome) ?? {};
  const p = obj(e.proof);
  return {
    id,
    source: e.source === "telegram" ? "telegram" : "radar",
    ts,
    wallet: shortenWallet(wallet),
    symbol,
    side: e.side,
    trigger: str(e.trigger) ?? "distance",
    level: num(e.level),
    critical: e.critical === true,
    light: LIGHTS.includes(e.light as Light) ? (e.light as Light) : "amber",
    markPrice: num(e.markPrice),
    liqPrice: num(e.liqPrice),
    distanceToLiqPct: num(e.distanceToLiqPct),
    outcome: { m15: horizon(o.m15), h1: horizon(o.h1), status: status(o.status) },
    proof:
      p && str(p.signature) && str(p.sha256)
        ? { network: "devnet", signature: str(p.signature)!, sha256: str(p.sha256)! }
        : null,
  };
}

export function computeStats(events: PublicLedgerEvent[]): LedgerStats {
  const red = events.filter((e) => e.light === "red");
  const withH1 = red.filter((e) => e.outcome.h1);
  const withStatus = red.filter((e) => e.outcome.status && e.outcome.status.status !== "unknown");
  return {
    total: events.length,
    bySource: {
      telegram: events.filter((e) => e.source === "telegram").length,
      radar: events.filter((e) => e.source === "radar").length,
    },
    byLight: {
      red: red.length,
      amber: events.filter((e) => e.light === "amber").length,
      green: events.filter((e) => e.light === "green").length,
    },
    redMovedTowardLiq: { n: withH1.length, hits: withH1.filter((e) => e.outcome.h1!.adverseMovePct > 0).length },
    redLiquidated: { n: withStatus.length, hits: withStatus.filter((e) => e.outcome.status!.liquidatedWithin1h).length },
    liquidationsConfirmed: events.filter((e) => e.outcome.status?.status === "liquidated").length,
    liqPrintedNearby: events.filter((e) => e.outcome.status?.liqPrintedNearby).length,
  };
}

export function shapeLedger(raw: unknown): PublicLedger {
  const f = obj(raw) ?? {};
  const events = (Array.isArray(f.events) ? f.events : [])
    .map(shapeEvent)
    .filter((e): e is PublicLedgerEvent => e !== null)
    .sort((a, b) => b.ts.localeCompare(a.ts));
  return {
    generatedAt: str(f.generatedAt) ?? new Date(0).toISOString(),
    method: Array.isArray(f.method) ? f.method.filter((m): m is string => typeof m === "string") : [],
    events,
    stats: computeStats(events),
  };
}
