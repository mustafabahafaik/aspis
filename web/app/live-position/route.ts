import { NextResponse, connection } from "next/server";
import { getSpotlight } from "@/lib/spotlightServer";

/**
 * GET /live-position — the landing's "See a live position": redirects to the Position view of the
 * current spotlight position (the same one /api/spotlight shows). If Phoenix doesn't answer or no
 * example wallet has a position open, it falls back to the Start page.
 */
export async function GET(req: Request) {
  await connection();
  let target = "/start";
  try {
    const s = await getSpotlight();
    if (s) target = `/w/${encodeURIComponent(s.wallet)}/${encodeURIComponent(s.position.id)}`;
  } catch (err) {
    console.error("[live-position]", (err as Error).message);
  }
  const res = NextResponse.redirect(new URL(target, req.url), 307);
  res.headers.set("cache-control", "no-store");
  return res;
}
