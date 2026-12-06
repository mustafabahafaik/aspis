import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse, connection } from "next/server";
import { shapeLedger, type PublicLedger } from "@/lib/ledger";

/**
 * GET /api/ledger — the public alert ledger.
 * LEDGER_SOURCE: an https URL (production: the worker's /ledger.json on Railway) or a local
 * path relative to web/ (default ../data/ledger/ledger.json, for local development).
 * Output is whitelisted by shapeLedger: wallets shortened, chat hashes and signatures dropped.
 *
 * Revalidates every 30 s. If the source fails, the last good copy is served (marked stale);
 * with no copy at all the answer is 503 "ledger temporarily unavailable".
 */
const DEFAULT_SOURCE = "../data/ledger/ledger.json";
const REVALIDATE_MS = 30_000;

class NotGenerated extends Error {}

let cache: { at: number; data: PublicLedger } | null = null;
let inflight: Promise<PublicLedger> | null = null;

async function loadRaw(source: string): Promise<unknown> {
  if (/^https?:\/\//i.test(source)) {
    const res = await fetch(source, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (res.status === 404) throw new NotGenerated();
    if (!res.ok) throw new Error(`HTTP ${res.status} from LEDGER_SOURCE`);
    return res.json();
  }
  try {
    return JSON.parse(await readFile(path.resolve(/*turbopackIgnore: true*/ process.cwd(), source), "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new NotGenerated();
    throw err;
  }
}

function refresh(): Promise<PublicLedger> {
  const source = process.env.LEDGER_SOURCE?.trim() || DEFAULT_SOURCE;
  inflight ??= loadRaw(source)
    .then((raw) => {
      const data = shapeLedger(raw);
      cache = { at: Date.now(), data };
      return data;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

const unavailable = (message: string) =>
  NextResponse.json({ error: "ledger_unavailable", message }, { status: 503, headers: { "cache-control": "no-store" } });

export async function GET() {
  await connection(); // read at request time, never a build-time snapshot
  const headers = { "cache-control": "public, s-maxage=30, stale-while-revalidate=300" };
  if (cache && Date.now() - cache.at < REVALIDATE_MS) return NextResponse.json(cache.data, { headers });
  try {
    return NextResponse.json(await refresh(), { headers });
  } catch (err) {
    if (!(err instanceof NotGenerated)) console.error("[api/ledger]", (err as Error).message);
    if (cache) {
      return NextResponse.json({ ...cache.data, stale: true }, { headers: { "cache-control": "no-store" } });
    }
    return err instanceof NotGenerated
      ? unavailable("The ledger hasn't been generated yet. It fills in as alerts happen.")
      : unavailable("The ledger is temporarily unavailable. Try again in a minute.");
  }
}
