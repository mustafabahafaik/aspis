import { NextResponse, connection, type NextRequest } from "next/server";
import { getRecentCandles1m, RateLimitedError } from "@/lib/phoenix";
import { SYMBOL_RE } from "@/lib/symbol";

/**
 * GET /api/candles?symbol=SOL — the last ~6 h of 1-minute candles for the Position view.
 * Cached 20 s server-side (shared by every viewer); the browser then follows live candles over
 * Phoenix's WebSocket. Times are in seconds, as the chart expects.
 */
export async function GET(req: NextRequest) {
  await connection();
  const symbol = req.nextUrl.searchParams.get("symbol")?.trim().toUpperCase() ?? "";
  if (!SYMBOL_RE.test(symbol)) return NextResponse.json({ error: "bad_symbol" }, { status: 400 });
  try {
    const rows = await getRecentCandles1m(symbol);
    const candles = rows
      .filter((c) => [c.time, c.open, c.high, c.low, c.close].every(Number.isFinite))
      .map((c) => ({ time: Math.floor(c.time / 1000), open: c.open, high: c.high, low: c.low, close: c.close }))
      .sort((a, b) => a.time - b.time);
    return NextResponse.json(
      { symbol, candles },
      { headers: { "cache-control": "public, s-maxage=20, stale-while-revalidate=60" } },
    );
  } catch (err) {
    const limited = err instanceof RateLimitedError;
    return NextResponse.json(
      { error: limited ? "rate_limited" : "upstream" },
      { status: limited ? 503 : 502, headers: { "cache-control": "no-store" } },
    );
  }
}
