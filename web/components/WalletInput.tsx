"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, type ClipboardEvent, type FormEvent } from "react";
import { EXAMPLE_WALLETS, isValidWallet, shortWallet } from "@/lib/format";
import { slant, SlantLabel } from "./Slant";

const RECENT_KEY = "aspis:recent-wallets";
const RECENT_MAX = 3;

// Recent wallets live only in this browser's localStorage; every access is guarded
// because storage can be blocked (private mode, disabled cookies).
function readRecentRaw(): string | null {
  try {
    return localStorage.getItem(RECENT_KEY);
  } catch {
    return null;
  }
}

function parseRecent(raw: string | null): string[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((w): w is string => typeof w === "string" && isValidWallet(w)).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function rememberWallet(wallet: string) {
  try {
    const next = [wallet, ...parseRecent(readRecentRaw()).filter((w) => w !== wallet)].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable: nothing to remember, the check still works.
  }
}

function subscribeStorage(cb: () => void) {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
}

/** `examplesClassName` lets a page hide the example chips where it shows them elsewhere. */
export function WalletInput({ examplesClassName = "" }: { examplesClassName?: string }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recent = parseRecent(useSyncExternalStore(subscribeStorage, readRecentRaw, () => null));

  function go(wallet: string) {
    setError(null);
    rememberWallet(wallet);
    router.push(`/w/${wallet}`);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const wallet = value.trim();
    if (!wallet) {
      setError("Paste a wallet address first.");
      return;
    }
    if (!isValidWallet(wallet)) {
      setError("That doesn't look like a Solana address (base58, 32–44 characters).");
      return;
    }
    go(wallet);
  }

  // A pasted valid address goes straight to its positions.
  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    const pasted = e.clipboardData.getData("text").trim();
    if (isValidWallet(pasted)) {
      e.preventDefault();
      setValue(pasted);
      go(pasted);
    }
  }

  return (
    <div className="w-full">
      <form onSubmit={onSubmit} noValidate className="space-y-3">
        <label htmlFor="wallet" className="sr-only">
          Wallet address
        </label>
        <input
          id="wallet"
          name="wallet"
          type="text"
          inputMode="text"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="Wallet address"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          onPaste={onPaste}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "wallet-error" : undefined}
          className={`h-12 w-full rounded-[10px] border bg-raised px-4 font-mono text-[14px] text-petal placeholder:font-ui placeholder:text-[15px] placeholder:text-muted transition ${
            error ? "border-rose/70" : "border-line focus:border-filigree/70"
          }`}
        />
        {error && (
          <p id="wallet-error" role="alert" className="text-sm text-rose">
            {error}
          </p>
        )}
        <div className="px-1.5 pt-1">
          <button type="submit" className={slant("gold", "lg", "w-full")}>
            <SlantLabel>Check wallet</SlantLabel>
          </button>
        </div>
      </form>

      {recent.length > 0 && (
        <div className="mt-6">
          <p className="mb-2 text-[13px] text-muted">Recent</p>
          <ul className="flex flex-wrap gap-2">
            {recent.map((w) => (
              <li key={w}>
                <Link
                  href={`/w/${w}`}
                  className="inline-flex h-11 items-center rounded-full border border-line px-4 font-mono text-[13px] text-petal transition hover:border-filigree/60"
                >
                  {shortWallet(w)}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={`mt-6 ${examplesClassName}`}>
        <p className="mb-2 text-[13px] text-muted">Or try a live wallet</p>
        <ul className="flex flex-wrap gap-2">
          {EXAMPLE_WALLETS.map((ex) => (
            <li key={ex.wallet}>
              <Link
                href={`/w/${ex.wallet}`}
                className="inline-flex h-11 items-center rounded-full border border-line px-4 text-[14px] text-petal transition hover:border-filigree/60"
              >
                {ex.label}
                <span className="sr-only"> — {ex.hint}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
