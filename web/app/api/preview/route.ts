import { NextResponse } from "next/server";
import { RateLimitedError } from "@/lib/phoenix";
import { PreviewError, reducePreview, type Fraction } from "@/lib/preview";

/**
 * GET /api/preview?wallet=&symbol=&subaccount=&fraction=0.25|0.5[&fresh=1]
 * Reduce-only preview: expected fill, fee, position after, and a mainnet simulation of the
 * real transaction. Cached 15 s per (wallet, symbol, subaccount, fraction); fresh=1 bypasses it
 * (used right before signing).
 */
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SYMBOL = /^[A-Za-z0-9]{1,16}$/;

const bad = (message: string) => NextResponse.json({ error: "bad_request", message }, { status: 400 });

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const wallet = q.get("wallet")?.trim() ?? "";
  const symbol = q.get("symbol")?.trim() ?? "";
  const subaccount = Number(q.get("subaccount"));
  const fraction = Number(q.get("fraction"));
  if (!BASE58.test(wallet)) return bad("Expected a base58 Solana address.");
  if (!SYMBOL.test(symbol)) return bad("Unknown market symbol.");
  if (!Number.isInteger(subaccount) || subaccount < 0 || subaccount > 255) return bad("Invalid subaccount.");
  if (fraction !== 0.25 && fraction !== 0.5) return bad("fraction must be 0.25 or 0.5.");

  try {
    const data = await reducePreview(wallet, symbol, subaccount, fraction as Fraction, { fresh: q.get("fresh") === "1" });
    return NextResponse.json(data, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    if (err instanceof PreviewError) {
      const status = err.code === "upstream" ? 502 : 404;
      return NextResponse.json({ error: err.code, message: err.message }, { status });
    }
    if (err instanceof RateLimitedError) {
      return NextResponse.json({ error: "rate_limited", message: "Phoenix is rate-limiting us. Try again in a few seconds." }, { status: 503 });
    }
    console.error("[api/preview]", (err as Error).message);
    return NextResponse.json({ error: "upstream_error", message: "Could not build the preview right now." }, { status: 502 });
  }
}
