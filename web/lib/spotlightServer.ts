import type { AspisPosition } from "@/types/aspis";
import { sortByRisk } from "@/lib/api";
import { EXAMPLE_WALLETS } from "@/lib/format";
import { buildPositions } from "@/lib/positions";
import type { SpotlightResponse } from "@/lib/spotlight";

/**
 * The spotlight position (server side), shared by GET /api/spotlight and the landing's
 * /live-position redirect: the riskiest position (with a computed shield) of the first example
 * wallet that has one open. Cached 60 s per server instance so visitors don't multiply Phoenix
 * requests; on failure a cached answer up to 10 minutes old is returned, marked stale.
 */
const TTL_MS = 60_000;
const STALE_MS = 10 * 60_000;
// cheapest first: a wallet with few positions answers fastest
const ORDER = ["Near liquidation", "Large short", "Multi-market"];

let cache: { at: number; data: SpotlightResponse | null } | null = null;
let inflight: Promise<SpotlightResponse | null> | null = null;

const hasShield = (p: AspisPosition) => p.shield.usdToLiq != null || p.shield.bookExhausted;

async function pick(): Promise<SpotlightResponse | null> {
  const wallets = [...EXAMPLE_WALLETS].sort((a, b) => ORDER.indexOf(a.label) - ORDER.indexOf(b.label));
  for (const ex of wallets) {
    const data = await buildPositions(ex.wallet);
    const best = sortByRisk(data.positions.filter((p) => p.liqPrice != null && hasShield(p)))[0];
    if (best) return { wallet: ex.wallet, label: ex.label, position: best, asOf: data.asOf };
  }
  return null;
}

/** The current spotlight, or null when no example wallet has a position. Throws when Phoenix fails and nothing recent is cached. */
export async function getSpotlight(): Promise<SpotlightResponse | null> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.data;
  try {
    inflight ??= pick().finally(() => {
      inflight = null;
    });
    const data = await inflight;
    cache = { at: Date.now(), data };
    return data;
  } catch (err) {
    if (cache?.data && Date.now() - cache.at < STALE_MS) return { ...cache.data, stale: true };
    throw err;
  }
}
