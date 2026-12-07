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
    biggestBurstUsd: number | null;
    ratio: number | null;
    /** The order book between mid and liquidation, bucketed for the Shield wall chart. Null when not computed. */
    wall?: ShieldWall | null;
    /**
     * The same wall over only the first 3% from mid (no burstReachPrice or bookEndPrice), present when
     * the full wall spans more than that; the chart uses it when the full wall is too coarse to read.
     */
    wallNear?: ShieldWall | null;
    /** Visible levels on the side that protects the position (bids for a long, asks for a short). */
    bookLevels?: number;
    /** One-minute candles read to find the biggest burst. */
    candles?: number;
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
