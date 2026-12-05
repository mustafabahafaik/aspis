"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AspisPositionsResponse } from "@/types/aspis";
import { fetchPositions, sortByRisk } from "@/lib/api";
import { isValidWallet, shortWallet } from "@/lib/format";
import { PositionCard } from "./PositionCard";
import { PositionsSkeleton } from "./PositionsSkeleton";
import { AlertIcon, CheckIcon, CopyIcon, RefreshIcon, ShieldIcon } from "./icons";

const REFRESH_MS = 15_000;

type State =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: AspisPositionsResponse; fetchedAt: number };

export function WalletView() {
  const params = useParams<{ wallet: string }>();
  const wallet = decodeURIComponent(params.wallet ?? "").trim();
  const valid = isValidWallet(wallet);

  const [state, setState] = useState<State>({ status: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  // Bumping `nonce` triggers a fetch; `attemptAt` marks when the last one settled.
  const [nonce, setNonce] = useState(0);
  const [attemptAt, setAttemptAt] = useState<number | null>(null);
  const hasData = useRef(false);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setNonce((n) => n + 1);
  }, []);

  // Fetch on mount, wallet change and every refresh request.
  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    fetchPositions(wallet, controller.signal).then(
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
        else setState({ status: "error", message });
        setRefreshing(false);
        setAttemptAt(Date.now());
      },
    );
    return () => controller.abort();
  }, [valid, wallet, nonce]);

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

  if (!valid) {
    return (
      <StatusPanel
        title="That doesn't look like a Solana address"
        body="Wallet addresses are base58 and 32–44 characters long."
        action={
          <Link href="/" className={secondaryBtn}>
            Try another address
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <WalletBar
        wallet={wallet}
        asOf={state.status === "ready" ? state.data.asOf : null}
        fetchedAt={state.status === "ready" ? attemptAt : null}
        refreshing={refreshing}
        refreshError={refreshError}
        failed={state.status === "error"}
        onRefresh={state.status === "ready" ? refresh : undefined}
      />

      {state.status === "loading" && <PositionsSkeleton />}

      {state.status === "error" && (
        <StatusPanel
          icon={<AlertIcon size={20} className="text-red-300" />}
          title="Couldn't load positions"
          body={state.message}
          action={
            <button
              type="button"
              onClick={() => {
                setState({ status: "loading" });
                setNonce((n) => n + 1);
              }}
              className={secondaryBtn}
            >
              <RefreshIcon size={15} /> Retry
            </button>
          }
        />
      )}

      {state.status === "ready" && (
        <>
          {state.data.warnings.length > 0 && (
            <ul className="space-y-1 rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3 text-xs text-slate-400">
              {state.data.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}

          {positions.length === 0 ? (
            <StatusPanel
              icon={<ShieldIcon size={20} className="text-slate-400" />}
              title="No open Phoenix positions for this wallet"
              body="When this wallet opens a perp on Phoenix, its shield will show up here."
              action={
                <Link href="/" className={secondaryBtn}>
                  Check another wallet
                </Link>
              }
            />
          ) : (
            <div className="space-y-4">
              <p className="px-1 text-xs text-slate-500">
                {positions.length} open position{positions.length === 1 ? "" : "s"} · riskiest first
              </p>
              {positions.map((p) => (
                <PositionCard key={p.id} p={p} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const secondaryBtn =
  "inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-700 px-4 text-sm font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/40";

function WalletBar({
  wallet,
  asOf,
  fetchedAt,
  refreshing,
  refreshError,
  failed,
  onRefresh,
}: {
  wallet: string;
  asOf: string | null;
  fetchedAt: number | null;
  refreshing: boolean;
  refreshError: boolean;
  failed: boolean;
  onRefresh?: () => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(wallet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  }

  const asOfText = asOf
    ? new Date(asOf).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : null;

  return (
    <div className="relative overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/60 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wider text-slate-500">Wallet</p>
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-base text-slate-100" title={wallet}>
              {shortWallet(wallet)}
            </span>
            <button
              type="button"
              onClick={copy}
              className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/40"
              aria-label={copied ? "Copied" : "Copy wallet address"}
            >
              {copied ? <CheckIcon size={14} className="text-emerald-400" /> : <CopyIcon size={14} />}
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={!onRefresh || refreshing}
          className="flex items-center gap-2 rounded-lg px-2 py-1 text-right text-xs text-slate-400 transition enabled:hover:bg-slate-800 disabled:cursor-default"
          aria-label="Refresh now"
        >
          <span>
            <span className="block tabular-nums text-slate-300">
              {asOfText ? `as of ${asOfText}` : failed ? "not loaded" : "loading…"}
            </span>
            <span className={`block ${refreshError ? "text-amber-300/80" : "text-slate-500"}`}>
              {refreshError ? "refresh failed · retrying" : failed ? "use Retry below" : "auto-refresh 15s"}
            </span>
          </span>
          <RefreshIcon size={14} className={refreshing ? "animate-spin text-sky-300" : "text-slate-500"} />
        </button>
      </div>

      {/* Subtle countdown to the next auto-refresh */}
      {fetchedAt != null && (
        <div className="absolute inset-x-0 bottom-0 h-0.5 bg-slate-800/60" aria-hidden="true">
          <div
            key={fetchedAt}
            className="refresh-countdown h-full bg-sky-400/50"
            style={{ animationDuration: `${REFRESH_MS}ms` }}
          />
        </div>
      )}
    </div>
  );
}

function StatusPanel({
  icon,
  title,
  body,
  action,
}: {
  icon?: ReactNode;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 px-5 py-8 text-center">
      {icon && <div className="mx-auto mb-3 grid h-10 w-10 place-items-center rounded-full bg-slate-800">{icon}</div>}
      <h2 className="text-base font-semibold text-slate-100">{title}</h2>
      <p className="mx-auto mt-1 max-w-xs text-sm text-slate-400">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
