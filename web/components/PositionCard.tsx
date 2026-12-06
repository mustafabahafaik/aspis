import type { ReactNode } from "react";
import type { AspisPosition, Light } from "@/types/aspis";
import { amount, pct, price, usdCompact, usdExact } from "@/lib/format";
import { LiqBar } from "./LiqBar";
import { ReduceActions } from "./ReduceActions";
import { ShieldBar } from "./ShieldBar";
import { AlertIcon, ExternalIcon, ShieldIcon } from "./icons";

const LIGHT: Record<Light, { label: string; pill: string; dot: string; edge: string }> = {
  red: {
    label: "Danger",
    pill: "bg-red-500/10 text-red-300 ring-red-500/30",
    dot: "bg-red-400",
    edge: "before:bg-red-500",
  },
  amber: {
    label: "Watch",
    pill: "bg-amber-400/10 text-amber-200 ring-amber-400/30",
    dot: "bg-amber-300",
    edge: "before:bg-amber-400",
  },
  green: {
    label: "Safe",
    pill: "bg-emerald-500/10 text-emerald-300 ring-emerald-500/30",
    dot: "bg-emerald-400",
    edge: "before:bg-emerald-500",
  },
};

/** True when the API skipped (or failed) the order-book walk for this position. */
export function isShieldMissing(p: AspisPosition): boolean {
  return (
    p.shield.usdToLiq == null &&
    p.shield.biggestBurstUsd == null &&
    p.shield.bookCoversPct == null &&
    p.exit.slippagePct == null
  );
}

/** Distance to liquidation, readable even for absurd values (1,472,671%). */
function distanceText(d: number): string {
  if (d >= 1000) return ">999%";
  if (d >= 100) return `${Math.round(d)}%`;
  return pct(d);
}

function BookEdgeNote({ p }: { p: AspisPosition }) {
  const edge =
    p.shield.bookCoversPct != null
      ? `${p.side === "long" ? "−" : "+"}${pct(p.shield.bookCoversPct, 1)}`
      : null;
  const near = p.distanceToLiqPct != null && p.distanceToLiqPct < 10;
  if (near) {
    return (
      <div className="mt-3 flex gap-2 rounded-lg bg-amber-400/10 px-3 py-2.5 text-sm text-amber-200 ring-1 ring-amber-400/25">
        <AlertIcon size={16} className="mt-0.5 shrink-0" />
        <p>
          The visible order book runs out at{" "}
          <span className="font-semibold tabular-nums">{edge ?? "?"}</span> — before your
          liquidation price
        </p>
      </div>
    );
  }
  return (
    <p className="mt-3 rounded-lg bg-slate-800/50 px-3 py-2 text-xs leading-snug text-slate-400">
      Your liquidation price is past where the visible order book thins out
      {edge && <span className="tabular-nums"> ({edge})</span>}, so this counts the whole visible
      book — the real cushion is likely larger.
    </p>
  );
}

export function PositionCard({
  p,
  wallet,
  shieldMissingReason = "Order book unavailable right now — the shield will appear on the next refresh.",
}: {
  p: AspisPosition;
  /** Owner of the position; enables the reduce preview. */
  wallet?: string;
  shieldMissingReason?: string;
}) {
  const light = LIGHT[p.light];
  const isLong = p.side === "long";
  const shieldMissing = isShieldMissing(p);
  const pressure = isLong ? "selling" : "buying";
  const burstLabel = `Biggest 1-min ${isLong ? "sell" : "buy"} burst (24h)`;

  return (
    <article
      className={`relative overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/60 p-5 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:opacity-80 ${light.edge}`}
      aria-label={`${p.symbol} ${p.side} position, ${light.label}`}
    >
      {/* Header */}
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight text-slate-50">{p.symbol}</h2>
            <span
              className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold tracking-wide ${
                isLong ? "bg-emerald-500/15 text-emerald-300" : "bg-red-500/15 text-red-300"
              }`}
            >
              {isLong ? "LONG" : "SHORT"}
            </span>
            <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-slate-400">
              {p.isolated ? "isolated" : "cross"}
            </span>
          </div>
          <p className="mt-1 text-sm tabular-nums text-slate-400">
            <span className="text-slate-200">{usdCompact(p.notionalUsd)}</span> notional
            <span className="text-slate-600"> · </span>
            {amount(p.sizeBase)} {p.symbol}
          </p>
          {p.uPnlUsd != null && (
            <p className="mt-0.5 text-xs tabular-nums text-slate-500">
              Unrealized P&amp;L{" "}
              <span className="text-slate-300">
                {p.uPnlUsd > 0 ? "+" : ""}
                {usdExact(p.uPnlUsd)}
              </span>
            </p>
          )}
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${light.pill}`}
        >
          <span className={`h-2 w-2 rounded-full ${light.dot}`} aria-hidden="true" />
          {light.label}
        </span>
      </header>

      {/* Liquidation */}
      <section className="mt-5" aria-label="Liquidation">
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <Stat label="Mark" value={price(p.markPrice)} />
          <Stat label="Liquidation" value={p.liqPrice != null ? price(p.liqPrice) : "None"} />
          <Stat
            label="Distance"
            value={p.distanceToLiqPct != null ? distanceText(p.distanceToLiqPct) : "—"}
            align="right"
          />
        </dl>
        <div className="mt-3">
          {p.liqPrice == null || p.distanceToLiqPct == null ? (
            <p className="rounded-lg bg-slate-800/50 px-3 py-2 text-sm text-slate-300">
              No liquidation price — account is well collateralized
            </p>
          ) : (
            <LiqBar distancePct={p.distanceToLiqPct} light={p.light} />
          )}
        </div>
      </section>

      {/* Shield (hero) */}
      <section
        className="mt-5 rounded-xl border border-slate-800 bg-slate-950/60 p-4"
        aria-label="Shield"
      >
        <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-sky-300/80">
          <ShieldIcon size={13} />
          Shield
        </div>

        {shieldMissing ? (
          <div className="mt-2">
            <p className="text-base font-medium text-slate-300">Not computed</p>
            <p className="mt-0.5 text-sm text-slate-500">{shieldMissingReason}</p>
          </div>
        ) : p.liqPrice == null ? (
          <div className="mt-1">
            <p className="text-2xl font-semibold tracking-tight text-slate-50">Out of reach</p>
            <p className="mt-0.5 text-sm text-slate-400">
              No amount of {pressure} can liquidate this position right now.
            </p>
          </div>
        ) : p.shield.usdToLiq != null ? (
          <div className="mt-1">
            <p className="text-4xl font-semibold tracking-tight tabular-nums text-slate-50">
              {usdCompact(p.shield.usdToLiq)}
            </p>
            <p className="mt-0.5 text-sm text-slate-400">
              of {pressure} to reach your liquidation
            </p>
            {p.shield.bookExhausted && <BookEdgeNote p={p} />}
          </div>
        ) : (
          <div className="mt-2">
            <p className="text-base font-medium text-slate-300">Unavailable</p>
            <p className="mt-0.5 text-sm text-slate-500">
              No visible {isLong ? "bids" : "asks"} on Phoenix&apos;s order book right now.
            </p>
          </div>
        )}

        {!shieldMissing && (
          <p className="mt-4 text-sm text-slate-300">
            {burstLabel}:{" "}
            <span className="font-medium tabular-nums text-slate-100">
              {usdCompact(p.shield.biggestBurstUsd)}
            </span>
          </p>
        )}

        {p.shield.usdToLiq != null && p.shield.biggestBurstUsd != null && (
          <div className="mt-3">
            <ShieldBar
              shieldUsd={p.shield.usdToLiq}
              burstUsd={p.shield.biggestBurstUsd}
              burstLabel="Biggest burst"
            />
            {p.shield.ratio != null && (
              <p className="mt-2 text-xs text-slate-400">
                Your shield is{" "}
                <span className="font-medium tabular-nums text-slate-200">
                  {p.shield.ratio.toFixed(1)}×
                </span>{" "}
                the biggest burst.
              </p>
            )}
          </div>
        )}

        <p className="mt-3 text-[11px] leading-snug text-slate-500">
          Snapshot of the live order book; market makers refill quotes.
        </p>
      </section>

      {/* Exit cost + funding */}
      <dl className="mt-4 divide-y divide-slate-800 text-sm">
        <Line label="Close now">
          {p.exit.slippageUsd != null ? (
            <>
              <span className="text-slate-100">{usdExact(-Math.abs(p.exit.slippageUsd))}</span>
              {p.exit.slippagePct != null && (
                <span className="text-slate-500"> ({pct(Math.abs(p.exit.slippagePct))} slippage)</span>
              )}
            </>
          ) : (
            <span className="text-slate-500">Unavailable</span>
          )}
        </Line>
        <Line label="Funding">
          <FundingText usdPerDay={p.funding.usdPerDay} />
        </Line>
      </dl>

      {/* Explanation */}
      <p className="mt-4 text-[15px] leading-relaxed text-slate-200">{p.explanation}</p>

      {/* Actions */}
      <div className="mt-5 space-y-2">
        <a
          href={p.actions.solflareUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-100 text-sm font-semibold text-slate-950 transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
        >
          Open in Solflare
          <ExternalIcon size={15} />
        </a>
        {wallet ? (
          <ReduceActions wallet={wallet} p={p} />
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <ComingSoonButton label="Reduce 25%" />
            <ComingSoonButton label="Reduce 50%" />
          </div>
        )}
      </div>

      <p className="mt-4 text-center text-[11px] text-slate-500">
        Information, not financial advice.
      </p>
    </article>
  );
}

function Stat({
  label,
  value,
  align = "left",
}: {
  label: string;
  value: string;
  align?: "left" | "right";
}) {
  return (
    <div className={align === "right" ? "text-right" : ""}>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5 font-medium tabular-nums text-slate-100">{value}</dd>
    </div>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2.5">
      <dt className="shrink-0 text-slate-500">{label}</dt>
      <dd className="text-right tabular-nums text-slate-300">{children}</dd>
    </div>
  );
}

function FundingText({ usdPerDay }: { usdPerDay: number | null }) {
  if (usdPerDay == null) return <span className="text-slate-500">Unavailable</span>;
  const amt = usdExact(Math.abs(usdPerDay));
  if (usdPerDay < 0)
    return (
      <>
        you pay <span className="text-slate-100">{amt}</span>/day
      </>
    );
  if (usdPerDay > 0)
    return (
      <>
        you earn <span className="text-slate-100">{amt}</span>/day
      </>
    );
  return <>$0.00/day</>;
}

function ComingSoonButton({ label }: { label: string }) {
  return (
    <span className="group relative block" tabIndex={0} aria-label={`${label} — coming soon`}>
      <button
        type="button"
        disabled
        className="h-11 w-full cursor-not-allowed rounded-xl border border-slate-800 text-sm font-medium text-slate-500"
      >
        {label}
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute -top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-700 px-2 py-1 text-xs text-slate-100 opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus:opacity-100"
      >
        Coming soon
      </span>
    </span>
  );
}
