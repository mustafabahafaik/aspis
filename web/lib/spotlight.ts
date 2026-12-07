import type { AspisPosition } from "@/types/aspis";

/** GET /api/spotlight: one real position from an example wallet, for the Start page preview. */
export interface SpotlightResponse {
  wallet: string;
  label: string;
  position: AspisPosition;
  asOf: string;
  stale?: boolean;
}
