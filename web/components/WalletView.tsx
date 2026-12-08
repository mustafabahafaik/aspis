"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AspisPosition, AspisPositionsResponse, Light } from "@/types/aspis";
import { fetchPositions, isPermanentError, sortByRisk, streamPositions } from "@/lib/api";
import { MAX_DETAILED, byClosestToLiq } from "@/lib/limits";
import { isValidWallet, shortWallet, usdExact } from "@/lib/format";
import { AgentsList } from "./live/AgentsOnline";
import { StatusShape, VERDICT } from "./Status";
import { PositionCard } from "./PositionCard";
import { PipelineTrace, emptyTrace, type TraceState } from "./PipelineTrace";
import { PositionsSkeleton } from "./PositionsSkeleton";
import { CheckIcon, CopyIcon, RefreshIcon } from "./icons";
import { slant, SlantLabel } from "./Slant";

const REFRESH_MS = 15_000;

type State =
  | { status: "loading" }
  | { status: "error"; message: string; permanent: boolean }
  | { status: "ready"; data: AspisPositionsResponse; fetchedAt: number };

export function WalletView() {
  const params = useParams<{ wallet: string }>();
  const wallet = decodeURIComponent(params.wallet ?? "").trim();

  if (!isValidWallet(wallet)) {
    return (
      <StatusPanel
        title="That doesn't look like a Solana address"
        body="Wallet addresses are base58 and 32–44 characters long. Check it, or paste another one."
        action={
          <Link href="/start" className={slant("gold")}>
            <SlantLabel>Check another wallet</SlantLabel>
          </Link>
        }
      />
    );
  }

  // Keyed by wallet: Next keeps visited routes mounted (Activity), and a
  // reused instance must never show one wallet's positions under another's address.
  return <WalletPositions key={wallet} wallet={wallet} />;
}

function WalletPositions({ wallet }: { wallet: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  // Bumping `nonce` triggers a fetch; `attemptAt` marks when the last one settled.
  const [nonce, setNonce] = useState(0);
  const [attemptAt, setAttemptAt] = useState<number | null>(null);
  const hasData = useRef(false);
  // The first load streams the pipeline (agent console); refreshes use the plain request.
  const [trace, setTrace] = useState<TraceState | null>(emptyTrace);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setNonce((n) => n + 1);
  }, []);

  // Fetch on mount, wallet change and every refresh request.
  useEffect(() => {
    const controller = new AbortController();
    const request = hasData.current
      ? fetchPositions(wallet, controller.signal)
      : streamPositions(
          wallet,
          (step) => {
            if (!controller.signal.aborted) setTrace((t) => t && { ...t, steps: [...t.steps, step] });
          },
          controller.signal,
        ).then((r) => {
          if (!controller.signal.aborted)
            setTrace(
              (t) =>
                t && {
                  ...t,
                  running: false,
                  totalMs: r.totalMs,
                  streamed: r.streamed,
                },
            );
          return r.data;
        });
    request.then(
      (data) => {
        if (controller.signal.aborted) return;
        hasData.current = true;
        setState({ status: "ready", data, fetchedAt: Date.now() });
        setRefreshError(false);
        setRefreshing(false);
        setAttemptAt(Date.now());
      },
      (err: unknown) => {
        if (controller.signal.aborted) return;
        const message = err instanceof Error ? err.message : "Something went wrong.";
        // Keep showing the last good data if a background refresh fails.
        if (hasData.current) setRefreshError(true);
        else
          setState({
            status: "error",
            message,
            permanent: isPermanentError(err),
          });
        setRefreshing(false);
        setAttemptAt(Date.now());
      },
    );
    return () => controller.abort();
  }, [wallet, nonce]);

  // Schedule the next auto-refresh 15s after the last attempt (only while the tab is visible).
  useEffect(() => {
    if (attemptAt == null || (state.status === "error" && !hasData.current)) return;
    let onVisible: (() => void) | null = null;
    const timer = setTimeout(() => {
      if (document.visibilityState === "visible") {
        refresh();
      } else {
        onVisible = () => {
          if (document.visibilityState !== "visible") return;
          document.removeEventListener("visibilitychange", onVisible!);
          refresh();
        };
        document.addEventListener("visibilitychange", onVisible);
      }
    }, REFRESH_MS);
    return () => {
      clearTimeout(timer);
      if (onVisible) document.removeEventListener("visibilitychange", onVisible);
    };
  }, [attemptAt, state.status, refresh]);

  const positions = useMemo(() => (state.status === "ready" ? sortByRisk(state.data.positions) : []), [state]);

  // Positions the API book-walks: the MAX_DETAILED closest to liquidation.
  const detailedIds = useMemo(
    () =>
      new Set(
        [...positions]
          .sort(byClosestToLiq)
          .slice(0, MAX_DETAILED)
          .map((p) => p.id),
      ),
    [positions],
  );
  const capped = positions.length > MAX_DETAILED;

  const attention = positions.filter((p) => p.light !== "green").length;
  // Danger / Watch / Safe chips in the tablet and desktop summary; phones show every card
  const [filter, setFilter] = useState<Light | null>(null);
  const shownPositions = filter ? positions.filter((p) => p.light === filter) : positions;

  const barProps = {
    wallet,
    updatedAt: state.status === "ready" ? state.fetchedAt : null,
    countdownFrom: state.status === "ready" ? attemptAt : null,
    summary: state.status === "ready" ? summaryText(positions.length, attention) : null,
    refreshing,
    refreshError,
    failed: state.status === "error",
    onRefresh: state.status === "ready" ? refresh : undefined,
  };
  const title = barProps.summary ?? (barProps.failed ? "Positions unavailable" : "Reading positions…");

  return (
    <div className="lg:grid lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start lg:gap-8">
      {/* tablet: a summary bar above the grid; desktop: a sticky sidebar */}
      <aside aria-label="Wallet summary" className="hidden md:block lg:sticky lg:top-6">
        <div className="rounded-[14px] border border-line bg-surface p-5 md:grid md:grid-cols-[minmax(0,1fr)_auto] md:gap-x-8 md:gap-y-4 lg:block">
          <WalletBar {...barProps} compact />
          <FilterChips positions={positions} filter={filter} onChange={setFilter} className="lg:mt-5" />
          <Totals positions={positions} className="md:col-span-2 lg:mt-5" />
        </div>
        {state.status !== "error" && trace && (
          <PipelineTrace wallet={wallet} trace={trace} only="done" className="mt-4" />
        )}
        <AgentsList className="mt-4 hidden lg:block" />
      </aside>

      <div className="md:mt-6 lg:mt-0">
        <div className="md:hidden">
          <WalletBar {...barProps} />
        </div>
        <div className="hidden md:block">
          <h1 className="font-display text-[40px] italic leading-tight text-petal lg:text-[44px]">{title}</h1>
          {state.status === "ready" && capped && (
            <p className="mt-1 text-[14px] text-muted">
              The shield is computed for the {MAX_DETAILED} positions closest to liquidation.
            </p>
          )}
          {filter && (
            <p className="mt-1 text-[14px] text-muted">
              Showing {VERDICT[filter].word} only ·{" "}
              <button
                type="button"
                onClick={() => setFilter(null)}
                className="inline-flex h-11 items-center font-semibold text-filigree underline decoration-filigree/40 underline-offset-4"
              >
                show all
              </button>
            </p>
          )}
        </div>

        <div className="mt-6 space-y-5">
          {state.status !== "error" && trace && (
            <>
              <PipelineTrace wallet={wallet} trace={trace} className="md:hidden" />
              <PipelineTrace wallet={wallet} trace={trace} only="live" className="hidden max-w-[720px] md:block" />
            </>
          )}
          {state.status === "loading" && !trace && <PositionsSkeleton />}

          {state.status === "error" && (
            <StatusPanel
              title={state.permanent ? "That isn't a wallet address" : "We couldn't load this wallet"}
              body={state.message}
              action={
                state.permanent ? (
                  <Link href="/start" className={slant("outline")}>
                    <SlantLabel>Check another wallet</SlantLabel>
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTrace(emptyTrace());
                      setState({ status: "loading" });
                      setNonce((n) => n + 1);
                    }}
                    className={slant("gold")}
                  >
                    <SlantLabel>
                      <RefreshIcon size={15} /> Try again
                    </SlantLabel>
                  </button>
                )
              }
            />
          )}

          {state.status === "ready" && (
            <>
              {positions.length === 0 ? (
                <StatusPanel
                  title="Nothing to guard here yet"
                  body="This wallet has no perps open on Phoenix right now. When it opens one, its shield shows up here."
                  action={
                    <Link href="/start" className={slant("outline")}>
                      <SlantLabel>Check another wallet</SlantLabel>
                    </Link>
                  }
                />
              ) : (
                <>
                  {capped && (
                    <p className="text-[13px] text-muted md:hidden">
                      The shield is computed for the {MAX_DETAILED} positions closest to liquidation.
                    </p>
                  )}
                  {/* phones: one column as before; wider: a grid, Danger cards two columns wide when there is room */}
                  <div className="space-y-5 md:grid md:grid-flow-row-dense md:grid-cols-[repeat(auto-fill,minmax(392px,1fr))] md:items-start md:gap-6 md:space-y-0">
                    {shownPositions.map((p) => (
                      <div
                        key={p.id}
                        className={
                          p.light === "red"
                            ? "min-w-0 min-[872px]:max-lg:col-span-2 min-[1256px]:col-span-2"
                            : "min-w-0"
                        }
                      >
                        <PositionCard
                          p={p}
                          wallet={wallet}
                          shieldMissingReason={
                            capped && !detailedIds.has(p.id)
                              ? `Aspis computes it for the ${MAX_DETAILED} positions closest to liquidation.`
                              : undefined
                          }
                        />
                      </div>
                    ))}
                  </div>
                </>
              )}

              {state.data.warnings.length > 0 && <Notes warnings={state.data.warnings} />}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Danger / Watch / Safe with counts; a click shows only that group, a second click clears it. */
function FilterChips({
  positions,
  filter,
  onChange,
  className = "",
}: {
  positions: AspisPosition[];
  filter: Light | null;
  onChange: (f: Light | null) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label="Show positions by status" className={`flex flex-wrap gap-1.5 lg:grid lg:grid-cols-3 ${className}`}>
      {(["red", "amber", "green"] as const).map((l) => {
        const n = positions.filter((p) => p.light === l).length;
        const on = filter === l;
        return (
          <button
            key={l}
            type="button"
            aria-pressed={on}
            disabled={n === 0 && !on}
            onClick={() => onChange(on ? null : l)}
            className={`inline-flex h-11 items-center gap-1.5 rounded-full border px-3 text-[13.5px] transition lg:justify-center lg:gap-1 lg:px-1.5 lg:text-[13px] disabled:opacity-45 ${
              on
                ? "border-filigree/70 bg-filigree/10 text-petal"
                : "border-line bg-raised/40 text-petal enabled:hover:border-filigree/50"
            }`}
          >
            <StatusShape light={l} size={10} />
            {VERDICT[l].word}
            <span className="tabular-nums text-muted">{n}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Sums across the wallet's positions: notional, unrealized PnL and funding per day. */
function Totals({ positions, className = "" }: { positions: AspisPosition[]; className?: string }) {
  const notional = positions.reduce((s, p) => s + p.notionalUsd, 0);
  const withPnl = positions.filter((p) => p.uPnlUsd != null);
  const pnl = withPnl.reduce((s, p) => s + (p.uPnlUsd ?? 0), 0);
  const withFunding = positions.filter((p) => p.funding.usdPerDay != null);
  const funding = withFunding.reduce((s, p) => s + (p.funding.usdPerDay ?? 0), 0);
  const partial = (k: number) => (k < positions.length ? ` (${k} of ${positions.length})` : "");
  const rows: { label: string; value: string; tone?: string }[] = [
    {
      label: "Total notional",
      value: positions.length ? usdExact(notional) : "—",
    },
    {
      label: `Unrealized PnL${partial(withPnl.length)}`,
      value: withPnl.length ? `${pnl > 0 ? "+" : ""}${usdExact(pnl)}` : "—",
      tone: withPnl.length ? (pnl > 0 ? "text-moss" : pnl < 0 ? "text-rose" : "") : "",
    },
    {
      label: withFunding.length
        ? `${funding > 0 ? "Funding: you earn" : "Funding: you pay"}${partial(withFunding.length)}`
        : "Funding",
      value: withFunding.length ? `${usdExact(Math.abs(funding))}/day` : "—",
    },
  ];
  return (
    <dl
      className={`grid grid-cols-3 gap-3 border-t border-line pt-4 text-[13px] leading-snug lg:grid-cols-1 lg:gap-2.5 ${className}`}
    >
      {rows.map((r) => (
        <div key={r.label} className="flex flex-col lg:flex-row lg:items-baseline lg:justify-between lg:gap-3">
          <dt className="text-muted">{r.label}</dt>
          <dd className={`mt-0.5 text-[16px] font-semibold tabular-nums lg:mt-0 ${r.tone || "text-petal"}`}>
            {r.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function summaryText(n: number, attention: number): string {
  if (n === 0) return "No open positions";
  const head = `${n} position${n === 1 ? "" : "s"}`;
  if (attention === 0) return n === 1 ? `${head} — safe` : `${head} — all safe`;
  if (n === 1) return `${head} — needs attention`;
  return `${head} — ${attention} need${attention === 1 ? "s" : ""} attention`;
}

function WalletBar({
  wallet,
  updatedAt,
  countdownFrom,
  summary,
  refreshing,
  refreshError,
  failed,
  onRefresh,
  compact = false,
}: {
  compact?: boolean;
  wallet: string;
  updatedAt: number | null;
  countdownFrom: number | null;
  summary: string | null;
  refreshing: boolean;
  refreshError: boolean;
  failed: boolean;
  onRefresh?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState<number | null>(null);

  // A live "Updated 12 s ago": tick once a second.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(wallet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  }

  const secs = updatedAt != null ? Math.max(0, Math.round(((now ?? updatedAt) - updatedAt) / 1000)) : null;
  const updated =
    secs == null ? (failed ? "Not loaded" : "Loading…") : secs < 2 ? "Updated just now" : `Updated ${secs} s ago`;

  return (
    <section aria-label="Wallet" className="relative">
      <div className="flex items-center gap-1">
        {compact ? (
          <p className="font-mono text-[17px] text-petal" title={wallet}>
            {shortWallet(wallet)}
          </p>
        ) : (
          <h1 className="font-mono text-[17px] text-petal" title={wallet}>
            {shortWallet(wallet)}
          </h1>
        )}
        <button
          type="button"
          onClick={copy}
          className="grid h-11 w-11 place-items-center rounded-lg text-muted transition hover:text-petal"
          aria-label={copied ? "Copied" : "Copy wallet address"}
        >
          {copied ? <CheckIcon size={16} className="text-moss" /> : <CopyIcon size={16} />}
        </button>
      </div>

      {!compact && (
        <p className="font-display text-[34px] italic leading-tight text-petal sm:text-[40px]">
          {summary ?? (failed ? "Positions unavailable" : "Reading positions…")}
        </p>
      )}

      <div className="mt-1 flex items-center gap-2 text-[13px] text-muted">
        <span aria-live="off" className="tabular-nums">
          {updated}
        </span>
        {/* the sidebar is narrow: there the refresh note goes under the countdown line */}
        {!(compact && !refreshError) && (
          <>
            <span aria-hidden="true">·</span>
            <span className={refreshError ? "text-amber" : ""}>
              {refreshError ? (compact ? "refresh failed, retrying" : "Last refresh failed, retrying") : "refreshes every 15 s"}
            </span>
          </>
        )}
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="-my-3 ml-auto grid h-11 w-11 place-items-center rounded-lg text-muted transition enabled:hover:text-petal"
            aria-label="Refresh now"
          >
            <RefreshIcon size={15} className={refreshing ? "animate-spin text-filigree" : ""} />
          </button>
        )}
      </div>

      {/* Countdown to the next auto-refresh */}
      {countdownFrom != null && (
        <div className="mt-3 h-px bg-line" aria-hidden="true">
          <div
            key={countdownFrom}
            className="refresh-countdown h-full bg-filigree/60"
            style={{ animationDuration: `${REFRESH_MS}ms` }}
          />
        </div>
      )}
      {compact && <p className="mt-1.5 text-[12px] text-muted">Refreshes every 15 s</p>}
    </section>
  );
}

/** API warnings, collapsed by default. */
function Notes({ warnings }: { warnings: string[] }) {
  return (
    <details className="group rounded-[12px] border border-line bg-surface text-[13px] text-muted">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-4 text-muted hover:text-petal [&::-webkit-details-marker]:hidden">
        <span>
          Notes <span className="tabular-nums">({warnings.length})</span>
        </span>
        <span aria-hidden="true" className="transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <ul className="space-y-1.5 border-t border-line px-4 py-3">
        {warnings.map((w, i) => (
          <li key={i} className="leading-snug">
            {w}
          </li>
        ))}
      </ul>
    </details>
  );
}

function StatusPanel({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="rounded-[14px] border border-line bg-surface px-5 py-8 text-center">
      <h2 className="font-display text-[28px] italic leading-tight text-petal">{title}</h2>
      <p className="mx-auto mt-2 max-w-sm text-[15px] leading-relaxed text-muted">{body}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}
