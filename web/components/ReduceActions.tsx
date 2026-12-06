"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { ReducePreview } from "@/lib/preview";
import type { AspisPosition } from "@/types/aspis";
import { pct, price, usdExact } from "@/lib/format";
import {
  availableWallets,
  connectWallet,
  disconnectWallet,
  signAndSend,
  solflareBrowseUrl,
  useConnectedWallet,
  type WalletName,
} from "@/lib/wallet";
import { AlertIcon, CheckIcon, ExternalIcon } from "./icons";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "";
/** Re-simulate before signing if the preview is older than this. */
const RESIMULATE_AFTER_MS = 20_000;

type Fraction = 0.25 | 0.5;

export function ReduceActions({ wallet, p }: { wallet: string; p: AspisPosition }) {
  const [open, setOpen] = useState<Fraction | null>(null);
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        {([0.25, 0.5] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setOpen(f)}
            className="h-11 w-full rounded-xl border border-slate-700 text-sm font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            Reduce {f * 100}%
          </button>
        ))}
      </div>
      {open !== null && <ReduceSheet wallet={wallet} p={p} fraction={open} onClose={() => setOpen(null)} />}
    </>
  );
}

type Load =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: ReducePreview; fetchedAt: number };

type Step =
  | { kind: "preview" }
  | { kind: "confirm" }
  | { kind: "signing" }
  | { kind: "sent"; signature: string }
  | { kind: "error"; message: string };

async function fetchPreview(wallet: string, p: AspisPosition, fraction: Fraction, fresh: boolean): Promise<ReducePreview> {
  const q = new URLSearchParams({
    wallet,
    symbol: p.symbol,
    subaccount: String(p.subaccount),
    fraction: String(fraction),
    ...(fresh ? { fresh: "1" } : {}),
  });
  const res = await fetch(`${API_BASE}/api/preview?${q}`, { cache: "no-store" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? `Preview failed (HTTP ${res.status}).`);
  }
  return (await res.json()) as ReducePreview;
}

function ReduceSheet({
  wallet,
  p,
  fraction,
  onClose,
}: {
  wallet: string;
  p: AspisPosition;
  fraction: Fraction;
  onClose: () => void;
}) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [step, setStep] = useState<Step>({ kind: "preview" });
  const [nonce, setNonce] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const connected = useConnectedWallet();
  const isOwner = connected?.address === wallet;

  useEffect(() => {
    let alive = true;
    fetchPreview(wallet, p, fraction, nonce > 0).then(
      (data) => alive && setLoad({ status: "ready", data, fetchedAt: Date.now() }),
      (err: Error) => alive && setLoad({ status: "error", message: err.message }),
    );
    return () => {
      alive = false;
    };
  }, [wallet, p, fraction, nonce]);

  // Escape closes; focus the dialog for screen readers and keyboard users
  useEffect(() => {
    dialog.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && step.kind !== "signing" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose, step.kind]);

  const refresh = useCallback(() => {
    setLoad({ status: "loading" });
    setStep({ kind: "preview" });
    setNonce((n) => n + 1);
  }, []);

  /** Final step: re-simulate if stale, then hand exactly that transaction to the wallet. */
  async function confirmAndSign() {
    if (load.status !== "ready") return;
    setStep({ kind: "signing" });
    try {
      let data = load.data;
      if (Date.now() - load.fetchedAt > RESIMULATE_AFTER_MS) {
        data = await fetchPreview(wallet, p, fraction, true);
        setLoad({ status: "ready", data, fetchedAt: Date.now() });
      }
      if (data.simulation.status !== "ok" || !data.transaction) {
        setStep({ kind: "error", message: "The fresh simulation didn't succeed, so nothing was sent. Review the preview above." });
        return;
      }
      const { VersionedTransaction } = await import("@solana/web3.js");
      const tx = VersionedTransaction.deserialize(Uint8Array.from(atob(data.transaction), (ch) => ch.charCodeAt(0)));
      const signature = await signAndSend(tx);
      setStep({ kind: "sent", signature });
    } catch (err) {
      setStep({ kind: "error", message: (err as Error).message || "The wallet didn't send the transaction." });
    }
  }

  const sideWord = p.side;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <button
        type="button"
        aria-label="Close preview"
        className="absolute inset-0 bg-black/70 backdrop-blur-[2px]"
        onClick={() => step.kind !== "signing" && onClose()}
      />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reduce-title"
        tabIndex={-1}
        className="relative max-h-[92vh] w-full overflow-y-auto rounded-t-3xl border border-slate-800 bg-[#0b111c] p-5 pb-8 shadow-2xl outline-none sm:max-w-md sm:rounded-3xl sm:pb-6"
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-slate-700 sm:hidden" aria-hidden="true" />
        <div className="flex items-start justify-between gap-3">
          <h2 id="reduce-title" className="text-lg font-semibold tracking-tight text-slate-50">
            Preview: reduce {p.symbol} {sideWord} by {fraction * 100}%
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={step.kind === "signing"}
            className="-mr-1 rounded-lg px-2 py-1 text-sm text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40"
          >
            Close
          </button>
        </div>

        {load.status === "loading" && (
          <div aria-busy="true" className="mt-5 space-y-3">
            <p className="text-sm text-slate-400">Walking the order book and simulating on Solana mainnet…</p>
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-2xl bg-slate-900" />
            ))}
          </div>
        )}

        {load.status === "error" && (
          <div className="mt-5 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-300">
            <p>{load.message}</p>
            <button type="button" onClick={refresh} className="mt-3 text-sky-300 hover:text-sky-200">
              Try again
            </button>
          </div>
        )}

        {load.status === "ready" && (
          <PreviewBody
            d={load.data}
            fetchedAt={load.fetchedAt}
            onRefresh={refresh}
            step={step}
          />
        )}

        {load.status === "ready" && (
          <SignSection
            d={load.data}
            wallet={wallet}
            connected={connected}
            isOwner={isOwner}
            step={step}
            setStep={setStep}
            onConfirm={confirmAndSign}
          />
        )}

        <p className="mt-6 text-center text-[11px] leading-relaxed text-slate-500">
          Information, not financial advice. Aspis never holds your funds or keys.
        </p>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-4 rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
      <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500">{title}</h3>
      <div className="mt-2 space-y-1.5 text-sm text-slate-200">{children}</div>
    </section>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-slate-400">{k}</span>
      <span className="text-right tabular-nums">{v}</span>
    </div>
  );
}

function ago(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  return s < 5 ? "just now" : `${s}s ago`;
}

function PreviewBody({
  d,
  fetchedAt,
  onRefresh,
  step,
}: {
  d: ReducePreview;
  fetchedAt: number;
  onRefresh: () => void;
  step: Step;
}) {
  const [now, setNow] = useState(fetchedAt);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(t);
  }, []);
  const sim = d.simulation;
  const unit = d.symbol;
  const fee = d.fee;
  return (
    <>
      <Section title="What it does">
        <p className="leading-relaxed">{d.order.description}</p>
        {d.order.priceLimit !== null && (
          <p className="text-xs text-slate-400">
            Price protection: it won&apos;t fill {d.order.action === "sell" ? "below" : "above"} {price(d.order.priceLimit)}.
          </p>
        )}
      </Section>

      <Section title="Expected fill (live order book)">
        {d.fill ? (
          <>
            <Row k="Average price" v={price(d.fill.avgPrice)} />
            <Row
              k="Slippage vs mid"
              v={`${pct(d.fill.slippagePct, 3)} · ${usdExact(d.fill.slippageUsd)}`}
            />
            <Row
              k="Phoenix taker fee"
              v={
                fee
                  ? `${pct(fee.effectiveRate * 100, 4)}${fee.usd !== null ? ` · ${usdExact(fee.usd)}` : ""}`
                  : "see Phoenix"
              }
            />
            {fee && fee.accountMultiplier !== 1 && (
              <p className="text-xs text-slate-400">
                Market fee {pct(fee.marketTakerRate * 100, 4)} × {fee.accountMultiplier} (this account&apos;s fee multiplier on Phoenix).
              </p>
            )}
            <Row k="Aspis fee" v="$0" />
            <Row k="Network fee" v={`≈ ${d.networkFeeSol.toFixed(6)} SOL`} />
            {!d.fill.bookCoversOrder && (
              <p className="text-xs text-amber-200">
                The visible book can&apos;t absorb the whole order; the simulation below shows whether it would go through.
              </p>
            )}
          </>
        ) : (
          <p className="text-slate-400">The order book is unavailable right now.</p>
        )}
        <p className="pt-1 text-xs text-slate-500">Aspis charges no fee on reduce orders.</p>
      </Section>

      <Section title="Position after">
        <Row k="Size" v={`${d.before.sizeBase} → ${d.after.sizeBase} ${unit}`} />
        <Row k="Notional" v={`${usdExact(d.before.notionalUsd)} → ${usdExact(d.after.notionalUsd)}`} />
        {d.after.liqPriceVerified ? (
          <Row
            k="Liquidation price"
            v={`${d.before.liqPrice !== null ? price(d.before.liqPrice) : "none"} → ${
              d.after.liqPrice !== null ? price(d.after.liqPrice) : "none"
            }`}
          />
        ) : null}
        <p className="text-xs text-slate-400">{d.after.liqNote}</p>
      </Section>

      <section
        aria-live="polite"
        className={`mt-4 rounded-2xl border p-4 text-sm ${
          sim.status === "ok"
            ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-100"
            : sim.status === "failed"
              ? "border-red-500/40 bg-red-500/10 text-red-100"
              : "border-slate-800 bg-slate-900/50 text-slate-300"
        }`}
      >
        {sim.status === "ok" && (
          <p>
            Simulated on Solana mainnet {ago(sim.at, now)}: ✅ would succeed
            {sim.unitsConsumed !== null && ` (${sim.unitsConsumed.toLocaleString("en-US")} compute units)`}.
          </p>
        )}
        {sim.status === "failed" && (
          <p>
            Simulated on Solana mainnet {ago(sim.at, now)}: ❌ would fail: {sim.reason}
          </p>
        )}
        {sim.status === "unavailable" && <p>Simulation unavailable right now.</p>}
        {step.kind !== "signing" && (
          <button type="button" onClick={onRefresh} className="mt-2 text-xs text-sky-300 hover:text-sky-200">
            Refresh preview
          </button>
        )}
      </section>
    </>
  );
}

function SignSection({
  d,
  wallet,
  connected,
  isOwner,
  step,
  setStep,
  onConfirm,
}: {
  d: ReducePreview;
  wallet: string;
  connected: ReturnType<typeof useConnectedWallet>;
  isOwner: boolean;
  step: Step;
  setStep: (s: Step) => void;
  onConfirm: () => void;
}) {
  const [wallets, setWallets] = useState<WalletName[]>([]);
  const [connectError, setConnectError] = useState<string | null>(null);
  useEffect(() => {
    // injected providers appear after load; read them on the client only
    const t = setTimeout(() => setWallets(availableWallets()), 0);
    return () => clearTimeout(t);
  }, []);
  const canSign = d.simulation.status === "ok" && !!d.transaction;
  const primary =
    "flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-sky-400 text-sm font-semibold text-slate-950 transition hover:bg-sky-300 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500";
  const secondary =
    "flex h-11 w-full items-center justify-center rounded-xl border border-slate-700 text-sm font-medium text-slate-200 hover:bg-slate-800/60";

  if (step.kind === "sent") {
    return (
      <div className="mt-5 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-sm text-emerald-100">
        <p className="flex items-center gap-2 font-medium">
          <CheckIcon size={16} /> Sent by your wallet.
        </p>
        <a
          href={`https://solscan.io/tx/${step.signature}`}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-flex items-center gap-1 text-sky-300 hover:text-sky-200"
        >
          View on Solscan <ExternalIcon size={12} />
        </a>
        <p className="mt-2 text-xs text-slate-400">The position card updates on the next refresh (within 15 seconds).</p>
      </div>
    );
  }

  // Not connected: connect (read-only) or open in Solflare
  if (!connected) {
    const here = typeof window !== "undefined" ? `${window.location.origin}/w/${wallet}` : `/w/${wallet}`;
    const ref = typeof window !== "undefined" ? window.location.origin : "";
    return (
      <div className="mt-5 space-y-2">
        {wallets.length > 0 ? (
          <>
            <p className="text-xs text-slate-400">
              Connect to check that you own this position. Connecting signs nothing.
            </p>
            {wallets.map((w) => (
              <button
                key={w}
                type="button"
                className={wallets[0] === w ? primary : secondary}
                disabled={!canSign}
                onClick={() => {
                  setConnectError(null);
                  connectWallet(w).catch((e: Error) => setConnectError(e.message));
                }}
              >
                Sign in your wallet ({w})
              </button>
            ))}
          </>
        ) : (
          <a href={solflareBrowseUrl(here, ref)} className={`${primary} ${canSign ? "" : "pointer-events-none bg-slate-800 text-slate-500"}`}>
            Sign in your wallet <ExternalIcon size={14} />
          </a>
        )}
        {wallets.length === 0 && (
          <p className="text-center text-xs text-slate-500">Opens this page inside Solflare, where you can review and sign.</p>
        )}
        {!canSign && <p className="text-center text-xs text-slate-500">Signing needs a successful simulation first.</p>}
        {connectError && <p className="text-xs text-red-300">{connectError}</p>}
      </div>
    );
  }

  const short = `${connected.address.slice(0, 4)}…${connected.address.slice(-4)}`;
  return (
    <div className="mt-5 space-y-2">
      <p className="flex items-center justify-between text-xs text-slate-400">
        <span>
          Connected: <span className="font-mono text-slate-300">{short}</span> ({connected.name})
        </span>
        <button type="button" onClick={() => void disconnectWallet()} className="text-slate-400 hover:text-slate-200">
          Disconnect
        </button>
      </p>

      {!isOwner ? (
        <p className="flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-sm text-slate-300">
          <AlertIcon size={16} className="mt-0.5 shrink-0 text-slate-400" />
          Only the owner of this position can sign.
        </p>
      ) : step.kind === "confirm" || step.kind === "signing" ? (
        <div className="rounded-2xl border border-sky-400/30 bg-sky-400/5 p-4">
          <p className="text-sm text-slate-100">
            Confirm: {d.order.action === "sell" ? "sell" : "buy"} {d.order.sizeBase} {d.symbol} at market, reduce-only
            {d.order.priceLimit !== null && ` (no fill ${d.order.action === "sell" ? "below" : "above"} ${price(d.order.priceLimit)})`}.
            Your wallet will show the transaction for your approval.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" className={secondary} onClick={() => setStep({ kind: "preview" })} disabled={step.kind === "signing"}>
              Back
            </button>
            <button type="button" className={primary} onClick={onConfirm} disabled={step.kind === "signing"}>
              {step.kind === "signing" ? "Waiting for wallet…" : "Confirm"}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={primary} disabled={!canSign} onClick={() => setStep({ kind: "confirm" })}>
          Sign in your wallet
        </button>
      )}
      {step.kind === "error" && <p className="text-sm text-red-300">{step.message}</p>}
      {!canSign && isOwner && <p className="text-center text-xs text-slate-500">Signing needs a successful simulation first.</p>}
    </div>
  );
}
