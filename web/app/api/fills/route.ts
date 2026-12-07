import { NextResponse, connection, type NextRequest } from "next/server";
import { getRecentFills, RateLimitedError } from "@/lib/phoenix";
import { SYMBOL_RE } from "@/lib/symbol";

/**
 * GET /api/fills?symbol=SOL — recent liquidation fills in one market (no trader identity).
 * Phoenix's last 200 fills, cached 30 s, keeping the ones whose instruction is a liquidation and
 * grouping the fills of one transaction into one liquidation.
 */
export interface LiquidationFill {
  signature: string;
  time: number; // seconds
  price: number; // volume-weighted
  usd: number;
  /** Side the liquidated position was forced to trade: "sell" closes a long, "buy" closes a short. */
  side: "sell" | "buy";
}

export async function GET(req: NextRequest) {
  await connection();
  const symbol = req.nextUrl.searchParams.get("symbol")?.trim().toUpperCase() ?? "";
  if (!SYMBOL_RE.test(symbol)) return NextResponse.json({ error: "bad_symbol" }, { status: 400 });
  try {
    const { data } = await getRecentFills(symbol);
    const bySig = new Map<string, { time: number; qty: number; usd: number; signed: number }>();
    for (const f of data ?? []) {
      if (!/liquidat/i.test(f.instructionType ?? "")) continue;
      const qty = Number(f.baseQty);
      const price = Number(f.price);
      const t = Date.parse(f.timestamp);
      if (!Number.isFinite(qty) || !Number.isFinite(price) || !Number.isFinite(t)) continue;
      const g = bySig.get(f.transactionSignature) ?? { time: Math.floor(t / 1000), qty: 0, usd: 0, signed: 0 };
      g.qty += Math.abs(qty);
      g.usd += Math.abs(qty) * price;
      g.signed += qty;
      bySig.set(f.transactionSignature, g);
    }
    const liquidations: LiquidationFill[] = [...bySig].map(([signature, g]) => ({
      signature,
      time: g.time,
      price: g.qty ? g.usd / g.qty : 0,
      usd: Math.round(g.usd),
      side: g.signed < 0 ? "sell" : "buy",
    }));
    liquidations.sort((a, b) => a.time - b.time);
    return NextResponse.json(
      { symbol, liquidations },
      { headers: { "cache-control": "public, s-maxage=30, stale-while-revalidate=60" } },
    );
  } catch (err) {
    const limited = err instanceof RateLimitedError;
    return NextResponse.json(
      { error: limited ? "rate_limited" : "upstream" },
      { status: limited ? 503 : 502, headers: { "cache-control": "no-store" } },
    );
  }
}
