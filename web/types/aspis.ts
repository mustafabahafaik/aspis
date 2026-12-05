export type Light = "red" | "amber" | "green";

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
  };
  exit: { slippagePct: number | null; slippageUsd: number | null };
  funding: { hourlyRatePct: number | null; usdPerDay: number | null };
  explanation: string;
  actions: { solflareUrl: string };
}

export interface AspisPositionsResponse {
  wallet: string;
  asOf: string;
  positions: AspisPosition[];
  warnings: string[];
}
