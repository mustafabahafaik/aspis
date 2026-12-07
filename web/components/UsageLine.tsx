"use client";

import { useEffect, useState } from "react";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "";

// Small counts read as "nobody uses this", so the line stays hidden until there are this many users.
const MIN_TELEGRAM_USERS = 10;

/**
 * "Watching N wallets for M Telegram users", or nothing at all if the numbers aren't available or
 * there are fewer than MIN_TELEGRAM_USERS users.
 */
export function UsageLine({ className = "text-xs text-slate-500" }: { className?: string }) {
  const [s, setS] = useState<{ watchedWallets: number; telegramUsers: number } | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`${API_BASE}/api/stats`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && typeof d.watchedWallets === "number" && setS(d))
      .catch(() => undefined);
    return () => ctrl.abort();
  }, []);
  if (!s || s.watchedWallets === 0 || s.telegramUsers < MIN_TELEGRAM_USERS) return null;
  const plural = (n: number, w: string) => `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;
  return (
    <p className={className}>
      Watching {plural(s.watchedWallets, "wallet")} for {plural(s.telegramUsers, "Telegram user")}
    </p>
  );
}
