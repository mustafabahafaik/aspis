import type { AspisPosition } from "@/types/aspis";
import { usdExact } from "@/lib/format";
import { ReduceActions } from "./ReduceActions";
import { ShieldWallChart, WallSentences } from "./ShieldWall";
import { slant, SlantLabel } from "./Slant";
import { StatusShape, VERDICT } from "./Status";
import { ExternalIcon } from "./icons";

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
  if (d >= 1000) return "more than 999%";
  if (d >= 100) return `${Math.round(d)}%`;
  return `${d.toFixed(1)}%`;
}

const wholeUsd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export function PositionCard({
  p,
  wallet,
  shieldMissingReason = "The order book was unavailable just now; the shield will appear on the next refresh.",
}: {
  p: AspisPosition;
  /** Owner of the position; enables the reduce preview. */
  wallet?: string;
  shieldMissingReason?: string;
}) {
  const v = VERDICT[p.light];
  const shieldMissing = isShieldMissing(p);
  const verdict =
    p.liqPrice == null || p.distanceToLiqPct == null
      ? `${v.word} — no liquidation price`
      : `${v.word} — ${distanceText(p.distanceToLiqPct)} from liquidation`;

  return (
    <article
      className={`rounded-[14px] border bg-surface p-5 sm:p-6 ${v.border}`}
      aria-label={`${p.symbol} ${p.side}: ${verdict}`}
    >
      {/* 1. Verdict */}
      <header>
        <h2 className="flex items-baseline gap-2.5 font-display text-[30px] italic leading-[1.1] text-petal sm:text-[34px]">
          <StatusShape light={p.light} size={14} className="translate-y-[-3px]" />
          <span>
            <span className={v.text}>{v.word}</span>
            {verdict.slice(v.word.length)}
          </span>
        </h2>
        <p className="mt-1.5 text-[14px] text-muted">
          {p.symbol} {p.side} · {p.isolated ? "isolated" : "cross"} · {wholeUsd(p.notionalUsd)}
        </p>
      </header>

      {/* 2. Shield wall */}
      <section className="mt-6" aria-label="Shield wall">
        {shieldMissing && p.liqPrice != null ? (
          <p className="rounded-[10px] border border-dashed border-line px-4 py-6 text-center text-[14px] text-muted">
            Shield not computed. {shieldMissingReason}
          </p>
        ) : (
          <>
            <ShieldWallChart p={p} />
            <WallSentences p={p} />
          </>
        )}
      </section>

      {/* 3. Three quiet facts */}
      <dl className="mt-5 grid grid-cols-3 gap-3 border-t border-line pt-4 text-[13px] leading-snug">
        <Fact label="Close now costs" value={p.exit.slippageUsd != null ? usdExact(Math.abs(p.exit.slippageUsd)) : "—"} />
        <Fact
          label={p.funding.usdPerDay != null && p.funding.usdPerDay > 0 ? "Funding: you earn" : "Funding: you pay"}
          value={p.funding.usdPerDay != null ? `${usdExact(Math.abs(p.funding.usdPerDay))}/day` : "—"}
        />
        <Fact label="Unrealized" value={p.uPnlUsd != null ? `${p.uPnlUsd > 0 ? "+" : ""}${usdExact(p.uPnlUsd)}` : "—"} />
      </dl>

      {/* 4. Explanation (the gold band already says it when there is no liquidation price) */}
      {p.liqPrice != null && <p className="mt-4 text-[14px] leading-relaxed text-muted">{p.explanation}</p>}

      {/* 5. Actions */}
      <div className="mt-5 grid grid-cols-2 items-center gap-3 px-1 sm:flex sm:flex-wrap sm:gap-x-4">
        {wallet ? (
          <ReduceActions wallet={wallet} p={p} />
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
    </article>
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
