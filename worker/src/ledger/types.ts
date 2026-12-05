/**
 * data/ledger/ledger.json — the public alert ledger with automatically computed outcomes.
 * The web app reads this file (via /api/ledger, which strips private fields).
 */
export type Light = "red" | "amber" | "green";
export type Side = "long" | "short";
export type EventSource = "telegram" | "radar";

/** Where a price came from: Phoenix 1-minute candles (mark price) or the recorder's own market feed. */
export type PriceSource = "candles" | "recorded";

export interface HorizonOutcome {
  /** Mark price at the horizon (close of the 1-minute candle ending at or just before it). */
  price: number;
  /** Signed move against the position since the alert, in %. Long: price down = positive. */
  adverseMovePct: number;
  /** Worst mark price for the position between the alert and the horizon (long: lowest, short: highest). */
  worstPrice: number;
  /** Adverse move at that worst price, in %. */
  worstAdverseMovePct: number;
  /** Smallest distance between the mark price and the alert's liquidation price in the window, in %. Null without a liquidation price. */
  minDistanceToLiqPct: number | null;
  priceSource: PriceSource;
  resolvedAt: string;
}

export type PositionStatus = "liquidated" | "closed" | "open" | "unknown";

export interface StatusOutcome {
  status: PositionStatus;
  liquidatedWithin1h: boolean;
  closedWithin1h: boolean;
  /** Set when liquidated: Phoenix's own record, or a vanished position plus a liquidation fill on that market. */
  liquidation: {
    at: string;
    price: number | null;
    size: number | null;
    positionClosed: boolean | null;
    signature: string | null;
    evidence: "liquidation-history" | "vanished+market-fill";
  } | null;
  /** How the status was established, in plain words. */
  evidence: string;
  resolvedAt: string;
}

export interface LedgerEvent {
  id: string;
  source: EventSource;
  ts: string;
  wallet: string;
  /** Telegram events only; sha256 of the chat id. Never served publicly. */
  chatHash?: string;
  symbol: string;
  side: Side;
  subaccount: number;
  /** "distance" for radar events; the bot's primary trigger otherwise. */
  trigger: string;
  triggers: string[];
  /** Distance level crossed (radar: 5, 3 or 2). */
  level: number | null;
  critical: boolean;
  light: Light;
  markPrice: number | null;
  liqPrice: number | null;
  distanceToLiqPct: number | null;
  outcome: {
    m15: HorizonOutcome | null;
    h1: HorizonOutcome | null;
    status: StatusOutcome | null;
  };
  /** Optional on-chain proof (Solana devnet Memo). */
  proof?: { network: "devnet"; signature: string; sha256: string; batchSize: number; at: string };
}

export interface LedgerFile {
  version: 1;
  generatedAt: string;
  method: string[];
  events: LedgerEvent[];
}
