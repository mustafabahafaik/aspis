/**
 * Data access. All numbers come from the Aspis web API (single source of
 * truth); Phoenix is only asked for liquidation history. Every call goes
 * through one rate limiter so calls are spaced >= apiGapMs apart.
 */
import type { AspisPosition, AspisPositionsResponse, Light } from "../../../web/types/aspis.js";
import type { BotConfig } from "./config.js";

export type { AspisPosition, AspisPositionsResponse, Light };

export class ApiError extends Error {
  constructor(
    message: string,
    /** HTTP status, or null for network/parse failures. */
    public readonly status: number | null,
  ) {
    super(message);
  }
  /** Phoenix (or our API on its behalf) asked us to slow down. */
  get busy(): boolean {
    return this.status === 503 || this.status === 429;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class RateLimiter {
  private nextAt = 0;
  constructor(private readonly gapMs: number) {}
  async wait(): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.nextAt);
    this.nextAt = at + this.gapMs;
    if (at > now) await sleep(at - now);
  }
}

async function getJson(url: string, limiter: RateLimiter, label: string): Promise<unknown> {
  await limiter.wait();
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(25_000) });
  } catch (err) {
    throw new ApiError(`${label}: network error (${(err as Error).name})`, null);
  }
  if (!res.ok) throw new ApiError(`${label}: HTTP ${res.status}`, res.status);
  try {
    return await res.json();
  } catch {
    throw new ApiError(`${label}: invalid JSON`, null);
  }
}

export async function fetchPositions(
  cfg: BotConfig,
  limiter: RateLimiter,
  wallet: string,
): Promise<AspisPositionsResponse> {
  const body = (await getJson(
    `${cfg.apiBase}/api/positions?wallet=${encodeURIComponent(wallet)}`,
    limiter,
    "positions",
  )) as Partial<AspisPositionsResponse> | null;
  if (!body || !Array.isArray(body.positions)) throw new ApiError("positions: unexpected response shape", null);
  return {
    wallet: body.wallet ?? wallet,
    asOf: body.asOf ?? new Date().toISOString(),
    positions: body.positions.filter((p) => p && typeof p.symbol === "string" && typeof p.light === "string"),
    warnings: Array.isArray(body.warnings) ? body.warnings : [],
  };
}

/** One entry of Phoenix's /v1/users/<wallet>/liquidation-history (newest first). */
export interface LiquidationEntry {
  symbol: string;
  subaccountIndex: number;
  /** Unix seconds. */
  timestamp: number;
  side?: string;
  size?: string;
  price?: string;
  positionClosed?: boolean;
  signature?: string;
}

export async function fetchLiquidations(
  cfg: BotConfig,
  limiter: RateLimiter,
  wallet: string,
): Promise<LiquidationEntry[]> {
  const body = (await getJson(
    `${cfg.phoenixBase}/v1/users/${encodeURIComponent(wallet)}/liquidation-history`,
    limiter,
    "liquidation-history",
  )) as { data?: unknown } | null;
  if (!body || !Array.isArray(body.data)) throw new ApiError("liquidation-history: unexpected response shape", null);
  return body.data.filter(
    (e): e is LiquidationEntry =>
      !!e && typeof (e as LiquidationEntry).symbol === "string" && typeof (e as LiquidationEntry).timestamp === "number",
  );
}
