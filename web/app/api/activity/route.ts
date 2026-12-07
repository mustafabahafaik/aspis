import { NextResponse, connection } from "next/server";
import { shapeActivity, type ActivityResponse } from "@/lib/activity";

/**
 * GET /api/activity?since=<ms> — the Watch room feed. Reads the worker's /activity.json
 * (ACTIVITY_SOURCE, e.g. https://<railway-domain>/activity.json) at most every 5 s, keeps the last
 * 35 minutes, and answers each client with the events recorded after `since`.
 * 503 when ACTIVITY_SOURCE is missing or the worker can't be reached (and nothing is cached).
 */
const TTL_MS = 5_000;
const WINDOW_MS = 35 * 60_000;

let cache: { at: number; data: ActivityResponse } | null = null;
let inflight: Promise<ActivityResponse> | null = null;

function refresh(source: string): Promise<ActivityResponse> {
  inflight ??= (async () => {
    const url = new URL(source);
    url.searchParams.set("since", String(Date.now() - WINDOW_MS));
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ACTIVITY_SOURCE`);
    const data = shapeActivity(await res.json());
    cache = { at: Date.now(), data };
    return data;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

export async function GET(req: Request) {
  await connection();
  const sinceRaw = Number(new URL(req.url).searchParams.get("since") ?? 0);
  const since = Number.isFinite(sinceRaw) ? sinceRaw : 0;
  const source = process.env.ACTIVITY_SOURCE?.trim();
  const answer = (data: ActivityResponse, stale = false) =>
    NextResponse.json(
      { ...data, events: data.events.filter((e) => e.rt > since), ...(stale ? { stale: true } : {}) },
      { headers: { "cache-control": stale ? "no-store" : "public, s-maxage=5, stale-while-revalidate=30" } },
    );

  if (!source || !/^https?:\/\//i.test(source)) {
    return NextResponse.json(
      { error: "activity_unavailable", message: "The Watch room isn't connected to the Aspis worker yet." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
  if (cache && Date.now() - cache.at < TTL_MS) return answer(cache.data);
  try {
    return answer(await refresh(source));
  } catch (err) {
    console.error("[api/activity]", (err as Error).message);
    if (cache) return answer(cache.data, true);
    return NextResponse.json(
      { error: "activity_unavailable", message: "The Watch room can't reach the Aspis worker right now." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
