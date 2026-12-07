import { NextResponse, connection } from "next/server";
import { shapeAgents, type AgentsResponse } from "@/lib/agents";

/**
 * GET /api/agents — live state of the worker's four background agents, for the Watch room.
 * Reads the worker's /agents.json at most every 2 s. Source: AGENTS_SOURCE, or else the origin of
 * ACTIVITY_SOURCE + "/agents.json" (the same Railway worker), so no new variable is required.
 * 503 when neither is set or the worker can't be reached (and nothing is cached).
 */
const TTL_MS = 2_000;

let cache: { at: number; data: AgentsResponse } | null = null;
let inflight: Promise<AgentsResponse> | null = null;

function sourceUrl(): string | null {
  const explicit = process.env.AGENTS_SOURCE?.trim();
  if (explicit && /^https?:\/\//i.test(explicit)) return explicit;
  const activity = process.env.ACTIVITY_SOURCE?.trim();
  if (activity && /^https?:\/\//i.test(activity)) {
    try {
      return `${new URL(activity).origin}/agents.json`;
    } catch {
      return null;
    }
  }
  return null;
}

function refresh(source: string): Promise<AgentsResponse> {
  inflight ??= (async () => {
    const res = await fetch(source, { cache: "no-store", signal: AbortSignal.timeout(6_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} from the agents source`);
    const data = shapeAgents(await res.json());
    cache = { at: Date.now(), data };
    return data;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

export async function GET() {
  await connection();
  const source = sourceUrl();
  // serverTime moves on with the cache's age, so client countdowns stay right
  const answer = (c: { at: number; data: AgentsResponse }, stale = false) =>
    NextResponse.json(
      { ...c.data, serverTime: c.data.serverTime + (Date.now() - c.at), ...(stale ? { stale: true } : {}) },
      { headers: { "cache-control": "no-store" } },
    );

  if (!source) {
    return NextResponse.json(
      { error: "agents_unavailable", message: "The Watch room isn't connected to the Aspis worker yet." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
  if (cache && Date.now() - cache.at < TTL_MS) return answer(cache);
  try {
    await refresh(source);
    return answer(cache!);
  } catch (err) {
    console.error("[api/agents]", (err as Error).message);
    if (cache && Date.now() - cache.at < 60_000) return answer(cache, true);
    return NextResponse.json(
      { error: "agents_unavailable", message: "The Watch room can't reach the Aspis worker right now." },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
