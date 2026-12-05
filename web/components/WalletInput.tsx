"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { EXAMPLE_WALLETS, isValidWallet } from "@/lib/format";

export function WalletInput() {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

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
    setError(null);
    router.push(`/w/${wallet}`);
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
          placeholder="Paste a Phoenix / Solflare wallet address"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "wallet-error" : undefined}
          className={`h-12 w-full rounded-xl border bg-slate-900/70 px-4 font-mono text-sm text-slate-100 placeholder:font-sans placeholder:text-slate-500 outline-none transition focus:ring-2 ${
            error
              ? "border-red-500/60 focus:ring-red-500/30"
              : "border-slate-700/80 focus:border-sky-400/60 focus:ring-sky-400/20"
          }`}
        />
        {error && (
          <p id="wallet-error" role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="h-12 w-full rounded-xl bg-sky-400 font-semibold text-slate-950 transition hover:bg-sky-300 active:bg-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950"
        >
          Check
        </button>
      </form>
      <div className="mt-6">
        <p className="mb-2 text-xs font-medium uppercase tracking-wider text-slate-500">
          Try a live example
        </p>
        <ul className="flex flex-wrap gap-2">
          {EXAMPLE_WALLETS.map((ex) => (
            <li key={ex.wallet}>
              <Link
                href={`/w/${ex.wallet}`}
                className="inline-flex h-9 items-center rounded-full border border-slate-700/80 px-3.5 text-sm font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/40"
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
