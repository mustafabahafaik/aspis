/**
 * How many positions per wallet get the full order-book walk (shield + exit
 * cost). Phoenix rate-limits bursts, so only the largest are book-walked.
 * Shared by the API (lib/positions.ts) and the UI.
 */
export const MAX_DETAILED = 6;
