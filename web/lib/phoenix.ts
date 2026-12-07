/**
 * Minimal Phoenix public REST client with a small in-memory cache and
 * rate-limit handling. Server-side only.
 */
const API = process.env.PHOENIX_API_URL ?? "https://perp-api.phoenix.trade";

export class RateLimitedError extends Error {
  constructor(path: string) {
    super(`Phoenix API rate limit hit on ${path}`);
  }
}

type Entry = { at: number; value: unknown };

/** Filled in by a request: whether the answer came from this server's short cache (for the pipeline trace). */
export interface FetchInfo {
  cached?: boolean;
}
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();

async function getJson<T>(path: string, ttlMs: number, info?: FetchInfo): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttlMs) {
    if (info) info.cached = true;
    return hit.value as T;
  }
  const pending = inflight.get(path);
  if (pending) return pending as Promise<T>;

  const p = (async () => {
    const res = await fetch(`${API}${path}`, { cache: "no-store", headers: { accept: "application/json" } });
    if (res.status === 429) {
      if (hit) {
        if (info) info.cached = true;
        return hit.value as T; // serve stale rather than fail
      }
      throw new RateLimitedError(path);
    }
    if (!res.ok) throw new Error(`Phoenix API ${res.status} on ${path}`);
    const value = (await res.json()) as T;
    cache.set(path, { at: Date.now(), value });
    if (cache.size > 500) cache.delete(cache.keys().next().value as string);
    return value;
  })().finally(() => inflight.delete(path));

  inflight.set(path, p);
  return p;
}

// ---------- types (only the fields Aspis uses) ----------
export interface TokenAmount {
  value: number;
  decimals: number;
  ui: string;
}
export interface PhoenixPositionRow {
  symbol: string;
  basePositionLots: string;
  entryPriceUsd?: string;
  /** Signed quote (USDC) lots, 1e-6 USD each: minus the entry cost. */
  virtualQuotePositionLots?: string;
}
export interface PhoenixSubaccount {
  subaccountIndex: number;
  collateral: string;
  positions: PhoenixPositionRow[];
  margin?: {
    unrealizedPnl?: TokenAmount;
    riskState?: string;
    riskTier?: string;
    positions?: Record<string, { positionValue?: TokenAmount; liquidationPrice?: TokenAmount }>;
  };
  marginError?: string;
}
export interface TraderStateResponse {
  authority: string;
  traderPdaIndex: number;
  slot: number;
  snapshot: { capabilities?: { state?: string }; subaccounts: PhoenixSubaccount[] };
}
export interface MarketStat {
  symbol: string;
  mark_price: number;
  oracle_price?: number;
  prev_day_mark_price?: number;
  open_interest?: number;
  day_volume_usd?: number;
  current_funding_rate?: number;
}

// ---------- endpoints ----------
export const getTraderState = (authority: string, pdaIndex?: number, info?: FetchInfo) =>
  getJson<TraderStateResponse>(
    `/v1/trader/state/${encodeURIComponent(authority)}${pdaIndex !== undefined ? `?traderPdaIndex=${pdaIndex}` : ""}`,
    10_000,
    info,
  );

/** Resolves a trader account key (as seen in trade events) to its owning wallet. */
export const getTraderView = (key: string, info?: FetchInfo) =>
  getJson<{ authority?: string; traderPdaIndex?: number }>(`/v1/view/trader/${encodeURIComponent(key)}`, 600_000, info);

export const getMarketStats = (info?: FetchInfo) => getJson<{ markets: MarketStat[] }>("/v1/markets/stats/latest", 30_000, info);

export const getOrderbook = (symbol: string, info?: FetchInfo) =>
  getJson<{ slot: number; symbol: string; bids: [number, number][]; asks: [number, number][]; mid?: number | null }>(
    `/v1/view/orderbook/${encodeURIComponent(symbol)}`,
    5_000,
    info,
  );

export const getCandles1m = (symbol: string, info?: FetchInfo) =>
  getJson<Array<{ time: number; open: number; close: number; volume: number; volumeQuote?: number }>>(
    `/v1/candles/${encodeURIComponent(symbol)}?timeframe=1m&limit=1440`,
    120_000,
    info,
  );

export interface PhoenixCandle {
  time: number; // ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  volumeQuote?: number;
}

/** The last ~6 h of 1m candles, for the Position view's chart (fresher cache than the 24 h set). */
export const getRecentCandles1m = (symbol: string) =>
  getJson<PhoenixCandle[]>(`/v1/candles/${encodeURIComponent(symbol)}?timeframe=1m&limit=360`, 20_000);

export interface PhoenixFill {
  marketSymbol: string;
  baseQty: string;
  quoteQty: string;
  price: string;
  timestamp: string;
  transactionSignature: string;
  instructionType: string;
}

/** The market's most recent fills (all traders). */
export const getRecentFills = (symbol: string) =>
  getJson<{ data: PhoenixFill[] }>(`/v1/trades/${encodeURIComponent(symbol)}/fills?limit=200`, 30_000);

/** Wallet or trader key -> trader state with at least one subaccount, if any. */
export async function resolveTraderState(key: string, info?: FetchInfo & { viaTraderKey?: boolean }): Promise<TraderStateResponse> {
  const direct = await getTraderState(key, undefined, info);
  if (direct.snapshot?.subaccounts?.length) return direct;
  try {
    const view = await getTraderView(key);
    if (view?.authority && view.authority !== key) {
      if (info) info.viaTraderKey = true;
      return await getTraderState(view.authority, view.traderPdaIndex, info);
    }
  } catch {
    /* not a trader key either */
  }
  return direct;
}
