"use client";

/**
 * Lightest possible wallet connection: the injected Solflare and Phantom providers.
 * Read-only first: connecting only reveals the address. Nothing is ever signed
 * without an explicit click and the wallet's own approval prompt.
 */
import { useSyncExternalStore } from "react";
import type { VersionedTransaction } from "@solana/web3.js";

export type WalletName = "Solflare" | "Phantom";

interface InjectedProvider {
  publicKey?: { toString(): string } | null;
  connect(opts?: { onlyIfTrusted?: boolean }): Promise<unknown>;
  disconnect(): Promise<void>;
  signAndSendTransaction(tx: VersionedTransaction): Promise<{ signature: string } | string>;
  isSolflare?: boolean;
  isPhantom?: boolean;
}

declare global {
  interface Window {
    solflare?: InjectedProvider;
    phantom?: { solana?: InjectedProvider };
  }
}

export function provider(name: WalletName): InjectedProvider | null {
  if (typeof window === "undefined") return null;
  if (name === "Solflare") return window.solflare?.isSolflare ? window.solflare : null;
  const p = window.phantom?.solana;
  return p?.isPhantom ? p : null;
}

export const availableWallets = (): WalletName[] => (["Solflare", "Phantom"] as const).filter((n) => provider(n));

// ---- tiny store: which wallet is connected, with what address ----
type State = { name: WalletName; address: string } | null;
let state: State = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function useConnectedWallet(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => null,
  );
}

export async function connectWallet(name: WalletName): Promise<string> {
  const p = provider(name);
  if (!p) throw new Error(`${name} isn't available in this browser.`);
  await p.connect();
  const address = p.publicKey?.toString();
  if (!address) throw new Error(`${name} didn't share an address.`);
  state = { name, address };
  emit();
  return address;
}

export async function disconnectWallet(): Promise<void> {
  const p = state ? provider(state.name) : null;
  state = null;
  emit();
  await p?.disconnect().catch(() => undefined);
}

/** Opens the wallet's approval prompt for exactly this transaction. Returns the signature. */
export async function signAndSend(tx: VersionedTransaction): Promise<string> {
  if (!state) throw new Error("No wallet connected.");
  const p = provider(state.name);
  if (!p) throw new Error(`${state.name} is no longer available.`);
  const res = await p.signAndSendTransaction(tx);
  return typeof res === "string" ? res : res.signature;
}

/** Solflare's universal link that opens a page inside Solflare's in-app browser. */
export const solflareBrowseUrl = (url: string, ref: string) =>
  `https://solflare.com/ul/v1/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(ref)}`;
