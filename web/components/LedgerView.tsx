"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { HorizonOutcome, PublicLedger, PublicLedgerEvent, Rate } from "@/lib/ledger";
import type { Light } from "@/types/aspis";
import { AlertIcon, ExternalIcon } from "./icons";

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
      <div className="mt-6 rounded-2xl border border-slate-800 bg-slate-900/60 p-6 text-center">
        <AlertIcon size={20} className="mx-auto text-slate-400" />
        <p className="mt-3 text-[15px] text-slate-300">{state.message}</p>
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
    <>
      <p className="mt-2 text-xs text-slate-500">
        Updated {timeLabel(data.generatedAt)} · resolver runs every 5 minutes
      </p>
      {data.stale && (
        <p role="status" className="mt-2 rounded-lg border border-amber-400/30 px-3 py-2 text-xs text-amber-200">
          The ledger source is temporarily unreachable; showing the last copy we have.
        </p>
      )}
      <Stats data={data} />

      <div role="group" aria-label="Filter events" className="mt-6 flex gap-2">
        {(
          [
            ["all", "All"],
            ["red", "Red only"],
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
            className={`rounded-full border px-3 py-1.5 text-sm transition ${
              filter === key
                ? "border-sky-400/60 bg-sky-400/10 text-sky-200"
                : "border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200"
            }`}
          >
            {label} <span className="tabular-nums text-slate-500">{counts[key]}</span>
          </button>
        ))}
      </div>

      <ol className="mt-4 space-y-3">
        {filtered.slice(0, shown).map((e) => (
          <EventCard key={e.id} e={e} />
        ))}
      </ol>
      {!filtered.length && (
        <p className="mt-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 text-sm text-slate-400">
          {filter === "liquidated" ? "No liquidations among the alerted positions so far." : "No events here yet."}
        </p>
      )}
      {filtered.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE)}
          className="mt-3 w-full rounded-xl border border-slate-800 bg-slate-900/60 py-2.5 text-sm text-slate-300 hover:text-slate-100"
        >
          Show {Math.min(PAGE, filtered.length - shown)} more
        </button>
      )}

      {data.method.length > 0 && (
        <details className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/40 p-4 text-sm text-slate-400">
          <summary className="cursor-pointer text-slate-300">How outcomes are computed</summary>
          <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed">
            {data.method.map((m) => (
              <li key={m}>{m}</li>
            ))}
            <li>
              Header percentages count red events only; an event enters a percentage once its outcome is resolved.
              “Moved further toward liquidation” means the mark price 1 hour after the alert was on the
              liquidation side of the price at the alert. Positions whose status is unknown are left out of the
              liquidation rate.
            </li>
          </ul>
        </details>
      )}
    </>
  );
}

// ---------- header stats ----------

function Stats({ data }: { data: PublicLedger }) {
  const s = data.stats;
  return (
    <section aria-label="Summary" className="mt-5 rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <p className="text-3xl font-semibold tabular-nums text-slate-50">{s.total}</p>
          <p className="text-sm text-slate-400">events recorded</p>
        </div>
        <p className="text-right text-xs leading-relaxed text-slate-500">
          Telegram <span className="tabular-nums text-slate-300">{s.bySource.telegram}</span>
          <br />
          Radar <span className="tabular-nums text-slate-300">{s.bySource.radar}</span>
        </p>
      </div>
      <div className="mt-4 flex gap-4 text-sm text-slate-300">
        {(["red", "amber", "green"] as const).map((l) => (
          <span key={l} className="flex items-center gap-1.5">
            <Dot light={l} />
            <span className="tabular-nums">{s.byLight[l]}</span>
            <span className="text-slate-500">{l}</span>
          </span>
        ))}
      </div>
      <div className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-800 pt-4">
        <RateStat label="Red events that moved further toward liquidation within 1 h" rate={s.redMovedTowardLiq} />
        <RateStat label="Red events liquidated within 1 h" rate={s.redLiquidated} />
      </div>
    </section>
  );
}

function RateStat({ label, rate }: { label: string; rate: Rate }) {
  const early = rate.n < MIN_N;
  return (
    <div>
      {early ? (
        <p className="text-sm font-medium text-slate-300">
          Too early to tell <span className="tabular-nums text-slate-500">(n = {rate.n})</span>
        </p>
      ) : (
        <p className="text-xl font-semibold tabular-nums text-slate-50">
          {Math.round((rate.hits / rate.n) * 100)}%{" "}
          <span className="text-sm font-normal text-slate-500">
            ({rate.hits} of n = {rate.n})
          </span>
        </p>
      )}
      <p className="mt-1 text-xs leading-snug text-slate-400">{label}</p>
    </div>
  );
}

// ---------- timeline ----------

const LIGHT_DOT: Record<Light, string> = { red: "bg-red-500", amber: "bg-amber-400", green: "bg-emerald-500" };

function Dot({ light }: { light: Light }) {
  return <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${LIGHT_DOT[light]}`} />;
}

function EventCard({ e }: { e: PublicLedgerEvent }) {
  const closest = e.outcome.h1?.minDistanceToLiqPct ?? e.outcome.m15?.minDistanceToLiqPct ?? null;
  return (
    <li className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
        <time dateTime={e.ts} className="tabular-nums">
          {timeLabel(e.ts)}
        </time>
        <span
          className={`rounded-full px-2 py-0.5 font-medium ${
            e.source === "telegram" ? "bg-sky-400/10 text-sky-300" : "bg-slate-800 text-slate-300"
          }`}
        >
          {e.source === "telegram" ? "Telegram" : "Radar"}
        </span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <Dot light={e.light} />
        <span className="sr-only">{e.light} light</span>
        <p className="text-[15px] font-medium text-slate-100">
          {e.symbol} {e.side}
        </p>
        <span className="font-mono text-xs text-slate-500">{e.wallet}</span>
      </div>
      <p className="mt-1 text-sm text-slate-400">
        {e.distanceToLiqPct !== null ? (
          <>
            <span className="tabular-nums text-slate-200">{fmtPct(e.distanceToLiqPct, 2)}</span> from liquidation at
            alert
          </>
        ) : e.trigger === "liquidated" ? (
          "Liquidation alert"
        ) : (
          "Distance not recorded"
        )}
        {e.level !== null && <span className="text-slate-500"> · crossed {e.level}%</span>}
      </p>

      <div className="mt-3 flex flex-wrap gap-1.5">
        <HorizonChip label="+15m" h={e.outcome.m15} />
        <HorizonChip label="+1h" h={e.outcome.h1} />
        <StatusChip e={e} />
        {closest !== null && (
          <Chip tone={closest <= 0 ? "bad" : "plain"}>
            Closest: {closest <= 0 ? "reached liq. price" : `${fmtPct(closest)} from liquidation`}
          </Chip>
        )}
      </div>

      <details className="mt-3 text-xs text-slate-500">
        <summary className="cursor-pointer select-none hover:text-slate-300">Raw numbers</summary>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 tabular-nums">
          <dt>Mark at alert</dt>
          <dd className="text-slate-300">{fmtPrice(e.markPrice)}</dd>
          <dt>Liquidation price</dt>
          <dd className="text-slate-300">{fmtPrice(e.liqPrice)}</dd>
          {e.outcome.m15 && <HorizonRows label="+15m" h={e.outcome.m15} />}
          {e.outcome.h1 && <HorizonRows label="+1h" h={e.outcome.h1} />}
          {e.outcome.status && (
            <>
              <dt>Status</dt>
              <dd className="text-slate-300">{e.outcome.status.evidence}</dd>
            </>
          )}
          {e.outcome.status?.liquidation && (
            <>
              <dt>Liquidation</dt>
              <dd className="text-slate-300">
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
          className="mt-2 inline-flex items-center gap-1 text-xs text-sky-300 hover:text-sky-200"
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
      <dd className="text-slate-300">
        {fmtPrice(h.price)} {h.priceSource === "recorded" ? "(recorded feed)" : "(1m candle)"}
      </dd>
      <dt>Worst by {label}</dt>
      <dd className="text-slate-300">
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

function StatusChip({ e }: { e: PublicLedgerEvent }) {
  const s = e.outcome.status;
  if (!s) return <Chip tone="pending">Outcome: pending</Chip>;
  if (s.status === "liquidated")
    return <Chip tone="bad">{s.liquidation?.positionClosed === false ? "Partly liquidated" : "Liquidated"}</Chip>;
  if (s.status === "closed") return <Chip tone="plain">Closed</Chip>;
  if (s.status === "open") return <Chip tone="plain">Still open</Chip>;
  return <Chip tone="pending">Open/closed unknown</Chip>;
}

type Tone = "plain" | "warn" | "bad" | "pending";
const TONE: Record<Tone, string> = {
  plain: "border-slate-700/80 text-slate-300",
  warn: "border-amber-400/30 text-amber-200",
  bad: "border-red-500/40 bg-red-500/10 text-red-200",
  pending: "border-dashed border-slate-700 text-slate-500",
};

function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`rounded-lg border px-2 py-1 text-xs tabular-nums ${TONE[tone]}`}>{children}</span>;
}

function LedgerSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading ledger" className="mt-5 space-y-3">
      <div className="h-44 animate-pulse rounded-2xl bg-slate-900/80" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-32 animate-pulse rounded-2xl bg-slate-900/60" />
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
