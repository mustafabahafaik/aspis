/**
 * How many positions per wallet get the full order-book walk (shield + exit
 * cost). Phoenix rate-limits bursts, so only the positions closest to
 * liquidation are book-walked. Shared by the API (lib/positions.ts) and the UI.
 */
export const MAX_DETAILED = 6;

type Rankable = { liqPrice: number | null; distanceToLiqPct: number | null; notionalUsd: number };
const distance = (p: Rankable) => (p.liqPrice != null && p.distanceToLiqPct != null ? p.distanceToLiqPct : Infinity);

/** Book-walk order: closest to liquidation first (by distance %); positions without a liquidation price last; ties by size. */
export const byClosestToLiq = (a: Rankable, b: Rankable) => distance(a) - distance(b) || b.notionalUsd - a.notionalUsd;
