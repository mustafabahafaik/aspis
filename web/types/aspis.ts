export type Light = "red" | "amber" | "green";

/**
 * Resting liquidity from mid toward the liquidation price, in equal price buckets. The buckets end at
 * the liquidation price, or at bookEndPrice when the visible book ends first (then nothing visible
 * stands between bookEndPrice and the liquidation price).
 * prices has one more entry than usd: bucket i spans prices[i] (nearer mid) to prices[i + 1].
 */
export interface ShieldWall {
  prices: number[];
  usd: number[];
  /** Where cumulative liquidity from mid equals today's biggest one-minute burst against the position. */
  burstReachPrice: number | null;
  /** Where the dense visible book ends, when that is before the liquidation price. */
  bookEndPrice: number | null;
}

export interface AspisPosition {
  id: string;
  symbol: string;
  subaccount: number;
  isolated: boolean;
  side: "long" | "short";
  sizeBase: number;
  notionalUsd: number;
  entryPrice: number;
  markPrice: number;
  liqPrice: number | null;
  distanceToLiqPct: number | null;
  uPnlUsd: number | null;
  riskState: string | null;
  riskTier: string | null;
  light: Light;
  shield: {
    usdToLiq: number | null;
    bookExhausted: boolean;
    bookCoversPct: number | null;
    /** True when the visible book ends before the liquidation price: usdToLiq and ratio are lower bounds (shown as "≥"). */
    shieldIsLowerBound: boolean;
    biggestBurstUsd: number | null;
    ratio: number | null;
    /** The order book between mid and liquidation, bucketed for the Shield wall chart. Null when not computed. */
    wall?: ShieldWall | null;
    /**
     * The same wall over only the first 3% from mid (no burstReachPrice or bookEndPrice), present when
     * the full wall spans more than that; the chart uses it when the full wall is too coarse to read.
     */
    wallNear?: ShieldWall | null;
  };
  exit: { slippagePct: number | null; slippageUsd: number | null };
  funding: { hourlyRatePct: number | null; usdPerDay: number | null };
  explanation: string;
  actions: { solflareUrl: string };
  /** Last hour of 1-minute closes (only for positions whose book was walked). */
  spark?: number[];
}

export interface AspisPositionsResponse {
  wallet: string;
  asOf: string;
  positions: AspisPosition[];
  warnings: string[];
}

/**
 * One finished step of the positions pipeline, streamed by /api/positions/stream while a wallet
 * loads. Everything in it is measured: ms is the step's own wall time on the server.
 */
export interface PipelineStep {
  /** "wallet", "stats", "state", "skip", "book:SOL-0", "candles:SOL-0", "shield:SOL-0", "funding:SOL-0", "error:SOL-0" */
  id: string;
  /** "Walking SOL order book" */
  label: string;
  /** "214 bid levels walked · $2.24M between $56.52 and liquidation at $55.36" */
  result: string;
  ms: number;
  status: "ok" | "error" | "skip";
  /** Served from the server's few-second Phoenix cache instead of a fresh request. */
  cached?: boolean;
  /** When it finished, ms after the pipeline started. */
  at: number;
  /** Steps expected in total, as known at this point (grows once the positions are read). */
  expected: number;
}

/** What the stream sends: steps, then the full response (or an error). */
export type PipelineEvent =
  | { type: "step"; step: PipelineStep }
  | { type: "done"; totalMs: number; data: AspisPositionsResponse }
  | { type: "error"; status: number; error: string; message: string };
