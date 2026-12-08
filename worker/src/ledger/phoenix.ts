/**
 * Minimal Phoenix REST client for the ledger: strictly sequential, at least GAP_MS between
 * requests, exponential back-off on HTTP 429.
 */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class PhoenixClient {
  private last = 0;
  private chain: Promise<unknown> = Promise.resolve();
  requests = 0;
  /** Called after every HTTP attempt (status, or "network error"), for the agents panel. */
  onRequest: ((path: string, status: number | string, ms: number) => void) | null = null;

  constructor(
    readonly base: string,
    readonly gapMs = 2_000,
  ) {}

  /** Queued GET. Returns null on 404; throws on other errors after retries. */
  get<T>(path: string): Promise<T | null> {
    const run = this.chain.then(() => this.fetchWithBackoff<T>(path));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async fetchWithBackoff<T>(path: string): Promise<T | null> {
    let backoff = 15_000;
    for (let attempt = 0; ; attempt++) {
      const wait = this.last + this.gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      this.last = Date.now();
      this.requests++;
      let res: Response;
      const t0 = performance.now();
      try {
        res = await fetch(`${this.base}${path}`, { signal: AbortSignal.timeout(20_000) });
      } catch (err) {
        this.onRequest?.(path, "network error", performance.now() - t0);
        if (attempt >= 2) throw err;
        await sleep(5_000);
        continue;
      }
      this.onRequest?.(path, res.status, performance.now() - t0);
      if (res.status === 429) {
        if (attempt >= 4) throw new Error(`429 rate limited on ${path}`);
        console.warn(`[ledger] 429 on ${path.split("?")[0]} — backing off ${backoff / 1000}s`);
        await sleep(backoff);
        backoff *= 2;
        continue;
      }
      if (res.status === 404) return null;
      if (!res.ok) {
        if (res.status >= 500 && attempt < 2) {
          await sleep(5_000);
          continue;
        }
        throw new Error(`HTTP ${res.status} on ${path.split("?")[0]}`);
      }
      return (await res.json()) as T;
    }
  }
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  markOpen?: number;
  markHigh?: number;
  markLow?: number;
  markClose?: number;
  volume?: number;
  tradeCount?: number;
}

/** 1-minute candles with start time in [from, to] (ms, inclusive), oldest first. Chunks of 6 h. */
export async function candles1m(client: PhoenixClient, symbol: string, from: number, to: number): Promise<Candle[]> {
  const out: Candle[] = [];
  const CHUNK = 6 * 3600_000;
  for (let s = Math.floor(from / 60_000) * 60_000; s <= to; s += CHUNK) {
    const e = Math.min(to, s + CHUNK - 60_000);
    const body = await client.get<Candle[] | { data?: Candle[] }>(
      `/v1/candles/${encodeURIComponent(symbol)}?timeframe=1m&startTime=${s}&endTime=${e}`,
    );
    const list = Array.isArray(body) ? body : (body?.data ?? []);
    out.push(...list.filter((c) => Number.isFinite(c?.time)));
  }
  const seen = new Set<number>();
  return out.filter((c) => !seen.has(c.time) && seen.add(c.time)).sort((a, b) => a.time - b.time);
}

export interface LiquidationRecord {
  timestamp: number; // unix seconds
  symbol: string;
  subaccountIndex: number;
  side: "LONG" | "SHORT" | string;
  size: string;
  price: string;
  positionClosed: boolean;
  signature: string;
  role?: string;
}

/** Liquidation history is cached per wallet this long (on top of the client's 429 back-off). */
const HISTORY_TTL_MS = 60_000;
const historyCache = new Map<string, { at: number; since: number; data: LiquidationRecord[] }>();

/** The wallet's liquidations newer than `since` (ms), newest first. Cached per wallet for 60 s. */
export async function liquidationHistory(
  client: PhoenixClient,
  wallet: string,
  since: number,
): Promise<LiquidationRecord[]> {
  const hit = historyCache.get(wallet);
  if (hit && Date.now() - hit.at < HISTORY_TTL_MS && hit.since <= since)
    return hit.data.filter((d) => d.timestamp * 1000 >= since);
  const data = await fetchLiquidationHistory(client, wallet, since);
  historyCache.set(wallet, { at: Date.now(), since, data });
  return data;
}

async function fetchLiquidationHistory(client: PhoenixClient, wallet: string, since: number): Promise<LiquidationRecord[]> {
  const out: LiquidationRecord[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const q: string = cursor ? `?limit=100&cursor=${encodeURIComponent(cursor)}` : "?limit=100";
    const body: { data?: LiquidationRecord[]; hasMore?: boolean; nextCursor?: string | null } | null = await client
      .get<{ data?: LiquidationRecord[]; hasMore?: boolean; nextCursor?: string | null }>(
        `/v1/users/${encodeURIComponent(wallet)}/liquidation-history${q}`,
      )
      .catch((err: Error) => {
        // Phoenix answers 400/404 "User not found" for wallets that never traded there
        if (/HTTP 40[04]/.test(err.message)) return null;
        throw err;
      });
    const data = body?.data ?? [];
    out.push(...data);
    const oldest = data.length ? Math.min(...data.map((d) => d.timestamp * 1000)) : 0;
    if (!body?.hasMore || !body.nextCursor || oldest < since) break;
    cursor = body.nextCursor;
  }
  return out.filter((d) => d.timestamp * 1000 >= since);
}

export interface TraderStatePosition {
  subaccount: number;
  symbol: string;
  side: "long" | "short";
}

/** Open positions right now (used only for wallets the watcher doesn't track). */
export async function openPositionsNow(client: PhoenixClient, wallet: string): Promise<TraderStatePosition[] | null> {
  const body = await client.get<{ snapshot?: { subaccounts?: Array<{ subaccountIndex: number; positions?: Array<{ symbol: string; basePositionLots: string }> }> } }>(
    `/v1/trader/state/${encodeURIComponent(wallet)}`,
  );
  if (!body?.snapshot) return null;
  const out: TraderStatePosition[] = [];
  for (const sub of body.snapshot.subaccounts ?? [])
    for (const p of sub.positions ?? []) {
      const lots = Number(p.basePositionLots);
      if (!lots) continue;
      out.push({ subaccount: sub.subaccountIndex, symbol: p.symbol, side: lots > 0 ? "long" : "short" });
    }
  return out;
}
