/**
 * Activity feed for the Watch room (/live on the web): what the worker actually did, as it happens.
 *
 * Every event goes into an in-memory ring (last 300) and is appended to DATA_DIR/activity.ndjson,
 * so a restart backfills the ring from disk. GET /activity.json (src/main.ts) serves it.
 *
 * Privacy: events carry shortened wallets only (abcd…wxyz), never chat ids, usernames or
 * transaction signatures. Bot events are anonymous: symbol, side and trigger, or a count.
 */
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DATA_DIR } from "./paths.js";

export type ActivityKind = "poll" | "distance" | "liquidation" | "outcome" | "alert" | "watch";

export interface ActivityEvent {
  id: string;
  /** When it happened (ms). A liquidation fill's own timestamp, otherwise the time it was recorded. */
  at: number;
  /** When the worker recorded it (ms); `since` filters on this, so late-arriving events are never skipped. */
  rt: number;
  kind: ActivityKind;
  /** One plain line, e.g. "SOL long crossed 5% — 4.62% from liquidation". */
  text: string;
  symbol?: string;
  side?: "long" | "short";
  /** Dollar amount when relevant (liquidation size). */
  usd?: number;
  /** Shortened wallet (abcd…wxyz). */
  wallet?: string;
  /** Small numeric facts (wallets, positions, ms, level, distancePct, count). */
  n?: Record<string, number>;
  /** Free-form tag, e.g. the bot trigger or the ledger status. */
  tag?: string;
  /** De-duplication key (hashed); not served. */
  ref?: string;
}

const MAX = 300;
const ring: ActivityEvent[] = [];
const refs = new Set<string>();
let file: string | null = join(DATA_DIR, "activity.ndjson");
let loaded = false;
let seq = 0;

export const shortWallet = (w: string) => (w.length > 10 ? `${w.slice(0, 4)}…${w.slice(-4)}` : w);
export const hashRef = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/** Point the feed at another file, or null to keep it in memory only (self-tests). */
export function setActivityFile(path: string | null): void {
  file = path;
  loaded = false;
  ring.length = 0;
  refs.clear();
}

function load(): void {
  if (loaded) return;
  loaded = true;
  if (!file || !existsSync(file)) return;
  try {
    const fd = openSync(file, "r");
    const size = fstatSync(fd).size;
    const len = Math.min(size, 512 * 1024);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    closeSync(fd);
    const lines = buf.toString("utf8").split("\n");
    if (size > len) lines.shift(); // first line is probably cut
    for (const l of lines) {
      if (!l.trim()) continue;
      try {
        const e = JSON.parse(l) as ActivityEvent;
        if (e && typeof e.rt === "number" && typeof e.text === "string") push(e);
      } catch {
        /* skip a bad line */
      }
    }
    // keep the file small: rewrite it with just the ring once it passes 4 MB
    if (size > 4 * 1024 * 1024) writeFileSync(file, ring.map((e) => JSON.stringify(e)).join("\n") + "\n");
  } catch (err) {
    console.error("[activity] could not read", file, (err as Error).message);
  }
}

function push(e: ActivityEvent): void {
  ring.push(e);
  if (e.ref) refs.add(e.ref);
  while (ring.length > MAX) {
    const old = ring.shift();
    if (old?.ref) refs.delete(old.ref);
  }
}

/** True when an event with this de-duplication key is already in the feed. */
export function hasActivity(ref: string): boolean {
  load();
  return refs.has(ref);
}

export function recordActivity(e: Omit<ActivityEvent, "id" | "rt" | "at"> & { at?: number }): ActivityEvent {
  load();
  const rt = Date.now();
  const ev: ActivityEvent = { id: `${rt.toString(36)}-${(seq++).toString(36)}`, at: e.at ?? rt, rt, ...e };
  push(ev);
  if (file) {
    try {
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, JSON.stringify(ev) + "\n");
    } catch (err) {
      console.error("[activity] could not append:", (err as Error).message);
    }
  }
  return ev;
}

/** Events recorded after `since` (ms), oldest first, without internal fields. */
export function activitySince(since: number): Omit<ActivityEvent, "ref">[] {
  load();
  return ring
    .filter((e) => e.rt > since)
    .map(({ ref: _ref, ...rest }) => rest);
}
