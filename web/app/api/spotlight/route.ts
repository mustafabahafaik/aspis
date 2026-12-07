import { NextResponse, connection } from "next/server";
import type { SpotlightResponse } from "@/lib/spotlight";
import { getSpotlight } from "@/lib/spotlightServer";

/** GET /api/spotlight — one real position, live from Phoenix, for the Start page preview (see lib/spotlightServer). */
export async function GET() {
  await connection();
  try {
    return reply(await getSpotlight());
  } catch (err) {
    console.error("[api/spotlight]", (err as Error).message);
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
