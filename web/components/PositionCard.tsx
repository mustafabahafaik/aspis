import Link from "next/link";
import type { AspisPosition } from "@/types/aspis";
import { bookEndsNote, lowerBoundMark } from "@/lib/engine";
import { price, usdCompact, usdExact } from "@/lib/format";
import { ReduceActions } from "./ReduceActions";
import { slant, SlantLabel } from "./Slant";
import { StatusShape, VERDICT, distanceText, verdict } from "./Status";
import { ChartIcon, ExternalIcon } from "./icons";

/** True when the API skipped (or failed) the order-book walk for this position. */
export function isShieldMissing(p: AspisPosition): boolean {
  return (
    p.shield.usdToLiq == null &&
    p.shield.biggestBurstUsd == null &&
    p.shield.bookCoversPct == null &&
    p.exit.slippagePct == null
  );
}

const wholeUsd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** Hover: the card's border brightens (Danger cards keep their rose, lighter). */
const HOVER_BORDER = { red: "hover:border-[#f0bcbc]", amber: "hover:border-petal/35", green: "hover:border-petal/35" } as const;

/**
 * A position on the wallet page (and the Start page spotlight). With a wallet, the whole card opens
 * the live Position view (a stretched link under the content), and so do the "Open live chart"
 * button (the first action) and the chart icon in the top-right corner; the other buttons sit above
 * the stretched link.
 */
export function PositionCard({
  p,
  wallet,
  shieldMissingReason = "The order book was unavailable just now; it will appear on the next refresh.",
}: {
  p: AspisPosition;
  /** Owner of the position; enables the reduce preview and the Position view link. */
  wallet?: string;
  shieldMissingReason?: string;
}) {
  const v = VERDICT[p.light];
  const vt = verdict(p);
  const burst = p.side === "long" ? "sell" : "buy";
  const live = wallet ? `/w/${encodeURIComponent(wallet)}/${encodeURIComponent(p.id)}` : null;

  return (
    <article
      className={`@container group relative rounded-[14px] border bg-surface p-5 transition sm:p-6 ${v.border} ${
        live ? `cursor-pointer hover:bg-[#242329] ${HOVER_BORDER[p.light]}` : ""
      }`}
    >
      {live && (
        <>
          <Link href={live} className="absolute inset-0 rounded-[14px]" aria-label={`Open the live view of ${p.symbol} ${p.side}: ${vt.text}`} />
          <Link
            href={live}
            aria-label={`Open the live chart of ${p.symbol} ${p.side}`}
            title="Open live chart"
            className="absolute right-2 top-2 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full text-muted transition hover:bg-raised hover:text-filigree group-hover:text-petal sm:right-3 sm:top-3"
          >
            <ChartIcon size={18} />
          </Link>
        </>
      )}

      {/* Two columns inside when the card is wide (a Danger card spanning the grid), same order */}
      <div className="@min-[760px]:grid @min-[760px]:grid-cols-2 @min-[760px]:gap-x-10">
        <div className="min-w-0">
          {/* Verdict */}
          <header className={live ? "pr-9" : undefined}>
            <h2 className="flex items-baseline gap-2.5 font-display text-[30px] italic leading-[1.1] text-petal sm:text-[34px]">
              <StatusShape light={p.light} size={14} className="translate-y-[-3px]" />
              <span>
                <span className={v.text}>{vt.word}</span>
                {vt.rest}
              </span>
            </h2>
            <p className="mt-1.5 text-[14px] text-muted">
              {p.symbol} {p.side} · {p.isolated ? "isolated" : "cross"} · {wholeUsd(p.notionalUsd)}
            </p>
          </header>

          {/* Last hour + distance */}
          <div className="mt-5 flex items-end gap-4">
            <div className="min-w-0 flex-1">
              {p.spark && p.spark.length > 1 ? (
                <Sparkline values={p.spark} />
              ) : (
                <p className="text-[13px] text-muted">No price history on this card.</p>
              )}
              <p className="mt-1 text-[12px] text-muted">Last hour · now {price(p.markPrice)}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-[22px] font-bold leading-none tabular-nums text-petal">
                {p.distanceToLiqPct != null && p.liqPrice != null ? distanceText(p.distanceToLiqPct) : "—"}
              </p>
              <p className="mt-1 text-[12.5px] text-muted">
                {p.liqPrice != null ? `to liquidation at ${price(p.liqPrice)}` : "no liquidation price"}
              </p>
            </div>
          </div>

          {/* Shield in $ and × */}
          <p className="mt-4 rounded-[10px] bg-raised px-4 py-3 text-[15px] leading-snug text-petal">
            {isShieldMissing(p) ? (
              <span className="text-muted">Shield not computed. {shieldMissingReason}</span>
            ) : p.liqPrice == null ? (
              <>No price can liquidate this position right now.</>
            ) : p.shield.usdToLiq != null ? (
              <>
                <span
                  className="inline-block h-2.5 w-2.5 -translate-y-px rounded-[2px] bg-filigree align-middle"
                  aria-hidden="true"
                />{" "}
                Shield{" "}
                <span className="font-bold tabular-nums">
                  {lowerBoundMark(p.shield)}
                  {usdCompact(p.shield.usdToLiq)}
                </span>
                {p.shield.ratio != null && (
                  <>
                    {" "}
                    ·{" "}
                    <span className="font-bold tabular-nums">
                      {lowerBoundMark(p.shield)}
                      {p.shield.ratio >= 10 ? Math.round(p.shield.ratio) : p.shield.ratio.toFixed(1)}×
                    </span>{" "}
                    today&apos;s biggest one-minute {burst}
                  </>
                )}
                {bookEndsNote(p) && <span className="mt-1 block text-[13px] text-muted">{bookEndsNote(p)}</span>}
              </>
            ) : (
              <span className="text-muted">No visible {p.side === "long" ? "bids" : "asks"} on Phoenix right now.</span>
            )}
          </p>
        </div>
        <div className="min-w-0">
          {/* Facts */}
          <dl className="mt-5 grid grid-cols-3 gap-3 border-t border-line pt-4 text-[13px] leading-snug @min-[760px]:mt-1 @min-[760px]:border-t-0 @min-[760px]:pt-0">
            <Fact
              label="Close now costs"
              value={p.exit.slippageUsd != null ? usdExact(Math.abs(p.exit.slippageUsd)) : "—"}
            />
            <Fact
              label={p.funding.usdPerDay != null && p.funding.usdPerDay > 0 ? "Funding: you earn" : "Funding: you pay"}
              value={p.funding.usdPerDay != null ? `${usdExact(Math.abs(p.funding.usdPerDay))}/day` : "—"}
            />
            <Fact
              label="Unrealized"
              value={p.uPnlUsd != null ? `${p.uPnlUsd > 0 ? "+" : ""}${usdExact(p.uPnlUsd)}` : "—"}
            />
          </dl>

          {p.liqPrice != null && <p className="mt-4 text-[14px] leading-relaxed text-muted">{p.explanation}</p>}

          {/* Actions sit above the card link */}
          <div className="relative z-10 mt-5 grid grid-cols-2 items-center gap-3 px-1 sm:flex sm:flex-wrap sm:gap-x-4">
            {wallet && live ? (
              <>
                <Link href={live} className={slant("gold", "card", "col-span-2 sm:basis-full")}>
                  <SlantLabel>
                    <ChartIcon size={17} /> Open live chart
                  </SlantLabel>
                </Link>
                <ReduceActions wallet={wallet} p={p} />
              </>
            ) : (
              <>
                <button type="button" disabled className={slant("gold", "card")}>
                  <SlantLabel>Reduce 25%</SlantLabel>
                </button>
                <button type="button" disabled className={slant("outline", "card")}>
                  <SlantLabel>Reduce 50%</SlantLabel>
                </button>
              </>
            )}
            <a
              href={p.actions.solflareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="col-span-2 inline-flex h-11 items-center justify-center gap-1.5 text-[14px] font-semibold text-petal underline decoration-petal/30 underline-offset-4 transition hover:decoration-petal sm:ml-2 sm:justify-start"
            >
              Open in Solflare <ExternalIcon size={14} />
            </a>
          </div>
        </div>
      </div>
    </article>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${30 - ((v - min) / span) * 28}`).join(" ");
  return (
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" className="block h-10 w-full" aria-hidden="true">
      <polyline
        points={pts}
        fill="none"
        stroke="var(--steel)"
        strokeWidth={1.75}
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col justify-between">
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 text-[15px] font-semibold tabular-nums text-petal">{value}</dd>
    </div>
  );
}
