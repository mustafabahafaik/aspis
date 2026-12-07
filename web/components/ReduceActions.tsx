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
import { slant, SlantLabel } from "./Slant";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "";
/** Re-simulate before signing if the preview is older than this. */
const RESIMULATE_AFTER_MS = 20_000;

export type Fraction = 0.25 | 0.5;

export function ReduceActions({ wallet, p }: { wallet: string; p: AspisPosition }) {
  const [open, setOpen] = useState<Fraction | null>(null);
  return (
    <>
      {([0.25, 0.5] as const).map((f) => (
        <button key={f} type="button" onClick={() => setOpen(f)} className={slant(f === 0.25 ? "gold" : "outline", "card")}>
          <SlantLabel>Reduce {f * 100}%</SlantLabel>
        </button>
      ))}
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

export function ReduceSheet({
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
        className="absolute inset-0 bg-night/80 backdrop-blur-[2px]"
        onClick={() => step.kind !== "signing" && onClose()}
      />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reduce-title"
        tabIndex={-1}
        className="relative max-h-[92vh] w-full overflow-y-auto rounded-t-[20px] border border-line bg-raised p-5 pb-8 font-ui text-petal shadow-2xl outline-none sm:max-w-[520px] sm:rounded-[20px] sm:p-6"
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-line sm:hidden" aria-hidden="true" />
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="reduce-title" className="font-display text-[30px] italic leading-tight text-petal">
              Reduce {p.symbol} {sideWord} by {fraction * 100}%
            </h2>
            <p className="mt-1 text-[14px] text-muted">A preview. Nothing is sent until you sign in your wallet.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={step.kind === "signing"}
            className="-mr-2 inline-flex h-11 shrink-0 items-center rounded-lg px-3 text-[14px] text-muted transition hover:text-petal disabled:opacity-40"
          >
            Close
          </button>
        </div>

        {load.status === "loading" && (
          <div aria-busy="true" className="mt-5 space-y-3">
            <p className="text-[14px] text-muted">Walking the order book and simulating on Solana mainnet…</p>
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-[12px] bg-surface" />
            ))}
          </div>
        )}

        {load.status === "error" && (
          <div className="mt-5 rounded-[12px] border border-line bg-surface p-4 text-[14px] text-petal">
            <p>{load.message}</p>
            <button type="button" onClick={refresh} className="mt-1 inline-flex h-11 items-center font-semibold text-steel underline underline-offset-4 hover:text-petal">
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

        <p className="mt-6 text-center text-[12px] leading-relaxed text-muted">
          Information, not financial advice. Aspis never holds your funds or keys.
        </p>
      </div>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="mt-4 rounded-[12px] border border-line bg-surface p-4">
      <h3 className="text-[15px] font-bold text-petal">
        {title}
        {note && <span className="font-normal text-muted"> · {note}</span>}
      </h3>
      <div className="mt-2 space-y-1.5 text-[14px] text-petal">{children}</div>
    </section>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted">{k}</span>
      <span className="text-right tabular-nums">{v}</span>
    </div>
  );
}

/** Liquidation price after the reduce is an improvement when it moves away from the mark (or disappears). */
function liqImproves(side: "long" | "short", before: number | null, after: number | null): boolean {
  if (before === null) return false;
  if (after === null) return true;
  return side === "long" ? after < before : after > before;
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
          <p className="text-[13px] text-muted">
            Price protection: it won&apos;t fill {d.order.action === "sell" ? "below" : "above"} {price(d.order.priceLimit)}.
          </p>
        )}
      </Section>

      <Section title="Expected fill" note="live order book">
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
              <p className="text-[13px] text-muted">
                Market fee {pct(fee.marketTakerRate * 100, 4)} × {fee.accountMultiplier} (this account&apos;s fee multiplier on Phoenix).
              </p>
            )}
            <Row k="Aspis fee" v="$0" />
            <Row k="Network fee" v={`≈ ${d.networkFeeSol.toFixed(6)} SOL`} />
            {!d.fill.bookCoversOrder && (
              <p className="text-[13px] text-amber">
                The visible book can&apos;t absorb the whole order; the simulation below shows whether it would go through.
              </p>
            )}
          </>
        ) : (
          <p className="text-muted">The order book is unavailable right now.</p>
        )}
        <p className="pt-1 text-[13px] text-muted">Aspis charges no fee on reduce orders.</p>
      </Section>

      <Section title="Position after">
        <Row k="Size" v={<>{d.before.sizeBase} → <span className="text-moss">{d.after.sizeBase} {unit}</span></>} />
        <Row
          k="Notional"
          v={<>{usdExact(d.before.notionalUsd)} → <span className="text-moss">{usdExact(d.after.notionalUsd)}</span></>}
        />
        {d.after.liqPriceVerified ? (
          <Row
            k="Liquidation price"
            v={
              <>
                {d.before.liqPrice !== null ? price(d.before.liqPrice) : "none"} →{" "}
                <span className={liqImproves(d.side, d.before.liqPrice, d.after.liqPrice) ? "text-moss" : ""}>
                  {d.after.liqPrice !== null ? price(d.after.liqPrice) : "none"}
                </span>
              </>
            }
          />
        ) : null}
        <p className="text-[13px] text-muted">{d.after.liqNote}</p>
      </Section>

      <section
        aria-live="polite"
        className={`mt-5 rounded-[14px] border p-5 ${
          sim.status === "ok"
            ? "border-moss/60 bg-moss/10"
            : sim.status === "failed"
              ? "border-rose/60 bg-rose/10"
              : "border-line bg-surface"
        }`}
      >
        <h3 className="text-[15px] font-bold text-petal">Mainnet simulation</h3>
        {sim.status === "ok" && (
          <>
            <p className="mt-2 flex items-center gap-3 font-display text-[34px] italic leading-none text-moss">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-moss text-night" aria-hidden="true">
                <CheckIcon size={20} strokeWidth={3} />
              </span>
              Would succeed
            </p>
            <p className="mt-3 text-[14px] text-petal">
              The exact transaction ran against Solana mainnet {ago(sim.at, now)}
              {sim.unitsConsumed !== null && ` and used ${sim.unitsConsumed.toLocaleString("en-US")} compute units`}.
            </p>
          </>
        )}
        {sim.status === "failed" && (
          <>
            <p className="mt-2 flex items-center gap-3 font-display text-[34px] italic leading-none text-rose">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-rose text-night" aria-hidden="true">
                <AlertIcon size={18} strokeWidth={2.5} />
              </span>
              Would fail
            </p>
            <p className="mt-3 text-[14px] text-petal">
              Simulated on Solana mainnet {ago(sim.at, now)}: {sim.reason}
            </p>
          </>
        )}
        {sim.status === "unavailable" && (
          <p className="mt-2 font-display text-[26px] italic leading-tight text-muted">Simulation unavailable right now</p>
        )}
        {step.kind !== "signing" && (
          <button
            type="button"
            onClick={onRefresh}
            className="mt-1 inline-flex h-11 items-center text-[14px] font-semibold text-steel underline decoration-steel/40 underline-offset-4 hover:decoration-steel"
          >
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
  const primary = slant("gold", "lg", "w-full");
  const secondary = slant("outline", "lg", "w-full");

  if (step.kind === "sent") {
    return (
      <div className="mt-5 rounded-[14px] border border-moss/60 bg-moss/10 p-4 text-[14px] text-petal">
        <p className="flex items-center gap-2 font-medium">
          <CheckIcon size={16} /> Sent by your wallet.
        </p>
        <a
          href={`https://solscan.io/tx/${step.signature}`}
          target="_blank"
          rel="noreferrer"
          className="mt-1 inline-flex h-11 items-center gap-1 font-semibold text-steel underline underline-offset-4 hover:text-petal"
        >
          View on Solscan <ExternalIcon size={12} />
        </a>
        <p className="text-[13px] text-muted">The position card updates on the next refresh (within 15 seconds).</p>
      </div>
    );
  }

  // Not connected: connect (read-only) or open in Solflare
  if (!connected) {
    const here = typeof window !== "undefined" ? `${window.location.origin}/w/${wallet}` : `/w/${wallet}`;
    const ref = typeof window !== "undefined" ? window.location.origin : "";
    return (
      <div className="mt-5 space-y-3 px-1">
        {wallets.length > 0 ? (
          <>
            <p className="text-[13px] text-muted">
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
                <SlantLabel>Sign in your wallet ({w})</SlantLabel>
              </button>
            ))}
          </>
        ) : (
          <a href={solflareBrowseUrl(here, ref)} className={`${primary} ${canSign ? "" : "pointer-events-none !bg-raised !text-muted"}`}>
            <SlantLabel>
              Sign in your wallet <ExternalIcon size={14} />
            </SlantLabel>
          </a>
        )}
        {wallets.length === 0 && (
          <p className="text-center text-[13px] text-muted">Opens this page inside Solflare, where you can review and sign.</p>
        )}
        {!canSign && <p className="text-center text-[13px] text-muted">Signing needs a successful simulation first.</p>}
        {connectError && <p className="text-[13px] text-rose">{connectError}</p>}
      </div>
    );
  }

  const short = `${connected.address.slice(0, 4)}…${connected.address.slice(-4)}`;
  return (
    <div className="mt-5 space-y-3 px-1">
      <p className="flex items-center justify-between text-[13px] text-muted">
        <span>
          Connected: <span className="font-mono text-petal">{short}</span> ({connected.name})
        </span>
        <button type="button" onClick={() => void disconnectWallet()} className="inline-flex h-11 items-center text-muted underline underline-offset-4 hover:text-petal">
          Disconnect
        </button>
      </p>

      {!isOwner ? (
        <p className="flex items-start gap-2 rounded-[12px] border border-line bg-surface p-3 text-[14px] text-petal">
          <AlertIcon size={16} className="mt-0.5 shrink-0 text-muted" />
          Only the owner of this position can sign.
        </p>
      ) : step.kind === "confirm" || step.kind === "signing" ? (
        <div className="rounded-[14px] border border-filigree/40 bg-filigree/5 p-4">
          <p className="text-[14px] text-petal">
            Confirm: {d.order.action === "sell" ? "sell" : "buy"} {d.order.sizeBase} {d.symbol} at market, reduce-only
            {d.order.priceLimit !== null && ` (no fill ${d.order.action === "sell" ? "below" : "above"} ${price(d.order.priceLimit)})`}.
            Your wallet will show the transaction for your approval.
          </p>
          <div className="mt-4 grid grid-cols-2 gap-3 px-1">
            <button type="button" className={secondary} onClick={() => setStep({ kind: "preview" })} disabled={step.kind === "signing"}>
              <SlantLabel>Back</SlantLabel>
            </button>
            <button type="button" className={primary} onClick={onConfirm} disabled={step.kind === "signing"}>
              <SlantLabel>{step.kind === "signing" ? "Waiting for wallet…" : "Confirm"}</SlantLabel>
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={primary} disabled={!canSign} onClick={() => setStep({ kind: "confirm" })}>
          <SlantLabel>Sign in your wallet</SlantLabel>
        </button>
      )}
      {step.kind === "error" && <p className="text-[14px] text-rose">{step.message}</p>}
      {!canSign && isOwner && <p className="text-center text-[13px] text-muted">Signing needs a successful simulation first.</p>}
    </div>
  );
}
