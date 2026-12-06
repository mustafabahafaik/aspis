import { NextResponse, connection } from "next/server";

/**
 * GET /api/stats — aggregate usage numbers from the worker's /stats.json (STATS_SOURCE, an
 * https URL). Only the counts the landing page needs are passed on. 60 s cache; 503 when the
 * source is missing or down (the page then shows nothing).
 */
const TTL_MS = 60_000;

interface PublicStats {
  watchedWallets: number;
  telegramUsers: number;
}

let cache: { at: number; data: PublicStats } | null = null;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);

export async function GET() {
  await connection();
  const source = process.env.STATS_SOURCE?.trim();
  const headers = { "cache-control": "public, s-maxage=60, stale-while-revalidate=600" };
  if (cache && Date.now() - cache.at < TTL_MS) return NextResponse.json(cache.data, { headers });
  if (!source || !/^https?:\/\//i.test(source)) {
    return NextResponse.json({ error: "stats_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
  try {
    const res = await fetch(source, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = (await res.json()) as Record<string, unknown>;
    const watchedWallets = num(raw.watchedWallets);
    const telegramUsers = num(raw.chatsWatching);
    if (watchedWallets === null || telegramUsers === null) throw new Error("unexpected shape");
    cache = { at: Date.now(), data: { watchedWallets, telegramUsers } };
    return NextResponse.json(cache.data, { headers });
  } catch (err) {
    console.error("[api/stats]", (err as Error).message);
    if (cache) return NextResponse.json(cache.data, { headers: { "cache-control": "no-store" } });
    return NextResponse.json({ error: "stats_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
