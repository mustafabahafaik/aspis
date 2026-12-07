/**
 * The Watch room feed: real events from the Aspis worker (GET /activity.json on Railway), passed
 * through /api/activity. shapeActivity whitelists every field, so nothing the worker adds later
 * leaks by default.
 */
export type ActivityKind = "poll" | "distance" | "liquidation" | "outcome" | "alert" | "watch";
const KINDS = new Set<ActivityKind>(["poll", "distance", "liquidation", "outcome", "alert", "watch"]);

export interface ActivityEvent {
  id: string;
  /** When it happened (ms). */
  at: number;
  /** When the worker recorded it (ms); the client asks for events recorded after the newest it has. */
  rt: number;
  kind: ActivityKind;
  text: string;
  symbol?: string;
  side?: "long" | "short";
  usd?: number;
  wallet?: string;
  n?: Record<string, number>;
  tag?: string;
}

export interface Riskiest {
  wallet: string;
  positionId: string;
  symbol: string;
  side: "long" | "short";
  distancePct: number;
  markPrice: number | null;
  liqPrice: number | null;
  notionalUsd: number | null;
  at: string | null;
}

export interface ActivityStats {
  walletsWatched: number | null;
  positionsTracked: number | null;
  liquidationsToday: number | null;
  alertsToday: number | null;
  lastPollAt: string | null;
  lastPollMs: number | null;
  riskiest: Riskiest | null;
}

export interface ActivityResponse {
  generatedAt: string;
  events: ActivityEvent[];
  stats: ActivityStats;
}

const str = (v: unknown, max = 240) => (typeof v === "string" ? v.slice(0, max) : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
const SHORT_WALLET = /^[1-9A-HJ-NP-Za-km-z]{4}…[1-9A-HJ-NP-Za-km-z]{4}$/;
const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SYMBOL = /^[A-Z0-9]{1,16}$/;

function shapeEvent(raw: unknown): ActivityEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  const kind = e.kind as ActivityKind;
  const id = str(e.id, 64);
  const at = num(e.at);
  const rt = num(e.rt);
  const text = str(e.text);
  if (!id || at === undefined || rt === undefined || !text || !KINDS.has(kind)) return null;
  const out: ActivityEvent = { id, at, rt, kind, text };
  const symbol = str(e.symbol, 16);
  if (symbol && SYMBOL.test(symbol)) out.symbol = symbol;
  if (e.side === "long" || e.side === "short") out.side = e.side;
  const usd = num(e.usd);
  if (usd !== undefined) out.usd = usd;
  const wallet = str(e.wallet, 16);
  if (wallet && SHORT_WALLET.test(wallet)) out.wallet = wallet;
  const tag = str(e.tag, 32);
  if (tag) out.tag = tag;
  if (e.n && typeof e.n === "object") {
    const n: Record<string, number> = {};
    for (const [k, v] of Object.entries(e.n as Record<string, unknown>).slice(0, 8)) {
      const x = num(v);
      if (x !== undefined && /^[a-zA-Z]{1,24}$/.test(k)) n[k] = x;
    }
    if (Object.keys(n).length) out.n = n;
  }
  return out;
}

export function shapeActivity(raw: unknown): ActivityResponse {
  const r = (raw ?? {}) as Record<string, unknown>;
  const s = (r.stats ?? {}) as Record<string, unknown>;
  const k = (s.riskiest ?? null) as Record<string, unknown> | null;
  const riskiest: Riskiest | null =
    k &&
    typeof k.wallet === "string" &&
    WALLET.test(k.wallet) &&
    typeof k.symbol === "string" &&
    SYMBOL.test(k.symbol) &&
    typeof k.positionId === "string" &&
    /^[A-Z0-9]{1,16}-\d{1,3}$/.test(k.positionId) &&
    (k.side === "long" || k.side === "short") &&
    num(k.distancePct) !== undefined
      ? {
          wallet: k.wallet,
          positionId: k.positionId,
          symbol: k.symbol,
          side: k.side,
          distancePct: num(k.distancePct)!,
          markPrice: num(k.markPrice) ?? null,
          liqPrice: num(k.liqPrice) ?? null,
          notionalUsd: num(k.notionalUsd) ?? null,
          at: str(k.at, 40) ?? null,
        }
      : null;
  return {
    generatedAt: str(r.generatedAt, 40) ?? new Date().toISOString(),
    events: (Array.isArray(r.events) ? r.events : []).map(shapeEvent).filter((e): e is ActivityEvent => e !== null),
    stats: {
      walletsWatched: count(s.walletsWatched),
      positionsTracked: count(s.positionsTracked),
      liquidationsToday: count(s.liquidationsToday),
      alertsToday: count(s.alertsToday),
      lastPollAt: str(s.lastPollAt, 40) ?? null,
      lastPollMs: count(s.lastPollMs),
      riskiest,
    },
  };
}
