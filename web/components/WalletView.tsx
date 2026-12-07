"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AspisPositionsResponse } from "@/types/aspis";
import { fetchPositions, isPermanentError, sortByRisk, streamPositions } from "@/lib/api";
import { MAX_DETAILED } from "@/lib/limits";
import { isValidWallet, shortWallet } from "@/lib/format";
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
          if (!controller.signal.aborted) setTrace((t) => t && { ...t, running: false, totalMs: r.totalMs, streamed: r.streamed });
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
        else setState({ status: "error", message, permanent: isPermanentError(err) });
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

  const positions = useMemo(
    () => (state.status === "ready" ? sortByRisk(state.data.positions) : []),
    [state],
  );

  // Positions the API book-walks: the MAX_DETAILED largest by notional.
  const largestIds = useMemo(
    () =>
      new Set(
        [...positions]
          .sort((a, b) => b.notionalUsd - a.notionalUsd)
          .slice(0, MAX_DETAILED)
          .map((p) => p.id),
      ),
    [positions],
  );
  const capped = positions.length > MAX_DETAILED;

  const attention = positions.filter((p) => p.light !== "green").length;

  return (
    <div>
      <WalletBar
        wallet={wallet}
        updatedAt={state.status === "ready" ? state.fetchedAt : null}
        countdownFrom={state.status === "ready" ? attemptAt : null}
        summary={state.status === "ready" ? summaryText(positions.length, attention) : null}
        refreshing={refreshing}
        refreshError={refreshError}
        failed={state.status === "error"}
        onRefresh={state.status === "ready" ? refresh : undefined}
      />

      <div className="mt-6 space-y-5">
        {state.status !== "error" && trace && <PipelineTrace wallet={wallet} trace={trace} />}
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
                  <p className="text-[13px] text-muted">
                    The shield is computed for the {MAX_DETAILED} largest positions.
                  </p>
                )}
                {positions.map((p) => (
                  <PositionCard
                    key={p.id}
                    p={p}
                    wallet={wallet}
                    shieldMissingReason={
                      capped && !largestIds.has(p.id)
                        ? `Aspis computes it for the ${MAX_DETAILED} largest positions.`
                        : undefined
                    }
                  />
                ))}
              </>
            )}

            {state.data.warnings.length > 0 && <Notes warnings={state.data.warnings} />}
          </>
        )}
      </div>
    </div>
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
}: {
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
        <h1 className="font-mono text-[17px] text-petal" title={wallet}>
          {shortWallet(wallet)}
        </h1>
        <button
          type="button"
          onClick={copy}
          className="grid h-11 w-11 place-items-center rounded-lg text-muted transition hover:text-petal"
          aria-label={copied ? "Copied" : "Copy wallet address"}
        >
          {copied ? <CheckIcon size={16} className="text-moss" /> : <CopyIcon size={16} />}
        </button>
      </div>

      <p className="font-display text-[34px] italic leading-tight text-petal sm:text-[40px]">
        {summary ?? (failed ? "Positions unavailable" : "Reading positions…")}
      </p>

      <div className="mt-1 flex items-center gap-2 text-[13px] text-muted">
        <span aria-live="off" className="tabular-nums">
          {updated}
        </span>
        <span aria-hidden="true">·</span>
        <span className={refreshError ? "text-amber" : ""}>
          {refreshError ? "Last refresh failed, retrying" : "refreshes every 15 s"}
        </span>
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
