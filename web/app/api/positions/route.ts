import { NextResponse } from "next/server";
import { buildPositions } from "@/lib/positions";
import { RateLimitedError } from "@/lib/phoenix";

export const runtime = "nodejs";
// No `dynamic` export: with cacheComponents (Next 16) a handler that reads the request is dynamic already.

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export async function GET(req: Request) {
  const wallet = new URL(req.url).searchParams.get("wallet")?.trim() ?? "";
  if (!BASE58.test(wallet)) {
    return NextResponse.json({ error: "invalid_wallet", message: "Expected a base58 Solana address." }, { status: 400 });
  }
  try {
    const data = await buildPositions(wallet);
    return NextResponse.json(data, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    if (err instanceof RateLimitedError) {
      return NextResponse.json({ error: "rate_limited", message: "Phoenix is rate-limiting us. Try again in a few seconds." }, { status: 503 });
    }
    console.error("[api/positions]", err);
    return NextResponse.json({ error: "upstream_error", message: "Could not read this wallet from Phoenix." }, { status: 502 });
  }
}
