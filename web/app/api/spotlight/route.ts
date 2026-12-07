import { NextResponse, connection } from "next/server";
import type { AspisPosition } from "@/types/aspis";
import { sortByRisk } from "@/lib/api";
import { EXAMPLE_WALLETS } from "@/lib/format";
import { buildPositions } from "@/lib/positions";
import type { SpotlightResponse } from "@/lib/spotlight";

/**
 * GET /api/spotlight — one real position, live from Phoenix, for the Start page preview: the
 * riskiest position (with a computed shield) of the first example wallet that has one open.
 * Cached 60 s per server instance so visitors don't multiply Phoenix requests; on failure a
 * cached answer up to 10 minutes old is served, marked stale.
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

export async function GET() {
  await connection();
  if (cache && Date.now() - cache.at < TTL_MS) return reply(cache.data);
  try {
    inflight ??= pick().finally(() => {
      inflight = null;
    });
    const data = await inflight;
    cache = { at: Date.now(), data };
    return reply(data);
  } catch (err) {
    console.error("[api/spotlight]", (err as Error).message);
    if (cache?.data && Date.now() - cache.at < STALE_MS) return reply({ ...cache.data, stale: true });
    return NextResponse.json(
      { error: "spotlight_unavailable", message: "Phoenix didn't answer just now." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}

function reply(data: SpotlightResponse | null) {
  if (!data) {
    return NextResponse.json(
      { error: "no_open_positions", message: "None of the example wallets has an open position right now." },
      { status: 404, headers: { "cache-control": "no-store" } },
    );
  }
  return NextResponse.json(data, { headers: { "cache-control": "public, s-maxage=30, stale-while-revalidate=60" } });
}
