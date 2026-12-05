// Display formatting for money, prices and percentages.

const MINUS = "−";

function sign(n: number): string {
  return n < 0 ? MINUS : "";
}

/** Compact dollars: $1.72, $894, $5.8K, $310K, $2.1M, $1.3B. */
export function usdCompact(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  const s = sign(n);
  if (a < 1000) {
    const digits = a >= 100 && Number.isInteger(a) ? 0 : 2;
    return `${s}$${a.toFixed(digits)}`;
  }
  const units: [number, string][] = [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ];
  for (const [base, unit] of units) {
    if (a >= base) {
      const v = a / base;
      const digits = v >= 100 ? 0 : 1;
      const txt = v.toFixed(digits).replace(/\.0$/, "");
      return `${s}$${txt}${unit}`;
    }
  }
  return `${s}$${a.toFixed(2)}`;
}

/** Exact-ish dollars with cents, e.g. $1.72 or $1,234.50. */
export function usdExact(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign(n)}$${a}`;
}

/** Asset price: 43,414 / 56.52 / 0.004213. */
export function price(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  let opts: Intl.NumberFormatOptions;
  if (a >= 10000) opts = { maximumFractionDigits: 0 };
  else if (a >= 1) opts = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  else opts = { maximumSignificantDigits: 4 };
  return `${sign(n)}$${a.toLocaleString("en-US", opts)}`;
}

export function pct(n: number | null | undefined, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${sign(n)}${Math.abs(n).toFixed(digits)}%`;
}

export function amount(n: number): string {
  return n.toLocaleString("en-US", { maximumSignificantDigits: 6 });
}

export function shortWallet(w: string): string {
  return w.length > 10 ? `${w.slice(0, 4)}…${w.slice(-4)}` : w;
}

export const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidWallet(w: string): boolean {
  return BASE58_RE.test(w.trim());
}

/** Live wallets on Phoenix that show off different situations. */
export const EXAMPLE_WALLETS = [
  {
    label: "Near liquidation",
    hint: "Isolated SOL long a few % from liq",
    wallet: "73aU1AAWtCQ1gR8uSCqqfjFPDkkFS7FbiC9SvACmewZo",
  },
  {
    label: "Multi-market",
    hint: "13 positions incl. equities",
    wallet: "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH",
  },
  {
    label: "Large short",
    hint: "$60K SOL short",
    wallet: "3ctHNWw9NtU2Vwnx2fAhLpcgHHqjEV4nY9BQvxSrtuFr",
  },
] as const;
