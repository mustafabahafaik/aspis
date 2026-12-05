/**
 * Aspis recorder
 * ---------------
 * Connects to Phoenix's public WebSocket and appends every message, raw, to
 * newline-delimited JSON files under data/raw/<UTC-date>/<bucket>.ndjson.
 *
 * Raw on purpose: we don't trust our assumptions about Phoenix's payload shapes
 * yet, so we keep everything and parse later. Orderbook snapshots are throttled
 * (latest snapshot per symbol every BOOK_EVERY_MS) to keep disk usage sane.
 *
 * Run:  npm run record
 * Env (all optional):
 *   SYMBOLS=SOL,BTC,ETH,NVDA,TSLA   markets to subscribe to
 *   BOOK_EVERY_MS=2000              orderbook snapshot throttle
 *   STATS_EVERY_MS=60000            REST all-markets stats poll interval (0 = off)
 *   PHOENIX_WS / PHOENIX_REST       endpoint overrides
 *   DATA_DIR                        output dir (default: <repo>/data/raw)
 */
import WebSocket from "ws";
import { createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// ---------- config ----------
const WS_URL = process.env.PHOENIX_WS ?? "wss://perp-api.phoenix.trade/v1/ws";
const REST_URL = process.env.PHOENIX_REST ?? "https://perp-api.phoenix.trade";
const SYMBOLS = (process.env.SYMBOLS ?? "SOL,BTC,ETH,NVDA,TSLA")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const CHANNELS = ["market", "trades", "orderbook", "fundingRate"] as const;
const BOOK_EVERY_MS = Number(process.env.BOOK_EVERY_MS ?? 2000);
const STATS_EVERY_MS = Number(process.env.STATS_EVERY_MS ?? 60_000);
const STALE_AFTER_MS = 30_000; // no message for this long -> reconnect
const MAX_BACKOFF_MS = 15_000;
const SAMPLES_PER_BUCKET = 2; // print the first N raw messages of each bucket

const here = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(process.env.DATA_DIR ?? join(here, "..", "..", "data", "raw"));

// ---------- file writer (one append stream per bucket per UTC day) ----------
const streams = new Map<string, WriteStream>();

function utcDay(ts = Date.now()): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function streamFor(bucket: string): WriteStream {
  const day = utcDay();
  const key = `${day}/${bucket}`;
  let s = streams.get(key);
  if (!s) {
    // close yesterday's streams when the day rolls over
    for (const [k, old] of streams) {
      if (!k.startsWith(day)) {
        old.end();
        streams.delete(k);
      }
    }
    const dir = join(DATA_DIR, day);
    mkdirSync(dir, { recursive: true });
    s = createWriteStream(join(dir, `${bucket}.ndjson`), { flags: "a" });
    streams.set(key, s);
  }
  return s;
}

function write(bucket: string, msg: unknown, rt = Date.now()): void {
  streamFor(bucket).write(JSON.stringify({ rt, msg }) + "\n");
  counts[bucket] = (counts[bucket] ?? 0) + 1;
}

// ---------- message classification ----------
const counts: Record<string, number> = {};
const samplesShown: Record<string, number> = {};

function bucketOf(msg: any): string {
  const tag = String(msg?.channel ?? msg?.type ?? msg?.subscription?.channel ?? "").toLowerCase();
  if (tag.includes("orderbook") || tag.includes("book")) return "orderbook";
  if (tag.includes("trade")) return "trades";
  if (tag.includes("funding")) return "fundingRate";
  if (tag.includes("market")) return "market";
  if (tag.includes("candle")) return "candles";
  if (tag.includes("error")) return "errors";
  return "control"; // subscribe acks, pings, anything unexpected
}

function symbolOf(msg: any): string {
  return String(
    msg?.symbol ??
      msg?.subscription?.symbol ??
      msg?.data?.symbol ??
      msg?.market ??
      msg?.data?.market ??
      "?",
  );
}

function showSample(bucket: string, raw: string): void {
  const n = samplesShown[bucket] ?? 0;
  if (n >= SAMPLES_PER_BUCKET) return;
  samplesShown[bucket] = n + 1;
  console.log(`\n[sample ${bucket} #${n + 1}] ${raw.length > 700 ? raw.slice(0, 700) + " …" : raw}`);
}

// ---------- orderbook throttle: keep only the latest snapshot per symbol ----------
const pendingBooks = new Map<string, { rt: number; msg: unknown }>();

setInterval(() => {
  for (const [, v] of pendingBooks) write("orderbook", v.msg, v.rt);
  pendingBooks.clear();
}, BOOK_EVERY_MS).unref();

// ---------- websocket with reconnect ----------
let ws: WebSocket | null = null;
let stopping = false;
let backoff = 1000;
let lastMsgAt = Date.now();
let connectedAt = 0;

function subscribeAll(sock: WebSocket): void {
  let delay = 0;
  for (const symbol of SYMBOLS) {
    for (const channel of CHANNELS) {
      const payload = { type: "subscribe", subscription: { channel, symbol } };
      setTimeout(() => {
        if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify(payload));
      }, delay);
      delay += 50; // be gentle: don't fire 20 subscribes in the same millisecond
    }
  }
}

function connect(): void {
  console.log(`[ws] connecting ${WS_URL} …`);
  const sock = new WebSocket(WS_URL);
  ws = sock;

  sock.on("open", () => {
    connectedAt = Date.now();
    lastMsgAt = Date.now();
    backoff = 1000;
    console.log(`[ws] open — subscribing ${SYMBOLS.join(", ")} × ${CHANNELS.join(", ")}`);
    write("control", { event: "connected", symbols: SYMBOLS, channels: CHANNELS });
    subscribeAll(sock);
  });

  sock.on("message", (data) => {
    const rt = Date.now();
    lastMsgAt = rt;
    const raw = data.toString();
    let msg: any;
    try {
      msg = JSON.parse(raw);
    } catch {
      write("control", { unparsed: raw }, rt);
      return;
    }
    const bucket = bucketOf(msg);
    showSample(bucket, raw);
    if (bucket === "orderbook") {
      pendingBooks.set(symbolOf(msg), { rt, msg });
      counts["orderbook_rx"] = (counts["orderbook_rx"] ?? 0) + 1;
    } else {
      write(bucket, msg, rt);
    }
  });

  sock.on("close", (code, reason) => {
    write("control", { event: "closed", code, reason: reason.toString() });
    if (stopping) return;
    console.warn(`[ws] closed (${code}) ${reason.toString()} — reconnecting in ${backoff} ms`);
    scheduleReconnect();
  });

  sock.on("error", (err) => {
    console.error(`[ws] error: ${err.message}`);
    // 'close' follows 'error', which schedules the reconnect
  });
}

let reconnectTimer: NodeJS.Timeout | null = null;
function scheduleReconnect(): void {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, backoff);
  backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
}

// stale-connection watchdog
setInterval(() => {
  if (ws && ws.readyState === WebSocket.OPEN && Date.now() - lastMsgAt > STALE_AFTER_MS) {
    console.warn(`[ws] no messages for ${STALE_AFTER_MS / 1000}s — forcing reconnect`);
    ws.terminate();
  }
}, 5_000).unref();

// ---------- REST: all-markets stats snapshot (for relative thresholds later) ----------
let restWarned = false;
async function pollStats(): Promise<void> {
  const url = `${REST_URL}/v1/markets/stats/latest`;
  try {
    const res = await fetch(url);
    const text = await res.text();
    if (!res.ok) {
      if (!restWarned) {
        console.warn(`[rest] ${url} -> HTTP ${res.status}: ${text.slice(0, 200)}`);
        restWarned = true;
      }
      return;
    }
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* keep raw text */
    }
    write("stats", body);
  } catch (err: any) {
    if (!restWarned) {
      console.warn(`[rest] ${url} failed: ${err?.message ?? err}`);
      restWarned = true;
    }
  }
}
if (STATS_EVERY_MS > 0) {
  void pollStats();
  setInterval(pollStats, STATS_EVERY_MS).unref();
}

// ---------- heartbeat log ----------
setInterval(() => {
  const up = connectedAt ? Math.round((Date.now() - connectedAt) / 1000) : 0;
  const summary = Object.entries(counts)
    .map(([k, v]) => `${k}=${v}`)
    .join("  ");
  console.log(`[${new Date().toISOString()}] up ${up}s  ${summary}`);
}, 60_000);

// ---------- shutdown ----------
function shutdown(): void {
  if (stopping) return;
  stopping = true;
  console.log("\n[recorder] shutting down, flushing…");
  for (const [, v] of pendingBooks) write("orderbook", v.msg, v.rt);
  pendingBooks.clear();
  ws?.close();
  for (const [, s] of streams) s.end();
  setTimeout(() => process.exit(0), 300);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

console.log(`[recorder] writing to ${DATA_DIR}`);
connect();
