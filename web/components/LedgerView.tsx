"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { HorizonOutcome, PublicLedger, PublicLedgerEvent, Rate, StatusOutcome } from "@/lib/ledger";
import { ExternalIcon } from "./icons";
import { StatusShape, StatusTag, VERDICT } from "./Status";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "";
const REFRESH_MS = 60_000;
const PAGE = 50;
const MIN_N = 5;
const MINUS = "−";

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: PublicLedger };

type Filter = "all" | "red" | "liquidated";

class LedgerError extends Error {}

async function fetchLedger(signal: AbortSignal): Promise<PublicLedger> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/ledger`, { cache: "no-store", signal });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new LedgerError("Network error. Check your connection and try again.");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new LedgerError(body?.message ?? "The ledger is temporarily unavailable. Try again in a minute.");
  }
  return (await res.json()) as PublicLedger;
}

export function LedgerView() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [filter, setFilter] = useState<Filter>("all");
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      fetchLedger(controller.signal).then(
        (data) => setState({ status: "ready", data }),
        (err: Error) => {
          if (controller.signal.aborted) return;
          // keep showing the last good copy if a background refresh fails
          setState((s) =>
            s.status === "ready"
              ? s
              : {
                  status: "error",
                  message: err instanceof LedgerError ? err.message : "Couldn't load the ledger. Try again in a moment.",
                },
          );
        },
      ).finally(() => {
        if (!controller.signal.aborted) timer = setTimeout(load, REFRESH_MS);
      });
    };
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);

  const filtered = useMemo(
    () =>
      (state.status === "ready" ? state.data.events : []).filter((e) =>
        filter === "red" ? e.light === "red" : filter === "liquidated" ? e.outcome.status?.liquidatedWithin1h : true,
      ),
    [state, filter],
  );

  if (state.status === "loading") return <LedgerSkeleton />;
  if (state.status === "error") {
    return (
      <div className="mt-6 rounded-[14px] border border-line bg-surface p-6 text-center">
        <p className="font-display text-[26px] italic leading-tight text-petal">The ledger didn&apos;t load</p>
        <p className="mt-2 text-[15px] text-muted">{state.message} It retries on its own every minute.</p>
      </div>
    );
  }

  const { data } = state;
  const counts: Record<Filter, number> = {
    all: data.events.length,
    red: data.stats.byLight.red,
    liquidated: data.events.filter((e) => e.outcome.status?.liquidatedWithin1h).length,
  };

  return (
    // desktop: stats and filters in a sticky left column, the timeline on the right
    <div className="lg:mt-6 lg:grid lg:grid-cols-[360px_minmax(0,1fr)] lg:items-start lg:gap-10">
      <div className="lg:sticky lg:top-6">
      <p className="mt-3 text-[13px] text-muted lg:mt-0">
        Updated {timeLabel(data.generatedAt)} · outcomes resolve every 5 minutes
      </p>
      {data.stale && (
        <p role="status" className="mt-2 rounded-[10px] border border-amber/40 px-3 py-2 text-[13px] text-amber">
          The ledger source is temporarily unreachable; showing the last copy we have.
        </p>
      )}
      <Stats data={data} />

      <div role="group" aria-label="Filter events" className="mt-8 flex flex-wrap gap-2">
        {(
          [
            ["all", "All"],
            ["red", "Danger only"],
            ["liquidated", "Liquidated"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => {
              setFilter(key);
              setShown(PAGE);
            }}
            className={`inline-flex h-11 items-center gap-1.5 rounded-full border px-4 text-[14px] transition ${
              filter === key
                ? "border-filigree/70 bg-filigree/10 text-petal"
                : "border-line bg-surface text-muted hover:text-petal"
            }`}
          >
            {label} <span className="tabular-nums text-muted">{counts[key]}</span>
          </button>
        ))}
      </div>
      </div>

      <div className="min-w-0">
      <ol className="mt-4 space-y-3 lg:mt-0 xl:hidden">
        {filtered.slice(0, shown).map((e) => (
          <EventCard key={e.id} e={e} />
        ))}
      </ol>
      {filtered.length > 0 && <EventTable events={filtered.slice(0, shown)} />}
      {!filtered.length && (
        <p className="mt-4 rounded-[14px] border border-line bg-surface p-5 text-[15px] text-muted">
          {filter === "liquidated"
            ? "No liquidations among the alerted positions so far."
            : "No alerts here yet. They appear as the Telegram bot and the radar raise them."}
        </p>
      )}
      {filtered.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE)}
          className="mt-3 h-11 w-full rounded-[10px] border border-line bg-surface text-[14px] text-petal hover:border-filigree/60"
        >
          Show {Math.min(PAGE, filtered.length - shown)} more
        </button>
      )}

      {data.method.length > 0 && (
        <details className="mt-8 rounded-[14px] border border-line bg-surface p-4 text-[14px] text-muted">
          <summary className="flex min-h-11 cursor-pointer items-center text-petal">How outcomes are computed</summary>
          <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed">
            {data.method.map((m) => (
              <li key={m}>{m}</li>
            ))}
            <li>
              Header percentages count Danger events only; an event enters a percentage once its outcome is resolved.
              “Moved further toward liquidation” means the mark price 1 hour after the alert was on the
              liquidation side of the price at the alert. Positions whose status is unknown are left out of the
              liquidation rate.
            </li>
          </ul>
        </details>
      )}
      </div>
    </div>
  );
}

// ---------- wide timeline (≥ 1280 px): one aligned row per event, raw numbers on demand ----------

const TABLE_COLS =
  "grid grid-cols-[minmax(112px,1.15fr)_70px_minmax(132px,1.4fr)_92px_minmax(78px,0.8fr)_minmax(84px,0.9fr)_minmax(84px,0.9fr)_minmax(118px,1.2fr)] items-center gap-x-3";

function EventTable({ events }: { events: PublicLedgerEvent[] }) {
  return (
    <div className="hidden overflow-hidden rounded-[14px] border border-line bg-surface xl:block">
      <div aria-hidden="true" className={`${TABLE_COLS} border-b border-line px-4 py-2.5 text-[12px] font-semibold text-muted`}>
        <span>Time (UTC)</span>
        <span>Source</span>
        <span>Market · side</span>
        <span>Verdict</span>
        <span className="text-right">At alert</span>
        <span className="text-right">+15 min</span>
        <span className="text-right">+1 h</span>
        <span>Outcome</span>
      </div>
      <ol aria-label="Alerts and outcomes">
        {events.map((e) => (
          <EventRow key={e.id} e={e} />
        ))}
      </ol>
    </div>
  );
}

function EventRow({ e }: { e: PublicLedgerEvent }) {
  const closest = e.outcome.h1?.minDistanceToLiqPct ?? e.outcome.m15?.minDistanceToLiqPct ?? null;
  const horizon = (h: HorizonOutcome | null) =>
    h ? (
      <span className={h.adverseMovePct > 0 ? "text-amber" : "text-petal"}>{signed(h.adverseMovePct)}</span>
    ) : (
      <span className="text-muted">pending</span>
    );
  return (
    <li className="border-b border-line/70 last:border-b-0">
    <details className="group">
      <summary
        className={`${TABLE_COLS} min-h-12 cursor-pointer list-none px-4 py-2 text-[13.5px] tabular-nums transition hover:bg-raised/40 [&::-webkit-details-marker]:hidden`}
      >
        <span className="text-muted">
          <time dateTime={e.ts}>{timeLabel(e.ts).replace(" UTC", "")}</time>
        </span>
        <span className="text-muted">
          {e.source === "telegram" ? "Telegram" : "Radar"}
        </span>
        <span className="min-w-0 truncate">
          <span className="font-semibold text-petal">
            {e.symbol} {e.side}
          </span>{" "}
          <span className="font-mono text-[12px] text-muted">{e.wallet}</span>
        </span>
        <span>
          <StatusTag light={e.light} />
        </span>
        <span className="text-right text-petal">
          <span className="sr-only">Distance at alert: </span>
          {e.distanceToLiqPct !== null ? fmtPct(e.distanceToLiqPct, 2) : e.trigger === "liquidated" ? "liq." : "—"}
        </span>
        <span className="text-right">
          <span className="sr-only">Adverse move after 15 min: </span>
          {horizon(e.outcome.m15)}
        </span>
        <span className="text-right">
          <span className="sr-only">after 1 h: </span>
          {horizon(e.outcome.h1)}
        </span>
        <span className="flex items-center justify-between gap-2">
          <StatusChip e={e} />
          <span aria-hidden="true" className="text-muted transition group-open:rotate-180">
            ▾
          </span>
        </span>
      </summary>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-8 px-4 pb-4 pt-1 text-[13px] text-muted">
        <dl className="grid max-w-[640px] grid-cols-[auto_1fr] gap-x-3 gap-y-1 tabular-nums">
          <dt>Mark at alert</dt>
          <dd className="text-petal">{fmtPrice(e.markPrice)}</dd>
          <dt>Liquidation price</dt>
          <dd className="text-petal">{fmtPrice(e.liqPrice)}</dd>
          {e.level !== null && (
            <>
              <dt>Crossed</dt>
              <dd className="text-petal">{e.level}%</dd>
            </>
          )}
          {closest !== null && (
            <>
              <dt>Closest</dt>
              <dd className={closest <= 0 ? "text-rose" : "text-petal"}>
                {closest <= 0 ? "reached the liquidation price" : `${fmtPct(closest)} from liquidation`}
              </dd>
            </>
          )}
          {e.outcome.m15 && <HorizonRows label="+15m" h={e.outcome.m15} />}
          {e.outcome.h1 && <HorizonRows label="+1h" h={e.outcome.h1} />}
          {e.outcome.status && (
            <>
              <dt>Status</dt>
              <dd className="text-petal">{statusText(e.outcome.status)}</dd>
            </>
          )}
          {e.outcome.status?.liquidation && (
            <>
              <dt>Liquidation</dt>
              <dd className="text-petal">
                {timeLabel(e.outcome.status.liquidation.at)} at {fmtPrice(e.outcome.status.liquidation.price)}
                {e.outcome.status.liquidation.positionClosed === false ? " (partial)" : ""}
              </dd>
            </>
          )}
        </dl>
        {e.proof && (
          <a
            href={`https://explorer.solana.com/tx/${e.proof.signature}?cluster=devnet`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-11 items-start gap-1 self-start text-[13px] font-semibold text-steel underline decoration-steel/40 underline-offset-4 hover:decoration-steel"
          >
            Verified on-chain (Solana devnet) <ExternalIcon size={12} />
          </a>
        )}
      </div>
    </details>
    </li>
  );
}

// ---------- header stats ----------

function Stats({ data }: { data: PublicLedger }) {
  const s = data.stats;
  const moved = s.redMovedTowardLiq;
  const liq = s.redLiquidated;
  return (
    <section aria-label="Summary" className="mt-5 rounded-[14px] border border-line bg-surface p-5 sm:p-6">
      <p className="font-display text-[34px] italic leading-tight text-petal">
        {s.total} alert{s.total === 1 ? "" : "s"} recorded
      </p>
      <p className="mt-1 text-[14px] text-muted">
        {s.bySource.telegram} from the Telegram bot, {s.bySource.radar} from the radar.
      </p>
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[14px] text-petal">
        {(["red", "amber", "green"] as const).map((l) => (
          <li key={l} className="flex items-center gap-1.5">
            <StatusShape light={l} size={10} />
            <span className="tabular-nums">{s.byLight[l]}</span>
            <span className="text-muted">{VERDICT[l].word}</span>
          </li>
        ))}
      </ul>
      <div className="mt-5 space-y-3 border-t border-line pt-4 text-[15px] leading-relaxed text-petal">
        <p>
          {moved.n < MIN_N ? (
            <>
              Too early to say how often Danger alerts kept moving toward liquidation{" "}
              <span className="tabular-nums text-muted">(n = {moved.n})</span>.
            </>
          ) : (
            <>
              <strong className="font-bold tabular-nums">{rate(moved)}</strong> of Danger alerts moved further toward
              liquidation within an hour <span className="tabular-nums text-muted">({moved.hits} of n = {moved.n})</span>.
            </>
          )}
        </p>
        <p>
          {liq.n < MIN_N ? (
            <>
              Too early to say how many Danger alerts ended in liquidation{" "}
              <span className="tabular-nums text-muted">(n = {liq.n})</span>.
            </>
          ) : (
            <>
              <strong className="font-bold tabular-nums">{rate(liq)}</strong> of Danger alerts were liquidated within an
              hour <span className="tabular-nums text-muted">({liq.hits} of n = {liq.n})</span>.
            </>
          )}
        </p>
      </div>
    </section>
  );
}

const rate = (r: Rate) => `${Math.round((r.hits / r.n) * 100)}%`;

// ---------- timeline ----------

function EventCard({ e }: { e: PublicLedgerEvent }) {
  const closest = e.outcome.h1?.minDistanceToLiqPct ?? e.outcome.m15?.minDistanceToLiqPct ?? null;
  return (
    <li className="rounded-[14px] border border-line bg-surface p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 text-[13px] text-muted">
        <StatusTag light={e.light} />
        <span>
          <time dateTime={e.ts} className="tabular-nums">
            {timeLabel(e.ts)}
          </time>{" "}
          · {e.source === "telegram" ? "Telegram" : "Radar"}
        </span>
      </div>
      <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-[16px] font-semibold text-petal">
        {e.symbol} {e.side}
        <span className="font-mono text-[13px] font-normal text-muted">{e.wallet}</span>
      </p>
      <p className="mt-0.5 text-[14px] text-muted">
        {e.distanceToLiqPct !== null ? (
          <>
            <span className="font-semibold tabular-nums text-petal">{fmtPct(e.distanceToLiqPct, 2)}</span> from
            liquidation at the alert
          </>
        ) : e.trigger === "liquidated" ? (
          "Liquidation alert"
        ) : (
          "Distance not recorded"
        )}
        {e.level !== null && <> · crossed {e.level}%</>}
      </p>

      <div className="mt-3 flex flex-wrap gap-1.5">
        <HorizonChip label="After 15 min" h={e.outcome.m15} />
        <HorizonChip label="After 1 h" h={e.outcome.h1} />
        <StatusChip e={e} />
        {closest !== null && (
          <Chip tone={closest <= 0 ? "bad" : "plain"}>
            Closest: {closest <= 0 ? "reached the liquidation price" : `${fmtPct(closest)} from liquidation`}
          </Chip>
        )}
      </div>
      {e.outcome.status?.liqPrintedNearby && (
        <p className="mt-2 text-[13px] text-muted">{nearbyText(e.outcome.status.liqPrintedNearby)}</p>
      )}

      <details className="mt-2 text-[13px] text-muted">
        <summary className="flex min-h-11 cursor-pointer select-none items-center hover:text-petal">Raw numbers</summary>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 tabular-nums">
          <dt>Mark at alert</dt>
          <dd className="text-petal">{fmtPrice(e.markPrice)}</dd>
          <dt>Liquidation price</dt>
          <dd className="text-petal">{fmtPrice(e.liqPrice)}</dd>
          {e.outcome.m15 && <HorizonRows label="+15m" h={e.outcome.m15} />}
          {e.outcome.h1 && <HorizonRows label="+1h" h={e.outcome.h1} />}
          {e.outcome.status && (
            <>
              <dt>Status</dt>
              <dd className="text-petal">{statusText(e.outcome.status)}</dd>
            </>
          )}
          {e.outcome.status?.liquidation && (
            <>
              <dt>Liquidation</dt>
              <dd className="text-petal">
                {timeLabel(e.outcome.status.liquidation.at)} at {fmtPrice(e.outcome.status.liquidation.price)}
                {e.outcome.status.liquidation.positionClosed === false ? " (partial)" : ""}
              </dd>
            </>
          )}
        </dl>
      </details>

      {e.proof && (
        <a
          href={`https://explorer.solana.com/tx/${e.proof.signature}?cluster=devnet`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-11 items-center gap-1 text-[13px] font-semibold text-steel underline decoration-steel/40 underline-offset-4 hover:decoration-steel"
        >
          Verified on-chain (Solana devnet) <ExternalIcon size={12} />
        </a>
      )}
    </li>
  );
}

function HorizonRows({ label, h }: { label: string; h: HorizonOutcome }) {
  return (
    <>
      <dt>Price {label}</dt>
      <dd className="text-petal">
        {fmtPrice(h.price)} {h.priceSource === "recorded" ? "(recorded feed)" : "(1m candle)"}
      </dd>
      <dt>Worst by {label}</dt>
      <dd className="text-petal">
        {fmtPrice(h.worstPrice)} ({signed(h.worstAdverseMovePct)} adverse)
      </dd>
    </>
  );
}

function HorizonChip({ label, h }: { label: string; h: HorizonOutcome | null }) {
  if (!h) return <Chip tone="pending">{label}: pending</Chip>;
  return (
    <Chip tone={h.adverseMovePct > 0 ? "warn" : "plain"}>
      {label}: {signed(h.adverseMovePct)} adverse
    </Chip>
  );
}

/** "Closed. A liquidation printed on this market at …, but Phoenix doesn't list it for this wallet." */
const nearbyText = (n: NonNullable<StatusOutcome["liqPrintedNearby"]>) =>
  `Closed. A liquidation printed on this market at ${timeLabel(n.at)}, but Phoenix doesn't list it for this wallet.`;

const statusText = (s: StatusOutcome) => (s.liqPrintedNearby ? nearbyText(s.liqPrintedNearby) : s.evidence);

function StatusChip({ e }: { e: PublicLedgerEvent }) {
  const s = e.outcome.status;
  if (!s) return <Chip tone="pending">Outcome: pending</Chip>;
  // only confirmed liquidations (Phoenix's liquidation history, or a fill naming the trader) reach here
  if (s.status === "liquidated")
    return <Chip tone="bad">{s.liquidation?.positionClosed === false ? "Partly liquidated" : "Liquidated"}</Chip>;
  if (s.status === "closed")
    return s.liqPrintedNearby ? (
      <span title={nearbyText(s.liqPrintedNearby)}>
        <Chip tone="plain">Closed · liq. nearby</Chip>
      </span>
    ) : (
      <Chip tone="plain">Closed</Chip>
    );
  if (s.status === "open") return <Chip tone="plain">Still open</Chip>;
  return <Chip tone="pending">Open/closed unknown</Chip>;
}

type Tone = "plain" | "warn" | "bad" | "pending";
const TONE: Record<Tone, string> = {
  plain: "border-line text-petal",
  warn: "border-amber/50 text-amber",
  bad: "border-rose/60 bg-rose/10 text-rose",
  pending: "border-dashed border-line text-muted",
};

function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`rounded-full border px-2.5 py-1 text-[12.5px] tabular-nums ${TONE[tone]}`}>{children}</span>;
}

function LedgerSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading ledger" className="mt-5 space-y-3">
      <div className="h-44 animate-pulse rounded-[14px] bg-surface" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-32 animate-pulse rounded-[14px] bg-surface" />
      ))}
    </div>
  );
}

// ---------- formatting ----------

function fmtPct(n: number, digits?: number): string {
  const d = digits ?? (Math.abs(n) < 0.1 ? 2 : 1);
  return `${n < 0 ? MINUS : ""}${Math.abs(n).toFixed(d)}%`;
}

const signed = (n: number) => (n > 0 ? `+${fmtPct(n)}` : fmtPct(n));

function fmtPrice(n: number | null): string {
  if (n === null) return "—";
  const a = Math.abs(n);
  const opts: Intl.NumberFormatOptions =
    a >= 10000 ? { maximumFractionDigits: 0 } : a >= 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 };
  return `$${n.toLocaleString("en-US", opts)}`;
}

function timeLabel(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  const date = d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${date}, ${d.toISOString().slice(11, 16)} UTC`;
}
