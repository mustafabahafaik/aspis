/**
 * On-screen alerts for the Position view: pure functions, no I/O.
 *
 * Same thresholds as the Telegram bot (worker/src/bot/rules.ts) so the product says the same thing
 * everywhere:
 *  a) distance to liquidation crosses below 10 / 5 / 3 / 2 / 1 %; a level fires once and re-arms
 *     after recovering at least 1 pp above it (levels already crossed on first sight don't fire)
 *  b) the light worsens (Safe → Watch → Danger)
 *  c) sell wave: flow against the position over a rolling 60 s exceeds 50% of today's biggest
 *     one-minute burst, or 20% of the shield; re-arms once the flow falls below half of that
 *  d) a liquidation fill appears in this market
 *  e) funding flips against the position ($/day goes from >= 0 to < 0)
 */
import type { Light } from "@/types/aspis";

export const LEVELS = [10, 5, 3, 2, 1] as const;
export const REARM_PP = 1;
export const WAVE_OF_BURST = 0.5;
export const WAVE_OF_SHIELD = 0.2;

const LIGHT_RANK: Record<Light, number> = { green: 0, amber: 1, red: 2 };

export type AlertKind = "distance" | "light" | "wave" | "liquidation" | "funding";
export type Severity = "danger" | "watch" | "info";

export interface Alert {
  id: string;
  at: number; // ms
  kind: AlertKind;
  severity: Severity;
  title: string;
  /** The dollar impact, in words. */
  detail: string;
  action: "reduce" | "view";
  simulated?: boolean;
}

const isBelow = (d: number | null, pct: number) => d !== null && d < pct;

/** Levels already below on first sight: recorded as fired so they don't alert. */
export const initialFired = (d: number | null): number[] => LEVELS.filter((l) => isBelow(d, l));

/** Distance levels newly crossed, and the fired set to keep. */
export function distanceStep(fired: number[], d: number | null): { fired: number[]; crossed: number[] } {
  const still = fired.filter((l) => d !== null && d < l + REARM_PP);
  const crossed = LEVELS.filter((l) => isBelow(d, l) && !still.includes(l));
  return { fired: [...new Set([...still, ...crossed])], crossed };
}

export const lightWorsened = (from: Light, to: Light) => LIGHT_RANK[to] > LIGHT_RANK[from];

export const fundingFlipped = (from: number | null, to: number | null) =>
  from !== null && to !== null && from >= 0 && to < 0;

/** The flow (USD, 60 s) at which a sell wave fires, or null when neither reference is known. */
export function waveThreshold(burstUsd: number | null, shieldUsd: number | null): number | null {
  const a = burstUsd ? burstUsd * WAVE_OF_BURST : Infinity;
  const b = shieldUsd ? shieldUsd * WAVE_OF_SHIELD : Infinity;
  const t = Math.min(a, b);
  return Number.isFinite(t) ? t : null;
}

export function severityFor(light: Light): Severity {
  return light === "red" ? "danger" : light === "amber" ? "watch" : "info";
}
