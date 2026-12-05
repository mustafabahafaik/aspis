/**
 * Probe: find real Phoenix traders from the recorder's trade log and read their
 * positions (incl. Phoenix's own liquidation price) from the public API.
 *
 * Run:  npm run probe                 -> top takers from recorded trades
 *       npm run probe -- <wallet>     -> one specific wallet
 *
 * Raw API responses are saved to data/probe/<wallet>.json for inspection.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REST_URL = process.env.PHOENIX_REST ?? "https://perp-api.phoenix.trade";
const TOP_N = Number(process.env.TOP_N ?? 30);
const here = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(join(here, "..", "..", "data"));
const RAW_DIR = join(DATA_DIR, "raw");
const PROBE_DIR = join(DATA_DIR, "probe");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Collect taker wallets from every recorded trades.ndjson, ranked by notional. */
function takersFromRecordings(): Array<{ wallet: string; notional: number; trades: number }> {
  const agg = new Map<string, { notional: number; trades: number }>();
  if (!existsSync(RAW_DIR)) return [];
  for (const day of readdirSync(RAW_DIR)) {
    const file = join(RAW_DIR, day, "trades.ndjson");
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const { msg } = JSON.parse(line);
        for (const t of msg?.trades ?? []) {
          if (!t?.taker) continue;
          const a = agg.get(t.taker) ?? { notional: 0, trades: 0 };
          a.notional += Number(t.quoteAmount ?? 0);
          a.trades += 1;
          agg.set(t.taker, a);
        }
      } catch {
        /* skip bad line */
      }
    }
  }
  return [...agg.entries()]
    .map(([wallet, v]) => ({ wallet, ...v }))
    .sort((a, b) => b.notional - a.notional);
}

async function getJson(path: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${REST_URL}${path}`);
  const text = await res.text();
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* keep text */
  }
  return { status: res.status, body };
}

/** TokenAmount shape isn't documented; show whatever it is compactly. */
function amt(v: any): string {
  if (v == null) return "-";
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (typeof v === "object") {
    if ("ui" in v) return String(v.ui);
    if ("uiAmount" in v) return String(v.uiAmount);
    if ("value" in v && "decimals" in v) return String(Number(v.value) / 10 ** Number(v.decimals));
    return JSON.stringify(v);
  }
  return String(v);
}

/**
 * The `taker` in trade events may be a trader account (PDA) rather than the
 * wallet that owns it. /v1/view/trader/<key> resolves a trader key to its
 * owning wallet (authority) and PDA index.
 */
async function resolveAuthority(key: string): Promise<{ authority: string; pdaIndex?: number }> {
  try {
    const view = await getJson(`/v1/view/trader/${encodeURIComponent(key)}`);
    mkdirSync(PROBE_DIR, { recursive: true });
    writeFileSync(join(PROBE_DIR, `view-${key}.json`), JSON.stringify(view, null, 2));
    if (view.status === 200 && view.body?.authority) {
      return { authority: String(view.body.authority), pdaIndex: view.body.traderPdaIndex };
    }
  } catch {
    /* fall through */
  }
  return { authority: key };
}

async function probe(key: string): Promise<boolean> {
  const { authority: wallet, pdaIndex } = await resolveAuthority(key);
  if (wallet !== key) console.log(`  trader ${key.slice(0, 6)}… is owned by wallet ${wallet}`);
  const q = pdaIndex !== undefined ? `?traderPdaIndex=${pdaIndex}` : "";
  const state = await getJson(`/v1/trader/state/${encodeURIComponent(wallet)}${q}`);
  mkdirSync(PROBE_DIR, { recursive: true });
  writeFileSync(join(PROBE_DIR, `${wallet}.json`), JSON.stringify(state, null, 2));

  if (state.status !== 200) {
    console.log(`  ${wallet.slice(0, 6)}…  HTTP ${state.status}  ${JSON.stringify(state.body).slice(0, 160)}`);
    return false;
  }
  const subs: any[] = state.body?.snapshot?.subaccounts ?? state.body?.subaccounts ?? [];
  let found = false;
  for (const sub of subs) {
    for (const p of sub.positions ?? []) {
      found = true;
      const m = sub.margin?.positions?.[p.symbol];
      console.log(
        `  ${wallet.slice(0, 6)}… sub${sub.subaccountIndex} ${p.symbol.padEnd(5)} ` +
          `size=${p.basePositionUnits ?? p.basePositionLots + " lots"} entry=${p.entryPriceUsd ?? p.entryPriceTicks + " ticks"} ` +
          `liq=${amt(m?.liquidationPrice)} value=${amt(m?.positionValue)} ` +
          `risk=${sub.margin?.riskState ?? sub.marginError ?? "?"} uPnL=${amt(sub.margin?.unrealizedPnl)}`,
      );
    }
  }
  if (!found) console.log(`  ${wallet.slice(0, 6)}…  no open positions (top-level keys: ${Object.keys(state.body ?? {}).join(",")})`);
  return found;
}

async function main(): Promise<void> {
  const arg = process.argv[2];
  const wallets = arg ? [{ wallet: arg, notional: 0, trades: 0 }] : takersFromRecordings().slice(0, TOP_N);
  if (wallets.length === 0) {
    console.log("No taker wallets found. Is the recorder running and writing data/raw/*/trades.ndjson?");
    return;
  }
  console.log(`Probing ${wallets.length} wallet(s) via ${REST_URL}/v1/trader/state/<wallet>\n`);
  let withPositions = 0;
  for (const w of wallets) {
    if (!arg) console.log(`- ${w.wallet}  (${w.trades} trades, $${w.notional.toFixed(0)} notional recorded)`);
    try {
      if (await probe(w.wallet)) withPositions++;
    } catch (err: any) {
      console.log(`  error: ${err?.message ?? err}`);
    }
    await sleep(300);
  }
  console.log(`\nDone. ${withPositions}/${wallets.length} wallet(s) had open positions. Raw responses: ${PROBE_DIR}`);

  // Market-wide fills: do they carry a liquidation flag? (would replace Bitquery)
  if (!arg) {
    for (const symbol of ["SOL", "BTC"]) {
      try {
        const fills = await getJson(`/v1/trades/${symbol}/fills?limit=200`);
        writeFileSync(join(PROBE_DIR, `fills-${symbol}.json`), JSON.stringify(fills, null, 2));
        const text = JSON.stringify(fills.body);
        const liqHits = (text.match(/liquidat/gi) ?? []).length;
        console.log(`fills ${symbol}: HTTP ${fills.status}, ${text.length} bytes, "liquidat*" mentions: ${liqHits}`);
      } catch (err: any) {
        console.log(`fills ${symbol}: error ${err?.message ?? err}`);
      }
    }
  }
}

void main();
