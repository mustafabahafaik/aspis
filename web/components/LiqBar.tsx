import type { Light } from "@/types/aspis";

/** Distance at which the bar is shown as completely full ("far"). */
const FULL_AT_PCT = 10;

const FILL: Record<Light, string> = {
  red: "bg-red-500",
  amber: "bg-amber-400",
  green: "bg-emerald-500",
};

/**
 * How much room is left between mark and liquidation.
 * Full bar = far from liquidation; empty bar = at liquidation.
 */
export function LiqBar({
  distancePct,
  light,
}: {
  distancePct: number;
  light: Light;
}) {
  const ratio = Math.max(0, Math.min(1, distancePct / FULL_AT_PCT));
  const width = Math.max(ratio * 100, 2);
  return (
    <div>
      <div
        className="relative h-2 w-full overflow-hidden rounded-full bg-slate-800"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={FULL_AT_PCT}
        aria-valuenow={Math.min(distancePct, FULL_AT_PCT)}
        aria-label={`Mark is ${distancePct.toFixed(2)}% away from liquidation`}
      >
        <div
          className={`h-full rounded-full ${FILL[light]} transition-[width] duration-500`}
          style={{ width: `${width}%` }}
        />
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-slate-500">
        <span>At liquidation</span>
        <span>{FULL_AT_PCT}%+ away</span>
      </div>
    </div>
  );
}
