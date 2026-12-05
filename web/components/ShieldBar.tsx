import { usdCompact } from "@/lib/format";

/**
 * Compares the shield (dollars needed to push price to liquidation)
 * with the biggest 1-minute burst of the last 24h, on a shared scale.
 */
export function ShieldBar({
  shieldUsd,
  burstUsd,
  burstLabel,
}: {
  shieldUsd: number;
  burstUsd: number;
  burstLabel: string;
}) {
  const max = Math.max(shieldUsd, burstUsd, 1);
  const w = (v: number) => `${Math.max((v / max) * 100, 1.5)}%`;

  return (
    <div className="space-y-2.5" aria-hidden="true">
      <Row label="Your shield" value={usdCompact(shieldUsd)} width={w(shieldUsd)} bar="bg-sky-400" />
      <Row label={burstLabel} value={usdCompact(burstUsd)} width={w(burstUsd)} bar="bg-slate-500" />
    </div>
  );
}

function Row({
  label,
  value,
  width,
  bar,
}: {
  label: string;
  value: string;
  width: string;
  bar: string;
}) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-xs">
        <span className="text-slate-400">{label}</span>
        <span className="tabular-nums text-slate-300">{value}</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className={`h-full rounded-full ${bar} transition-[width] duration-500`}
          style={{ width }}
        />
      </div>
    </div>
  );
}
