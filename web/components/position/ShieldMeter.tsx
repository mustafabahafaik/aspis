import { usdCompact } from "@/lib/format";

/**
 * The live Shield meter: a gold bar worth the shield (dollars of flow to reach liquidation), with
 * the last 60 s of taker flow against the position eating into it from the "now" side in rose.
 */
export function ShieldMeter({
  shieldUsd,
  flowUsd,
  side,
  simulated,
  lowerBound = false,
  note = null,
}: {
  shieldUsd: number | null;
  flowUsd: number;
  side: "long" | "short";
  simulated: boolean;
  /** The visible book ends before the liquidation price: the shield is at least this much. */
  lowerBound?: boolean;
  /** e.g. "Visible book ends 2.0% away; liquidation is 47% away." */
  note?: string | null;
}) {
  const flow = side === "long" ? "selling" : "buying";
  if (shieldUsd == null || shieldUsd <= 0) {
    return (
      <p className="text-[14px] text-muted">
        Last 60 s: {usdCompact(flowUsd)} of {flow} against you. The shield isn&apos;t measured for this position.
      </p>
    );
  }
  const eaten = Math.min(1, flowUsd / shieldUsd);
  const times = flowUsd > 0 ? shieldUsd / flowUsd : null;
  return (
    <div>
      <div className="flex items-baseline justify-between text-[13px] text-muted">
        <span>Shield</span>
        <span className="font-semibold tabular-nums text-petal">
          {lowerBound ? "≥ " : ""}
          {usdCompact(shieldUsd)}
        </span>
      </div>
      <div
        className="relative mt-1.5 h-3.5 overflow-hidden rounded-[3px] bg-filigree"
        role="meter"
        aria-label="Flow against you in the last 60 seconds, as a share of the shield"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(eaten * 100)}
      >
        <div
          className="absolute inset-y-0 left-0 bg-rose transition-[width] duration-700 ease-out"
          style={{ width: `${Math.max(eaten > 0 ? 0.6 : 0, eaten * 100)}%` }}
        />
      </div>
      <div className="mt-1 flex justify-between text-[11.5px] text-muted">
        <span>now</span>
        <span>liquidation</span>
      </div>
      <p className="mt-2 text-[14px] leading-snug text-petal">
        {flowUsd > 0 ? (
          <>
            Last 60 s: <span className="font-semibold tabular-nums">{usdCompact(flowUsd)}</span> of {flow}
            {simulated && <span className="text-muted"> (simulated)</span>} — shield now {lowerBound ? "≥" : "≈"}{" "}
            <span className="font-semibold tabular-nums">
              {times! >= 100 ? Math.round(times!).toLocaleString("en-US") : times!.toFixed(times! >= 10 ? 0 : 1)}×
            </span>{" "}
            that.
          </>
        ) : (
          <>Last 60 s: no {flow} against you.</>
        )}
      </p>
      {note && <p className="mt-1 text-[13px] text-muted">{note}</p>}
    </div>
  );
}
