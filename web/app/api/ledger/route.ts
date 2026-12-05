import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse, connection } from "next/server";
import { shapeLedger } from "@/lib/ledger";

/**
 * GET /api/ledger — the public alert ledger.
 * LEDGER_SOURCE: a local path (relative to web/, default ../data/ledger/ledger.json) or an https URL.
 * Output is whitelisted by shapeLedger: wallets shortened, chat hashes and signatures dropped.
 */
const DEFAULT_SOURCE = "../data/ledger/ledger.json";

async function loadRaw(source: string): Promise<unknown | null> {
  if (/^https:\/\//i.test(source)) {
    const res = await fetch(source, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  try {
    return JSON.parse(await readFile(path.resolve(/*turbopackIgnore: true*/ process.cwd(), source), "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

export async function GET() {
  await connection(); // always read the current file, never a build-time snapshot
  const source = process.env.LEDGER_SOURCE?.trim() || DEFAULT_SOURCE;
  try {
    const raw = await loadRaw(source);
    if (raw === null) {
      return NextResponse.json(
        { error: "ledger_unavailable", message: "The ledger has not been generated yet." },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }
    return NextResponse.json(shapeLedger(raw), {
      headers: { "cache-control": "public, max-age=30, stale-while-revalidate=120" },
    });
  } catch (err) {
    console.error("[api/ledger]", (err as Error).message);
    return NextResponse.json(
      { error: "ledger_error", message: "Could not read the ledger." },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}
