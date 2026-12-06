/**
 * "Reduce 25% / 50%" preview, server-side only.
 *
 * - Expected fill: a walk of Phoenix's live order book (same data as the position card).
 * - Fee: the market's taker fee from Phoenix's API, times the account's fee multiplier.
 * - Position after: the official SDK's margin calculator (@ellipsis-labs/rise), used only when it
 *   reproduces Phoenix's own current liquidation price for this position; otherwise no number.
 * - The real reduce-only market order transaction, built with the SDK and simulated on Solana mainnet.
 *
 * Aspis adds no fee of any kind to these orders (no Flight builder fee).
 */
import {
  OrderFlags,
  Side,
  buildMarketParamsFromSummary,
  buildSubaccountMarginInputsFromSnapshot,
  createMarginCalculator,
  createPhoenixClient,
  parseTransactionError,
  priceUsdToTicks,
} from "@ellipsis-labs/rise";
import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { getMarketStats, getOrderbook } from "./phoenix";

const API = process.env.PHOENIX_API_URL ?? "https://perp-api.phoenix.trade";
const RPC = process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com";
const CACHE_MS = 15_000;
/** Protective limit on the market order: no fill worse than the book walk's last level by this much. */
const PRICE_LIMIT_BUFFER = 0.01;
const COMPUTE_UNIT_LIMIT = 400_000;
const PRIORITY_MICROLAMPORTS = 25_000;
/** Liquidation prices from the SDK must match Phoenix's within this relative tolerance to be shown. */
const LIQ_MATCH_TOLERANCE = 0.0025;
const QUOTE_LOTS_PER_USD = 1_000_000;
const ZERO = BigInt(0);

export type Fraction = 0.25 | 0.5;

export class PreviewError extends Error {
  constructor(
    readonly code: "position_not_found" | "too_small" | "upstream",
    message: string,
  ) {
    super(message);
  }
}

export interface ReducePreview {
  wallet: string;
  symbol: string;
  subaccount: number;
  marginMode: "isolated" | "cross";
  side: "long" | "short";
  fraction: Fraction;
  asOf: string;
  order: {
    action: "sell" | "buy";
    sizeBase: number;
    /** No fill worse than this (protective limit on the market order). */
    priceLimit: number | null;
    description: string;
  };
  before: { sizeBase: number; notionalUsd: number; markPrice: number; liqPrice: number | null };
  fill: {
    mid: number;
    avgPrice: number;
    worstPrice: number;
    slippagePct: number;
    slippageUsd: number;
    notionalUsd: number;
    /** False if the visible book can't absorb the whole order. */
    bookCoversOrder: boolean;
  } | null;
  fee: {
    marketTakerRate: number;
    accountMultiplier: number;
    effectiveRate: number;
    usd: number | null;
  } | null;
  after: {
    sizeBase: number;
    notionalUsd: number;
    /** Only set when the SDK reproduced Phoenix's current liquidation price. */
    liqPrice: number | null;
    liqPriceVerified: boolean;
    liqNote: string;
  };
  aspisFeeUsd: 0;
  /** Solana base fee + priority fee at the compute-unit limit, in SOL. */
  networkFeeSol: number;
  simulation:
    | { status: "ok"; unitsConsumed: number | null; at: string; rpc: "mainnet-beta" }
    | { status: "failed"; reason: string; unitsConsumed: number | null; at: string; rpc: "mainnet-beta" }
    | { status: "unavailable"; reason: string; at: string };
  /** base64 v0 transaction, unsigned; present only when the simulation succeeded. */
  transaction: string | null;
  lastValidBlockHeight: number | null;
}

// ---------- shared SDK client and market metadata ----------

let client: ReturnType<typeof createPhoenixClient> | null = null;
const sdk = () => (client ??= createPhoenixClient({ apiUrl: API, rpcUrl: RPC, ws: false }));

type MarketConfig = {
  symbol: string;
  assetId: number;
  tickSize: number;
  baseLotsDecimals: number;
  takerFee: number;
  isolatedOnly: boolean;
  leverageTiers: Array<{ maxLeverage: number; maxSizeBaseLots: number; limitOrderRiskFactorBps: number }>;
  riskFactors: Record<string, number>;
};
let marketsCache: { at: number; list: MarketConfig[] } | null = null;
async function marketConfigs(): Promise<MarketConfig[]> {
  if (marketsCache && Date.now() - marketsCache.at < 10 * 60_000) return marketsCache.list;
  const list = (await sdk().api.markets().getMarkets()) as unknown as MarketConfig[];
  marketsCache = { at: Date.now(), list };
  return list;
}

/** /v1/view/exchange/markets → the SDK's MarketSummary shape (risk factors in bps). */
function toSummary(c: MarketConfig) {
  const r = c.riskFactors;
  return {
    symbol: c.symbol,
    assetId: c.assetId,
    isolatedOnly: c.isolatedOnly,
    units: { tickSizeInQuoteLotsPerBaseLot: c.tickSize, baseLotsDecimals: c.baseLotsDecimals },
    leverageTiers: c.leverageTiers.map((t) => ({
      maxLeverage: t.maxLeverage,
      maxSizeBaseLots: t.maxSizeBaseLots,
      limitOrderRiskFactor: t.limitOrderRiskFactorBps,
    })),
    riskFactors: {
      maintenance: r.maintenanceBps,
      backstop: r.backstopBps,
      highRisk: r.highRiskBps,
      cancelOrder: r.cancelOrderBps,
      upnl: r.upnlBps,
      upnlForWithdrawals: r.upnlForWithdrawalsBps,
    },
  };
}

// ---------- helpers ----------

const round = (n: number, d: number) => Number(n.toFixed(d));

function walk(levels: [number, number][], size: number) {
  let remaining = size;
  let quote = 0;
  let worst = levels[0]?.[0] ?? NaN;
  for (const [p, q] of levels) {
    if (remaining <= 1e-12) break;
    const take = Math.min(q, remaining);
    quote += take * p;
    remaining -= take;
    worst = p;
  }
  const filled = size - remaining;
  return { filled, avg: filled > 0 ? quote / filled : NaN, worst, covers: remaining <= 1e-9 };
}

function shortReason(err: unknown, logs: string[] | null, instructions: unknown[]): string {
  try {
    const parsed = parseTransactionError({ instructions: instructions as never, error: err as never, logs: logs ?? [] });
    const f = parsed?.failure as { message?: string; errorName?: string } | null | undefined;
    if (f?.message || f?.errorName) return [f.errorName, f.message].filter(Boolean).join(": ");
  } catch {
    /* fall through */
  }
  const s = typeof err === "string" ? err : JSON.stringify(err);
  if (/AccountNotFound/.test(s)) return "the wallet has no SOL to pay the network fee";
  if (/InsufficientFundsForFee/.test(s)) return "not enough SOL for the network fee";
  if (/BlockhashNotFound/.test(s)) return "blockhash expired, try again";
  const programLog = logs?.find((l) => /Error|failed/i.test(l));
  return (programLog ?? s).slice(0, 160);
}

// ---------- main ----------

const cache = new Map<string, { at: number; value: ReducePreview }>();

export async function reducePreview(
  wallet: string,
  symbol: string,
  subaccount: number,
  fraction: Fraction,
  opts: { fresh?: boolean } = {},
): Promise<ReducePreview> {
  const key = `${wallet}|${symbol}|${subaccount}|${fraction}`;
  const hit = cache.get(key);
  if (!opts.fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await build(wallet, symbol, subaccount, fraction);
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 300) cache.delete(cache.keys().next().value as string);
  return value;
}

async function build(wallet: string, symbol: string, subIndex: number, fraction: Fraction): Promise<ReducePreview> {
  const c = sdk();
  const [snapResp, configs, stats, book] = await Promise.all([
    c.api.traders().getTraderStateSnapshot(wallet),
    marketConfigs(),
    getMarketStats(),
    getOrderbook(symbol),
  ]);
  // The SDK's response type is narrower than what the API returns; read what we use defensively.
  const snapshot = (snapResp as unknown as { snapshot?: { takerFeeOverrideMultiplier?: number; subaccounts?: unknown[] } }).snapshot;
  const sub = (snapshot?.subaccounts ?? []).find(
    (s) => (s as { subaccountIndex: number }).subaccountIndex === subIndex,
  ) as
    | {
        subaccountIndex: number;
        positions: Array<{ symbol: string; basePositionLots: string }>;
        margin?: { positions?: Record<string, { liquidationPrice?: { ui?: string } }> };
      }
    | undefined;
  const pos = sub?.positions.find((p) => p.symbol === symbol);
  const market = configs.find((m) => m.symbol === symbol);
  if (!sub || !pos || !market) throw new PreviewError("position_not_found", "This position is no longer open.");

  const lots = BigInt(pos.basePositionLots);
  if (lots === ZERO) throw new PreviewError("position_not_found", "This position is no longer open.");
  const side: "long" | "short" = lots > ZERO ? "long" : "short";
  const absLots = lots < ZERO ? -lots : lots;
  const reduceLots = (absLots * BigInt(Math.round(fraction * 10_000))) / BigInt(10_000);
  if (reduceLots <= ZERO) throw new PreviewError("too_small", "This position is too small to reduce by that fraction.");

  const unit = 10 ** market.baseLotsDecimals;
  const sizeBase = Number(absLots) / unit;
  const reduceBase = Number(reduceLots) / unit;
  const markRaw = stats.markets.find((m) => m.symbol === symbol)?.mark_price;
  const mark = Number(markRaw);
  const apiLiqRaw = Number(sub.margin?.positions?.[symbol]?.liquidationPrice?.ui);
  const apiLiq = Number.isFinite(apiLiqRaw) && apiLiqRaw > 0 ? apiLiqRaw : null;
  const action = side === "long" ? "sell" : "buy";

  // ---- expected fill from the live book ----
  const levels = (side === "long" ? book.bids : book.asks) ?? [];
  const bestBid = book.bids?.[0]?.[0];
  const bestAsk = book.asks?.[0]?.[0];
  const mid = book.mid ?? (bestBid && bestAsk ? (bestBid + bestAsk) / 2 : null);
  const w = levels.length && mid ? walk(levels, reduceBase) : null;
  const fill =
    w && w.filled > 0 && mid
      ? {
          mid,
          avgPrice: round(w.avg, 6),
          worstPrice: w.worst,
          slippagePct: round((((side === "long" ? mid - w.avg : w.avg - mid) / mid) * 100), 3),
          slippageUsd: round((side === "long" ? mid - w.avg : w.avg - mid) * w.filled, 2),
          notionalUsd: round(w.avg * w.filled, 2),
          bookCoversOrder: w.covers,
        }
      : null;
  const priceLimit = fill
    ? round(side === "long" ? fill.worstPrice * (1 - PRICE_LIMIT_BUFFER) : fill.worstPrice * (1 + PRICE_LIMIT_BUFFER), 6)
    : null;

  // ---- fee: market taker fee from Phoenix × the account's fee multiplier ----
  const multiplier = Number(snapshot?.takerFeeOverrideMultiplier ?? 1);
  const fee =
    Number.isFinite(market.takerFee) && market.takerFee >= 0
      ? {
          marketTakerRate: market.takerFee,
          accountMultiplier: Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1,
          effectiveRate: market.takerFee * (Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1),
          usd: null as number | null,
        }
      : null;
  if (fee && fill) fee.usd = round(fee.effectiveRate * fill.notionalUsd, 4);

  // ---- position after: SDK margin engine, verified against Phoenix's current liquidation price ----
  const afterBase = sizeBase - reduceBase;
  const after: ReducePreview["after"] = {
    sizeBase: round(afterBase, 6),
    notionalUsd: round(afterBase * (Number.isFinite(mark) ? mark : fill?.mid ?? 0), 2),
    liqPrice: null,
    liqPriceVerified: false,
    liqNote: "New liquidation price: shown in your wallet before you sign.",
  };
  try {
    const marks: Record<string, number | null> = {};
    for (const m of stats.markets) marks[m.symbol] = Number(m.mark_price);
    const params = configs
      .map((m) => buildMarketParamsFromSummary(toSummary(m) as never, marks[m.symbol] ?? null, { missingPriceBehavior: "skip" }))
      .filter((p): p is NonNullable<typeof p> => p !== null);
    const calc = createMarginCalculator(params);
    const inputs = buildSubaccountMarginInputsFromSnapshot(sub as never);
    const sdkNow = calc.computeSubaccountLiquidationPricesFromInputs(inputs).positions.find((p) => p.symbol === symbol);
    const sdkLiq = sdkNow?.liquidationPriceUsd ?? null;
    const agrees =
      (apiLiq === null && sdkLiq === null) ||
      (apiLiq !== null && sdkLiq !== null && Math.abs(sdkLiq - apiLiq) / apiLiq <= LIQ_MATCH_TOLERANCE);
    if (agrees && fill) {
      const sim = calc.simulateMargin({
        subaccount: inputs,
        actions: [
          {
            type: "fillPosition",
            symbol,
            side: side === "long" ? "ask" : "bid",
            baseLots: reduceLots.toString(),
            priceTicks: priceUsdToTicks(fill.avgPrice, {
              baseLotsDecimals: market.baseLotsDecimals,
              tickSizeInQuoteLotsPerBaseLot: market.tickSize,
            }),
            feeQuoteLots: String(Math.round((fee?.usd ?? 0) * QUOTE_LOTS_PER_USD)),
          },
        ],
      });
      const next = sim.liquidationPrices.positions.find((p) => p.symbol === symbol)?.liquidationPriceUsd ?? null;
      // Sanity: reducing must not bring liquidation closer to the mark. If it does, show nothing.
      const ref = Number.isFinite(mark) ? mark : fill.mid;
      const dist = (liq: number | null) => (liq === null ? Infinity : side === "long" ? ref - liq : liq - ref);
      if (dist(next) + 1e-9 < dist(apiLiq)) throw new Error("projected liquidation moved closer; not shown");
      after.liqPriceVerified = true;
      after.liqPrice = next;
      after.liqNote =
        after.liqPrice === null
          ? "After this, no price would liquidate the position (per Phoenix's margin rules)."
          : "Computed with Phoenix's official SDK margin engine at the expected fill.";
    }
  } catch (err) {
    console.error("[preview] margin", (err as Error).message);
  }

  // ---- the real transaction, simulated on mainnet ----
  let simulation: ReducePreview["simulation"];
  let transaction: string | null = null;
  let lastValidBlockHeight: number | null = null;
  const at = () => new Date().toISOString();
  try {
    const packet = await c.ixs.orderPackets.buildMarketOrderPacket({
      symbol,
      side: side === "long" ? Side.Ask : Side.Bid,
      baseUnits: (Number(reduceLots) / unit).toFixed(market.baseLotsDecimals),
      priceLimitUsd: priceLimit !== null ? String(priceLimit) : null,
      orderFlags: OrderFlags.ReduceOnly,
    });
    if (packet.numBaseLots !== reduceLots) throw new Error("order size mismatch");
    const ix = await c.ixs.placeMarketOrder({
      authority: wallet as never,
      symbol: symbol as never,
      orderPacket: packet,
      traderSubaccountIndex: subIndex,
    });
    const phoenixIx = new TransactionInstruction({
      programId: new PublicKey(ix.programAddress),
      keys: ix.accounts.map((a) => ({
        pubkey: new PublicKey(a.address),
        isSigner: a.role >= 2,
        isWritable: a.role === 1 || a.role === 3,
      })),
      data: Buffer.from(ix.data),
    });
    const conn = new Connection(RPC, "confirmed");
    const latest = await conn.getLatestBlockhash("confirmed");
    const message = new TransactionMessage({
      payerKey: new PublicKey(wallet),
      recentBlockhash: latest.blockhash,
      instructions: [
        ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNIT_LIMIT }),
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_MICROLAMPORTS }),
        phoenixIx,
      ],
    }).compileToV0Message();
    const tx = new VersionedTransaction(message);
    const res = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
    const units = res.value.unitsConsumed ?? null;
    if (res.value.err) {
      simulation = {
        status: "failed",
        reason: shortReason(res.value.err, res.value.logs, [null, null, ix]),
        unitsConsumed: units,
        at: at(),
        rpc: "mainnet-beta",
      };
    } else {
      simulation = { status: "ok", unitsConsumed: units, at: at(), rpc: "mainnet-beta" };
      transaction = Buffer.from(tx.serialize()).toString("base64");
      lastValidBlockHeight = latest.lastValidBlockHeight;
    }
  } catch (err) {
    console.error("[preview] simulation", (err as Error).message);
    simulation = { status: "unavailable", reason: (err as Error).message.slice(0, 160), at: at() };
  }

  const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: market.baseLotsDecimals });
  return {
    wallet,
    symbol,
    subaccount: subIndex,
    marginMode: subIndex === 0 ? "cross" : "isolated",
    side,
    fraction,
    asOf: at(),
    order: {
      action,
      sizeBase: reduceBase,
      priceLimit,
      description: `${action === "sell" ? "Sells" : "Buys"} ${fmt(reduceBase)} ${symbol} at market, reduce-only. It can only shrink this position, never grow or flip it.`,
    },
    before: {
      sizeBase,
      notionalUsd: round(sizeBase * (Number.isFinite(mark) ? mark : fill?.mid ?? 0), 2),
      markPrice: Number.isFinite(mark) ? mark : (fill?.mid ?? 0),
      liqPrice: apiLiq,
    },
    fill,
    fee,
    after,
    aspisFeeUsd: 0,
    networkFeeSol: (5_000 + (COMPUTE_UNIT_LIMIT * PRIORITY_MICROLAMPORTS) / 1_000_000) / 1e9,
    simulation,
    transaction,
    lastValidBlockHeight,
  };
}

