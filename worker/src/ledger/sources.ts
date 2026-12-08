/**
 * Event sources for the ledger:
 *  - telegram: real alerts the bot sent (data/ledger/alerts.ndjson, written by the bot)
 *  - radar:    distance crossings found in the watcher's snapshots (data/raw/<day>/positions.ndjson)
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { LedgerEvent, Light, Side } from "./types.js";

// ---------- watcher snapshots ----------

export interface PosRow {
  rt: number;
  wallet: string;
  sub: number;
  symbol: string;
  side: Side;
  mark: number | null;
  liq: number | null;
  distPct: number | null;
  risk: string | null;
  tier: string | null;
}

export const rowKey = (r: { wallet: string; sub: number; symbol: string; side: Side }) =>
  `${r.wallet}:${r.sub}:${r.symbol}:${r.side}`;

export const dayDirs = (rawDir: string): string[] =>
  existsSync(rawDir)
    ? readdirSync(rawDir)
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
        .sort()
        .map((d) => join(rawDir, d))
    : [];

async function eachLine(path: string, fn: (line: string) => void): Promise<void> {
  const rl = createInterface({ input: createReadStream(path, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of rl) if (line) fn(line);
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : v == null ? NaN : Number(v);
  return Number.isFinite(n) ? n : null;
};

/** All watcher rows, oldest first. A half-written last line is skipped. */
export async function readPositionRows(rawDir: string): Promise<PosRow[]> {
  const rows: PosRow[] = [];
  for (const dir of dayDirs(rawDir)) {
    const file = join(dir, "positions.ndjson");
    if (!existsSync(file)) continue;
    await eachLine(file, (line) => {
      try {
        const { rt, msg: m } = JSON.parse(line);
        if (!m?.wallet || !m.symbol || (m.side !== "long" && m.side !== "short")) return;
        rows.push({
          rt: Number(rt),
          wallet: m.wallet,
          sub: Number(m.sub ?? 0),
          symbol: m.symbol,
          side: m.side,
          mark: num(m.mark),
          liq: num(m.liq),
          distPct: num(m.distPct),
          risk: m.risk ?? null,
          tier: m.tier ?? null,
        });
      } catch {
        /* partial line while the watcher is writing */
      }
    });
  }
  return rows.sort((a, b) => a.rt - b.rt);
}

// ---------- recorded liquidation fills ----------

export interface LiqFill {
  ts: number;
  symbol: string;
  price: number | null;
  qty: number | null;
  signature: string | null;
  /** The liquidated trader's wallet, if the fill names one. Phoenix's public fills feed currently doesn't. */
  trader: string | null;
}

export async function readLiquidationFills(rawDir: string): Promise<LiqFill[]> {
  const out: LiqFill[] = [];
  for (const dir of dayDirs(rawDir)) {
    const file = join(dir, "liquidations.ndjson");
    if (!existsSync(file)) continue;
    await eachLine(file, (line) => {
      try {
        const { msg: f } = JSON.parse(line);
        const ts = Date.parse(f?.timestamp);
        if (!f?.marketSymbol || !Number.isFinite(ts)) return;
        out.push({
          ts,
          symbol: f.marketSymbol,
          price: num(f.price),
          qty: num(f.baseQty),
          signature: f.transactionSignature ?? null,
          trader: typeof f.trader === "string" ? f.trader : typeof f.traderAuthority === "string" ? f.traderAuthority : null,
        });
      } catch {
        /* skip */
      }
    });
  }
  return out.sort((a, b) => a.ts - b.ts);
}

// ---------- recorded market feed (fallback prices) ----------

/** Mark prices from the recorder's market channel for the given symbols in [from, to], oldest first. */
export async function readRecordedMarks(
  rawDir: string,
  symbols: Set<string>,
  from: number,
  to: number,
): Promise<Map<string, Array<{ t: number; px: number }>>> {
  const out = new Map<string, Array<{ t: number; px: number }>>();
  const fromDay = new Date(from).toISOString().slice(0, 10);
  const toDay = new Date(to).toISOString().slice(0, 10);
  for (const dir of dayDirs(rawDir)) {
    const day = dir.slice(-10);
    if (day < fromDay || day > toDay) continue;
    const file = join(dir, "market.ndjson");
    if (!existsSync(file)) continue;
    await eachLine(file, (line) => {
      try {
        const { rt, msg: m } = JSON.parse(line);
        if (rt < from || rt > to || !symbols.has(m?.symbol)) return;
        const px = num(m.markPx) ?? num(m.midPx);
        if (px === null) return;
        let list = out.get(m.symbol);
        if (!list) out.set(m.symbol, (list = []));
        list.push({ t: Number(rt), px });
      } catch {
        /* skip */
      }
    });
  }
  for (const list of out.values()) list.sort((a, b) => a.t - b.t);
  return out;
}

// ---------- telegram alerts ----------

export function readBotAlerts(path: string): LedgerEvent[] {
  if (!existsSync(path)) return [];
  const out: LedgerEvent[] = [];
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (!e?.id || !e.ts || !e.wallet || !e.symbol) continue;
      out.push({
        id: `tg-${e.id}`,
        source: "telegram",
        ts: e.ts,
        wallet: e.wallet,
        chatHash: e.chatHash,
        symbol: e.symbol,
        side: e.side,
        subaccount: Number(e.subaccount ?? 0),
        trigger: e.trigger,
        triggers: Array.isArray(e.triggers) ? e.triggers : [e.trigger],
        level: null,
        critical: Boolean(e.critical),
        light: e.light,
        markPrice: num(e.markPrice),
        liqPrice: num(e.liqPrice),
        distanceToLiqPct: num(e.distanceToLiqPct),
        outcome: { m15: null, h1: null, status: null },
      });
    } catch {
      /* skip */
    }
  }
  return out;
}

// ---------- radar ----------

export const RADAR_LEVELS = [5, 3, 2] as const;
export const REARM_PP = 1;
export const CRITICAL_PCT = 2;
/** A position not seen for this long is treated as a new position when it shows up again. */
const FORGET_AFTER_MS = 10 * 60_000;

/** Approximation of the app's traffic light from Phoenix's risk tier and the distance (no order-book shield here). */
export function radarLight(r: PosRow): Light {
  if ((r.tier && r.tier !== "safe") || (r.distPct !== null && r.distPct < 3)) return "red";
  if (r.distPct !== null && r.distPct < 10) return "amber";
  return "green";
}

/**
 * Replays every watcher snapshot. A position is baselined the first time it is seen (levels already
 * below are not reported), then each new crossing below 5 %, 3 % or 2 % is one event; a level re-arms
 * after the distance recovers to level + 1 pp. Same hysteresis as the bot. Deterministic, so ids are stable.
 */
export function radarEvents(rows: PosRow[]): LedgerEvent[] {
  const state = new Map<string, { fired: Set<number>; lastRt: number }>();
  const out: LedgerEvent[] = [];
  for (const r of rows) {
    const key = rowKey(r);
    const prev = state.get(key);
    const d = r.distPct;
    if (!prev || r.rt - prev.lastRt > FORGET_AFTER_MS) {
      state.set(key, { fired: new Set(RADAR_LEVELS.filter((l) => d !== null && d < l)), lastRt: r.rt });
      continue;
    }
    const s = prev;
    s.lastRt = r.rt;
    if (d === null) continue;
    for (const l of [...s.fired]) if (d >= l + REARM_PP) s.fired.delete(l);
    const crossed = RADAR_LEVELS.filter((l) => d < l && !s.fired.has(l));
    if (!crossed.length) continue;
    for (const l of crossed) s.fired.add(l);
    const level = Math.min(...crossed);
    const id = "radar-" + createHash("sha256").update(`${key}|${level}|${r.rt}`).digest("hex").slice(0, 16);
    out.push({
      id,
      source: "radar",
      ts: new Date(r.rt).toISOString(),
      wallet: r.wallet,
      symbol: r.symbol,
      side: r.side,
      subaccount: r.sub,
      trigger: "distance",
      triggers: ["distance"],
      level,
      critical: d < CRITICAL_PCT,
      light: radarLight(r),
      markPrice: r.mark,
      liqPrice: r.liq,
      distanceToLiqPct: d,
      outcome: { m15: null, h1: null, status: null },
    });
  }
  return out;
}
