/**
 * Builds the Aspis view of a wallet: Phoenix trader state + live order book +
 * 1m candles + funding -> AspisPositionsResponse.
 */
import type { AspisPosition, AspisPositionsResponse } from "@/types/aspis";
import {
  biggestBurst,
  exitCost,
  explain,
  fundingPerDay,
  normalizeBook,
  shield,
  solflareUrl,
  trafficLight,
} from "@/lib/engine";
import { getCandles1m, getMarketStats, getOrderbook, RateLimitedError, resolveTraderState } from "@/lib/phoenix";

const MAX_DETAILED = 6; // book-walk only the largest positions (Phoenix rate-limits bursts)

const num = (v: unknown): number | null => {
  const n = Number(typeof v === "object" && v !== null ? (v as { ui?: unknown }).ui : v);
  return Number.isFinite(n) ? n : null;
};

export async function buildPositions(wallet: string): Promise<AspisPositionsResponse> {
  const warnings: string[] = [];
  const [state, stats] = await Promise.all([resolveTraderState(wallet), getMarketStats()]);
  const statBySymbol = new Map(stats.markets.map((m) => [m.symbol, m]));

  // 1) flatten Phoenix rows
  type Row = Omit<AspisPosition, "shield" | "exit" | "light" | "explanation"> & { detailed: boolean };
  const rows: Row[] = [];
  for (const sub of state.snapshot?.subaccounts ?? []) {
    if (sub.marginError) warnings.push(`Subaccount ${sub.subaccountIndex}: margin unavailable (${sub.marginError})`);
    for (const p of sub.positions ?? []) {
      const lots = Number(p.basePositionLots);
      if (!lots) continue;
      const side = lots > 0 ? "long" : "short";
      const pm = sub.margin?.positions?.[p.symbol];
      const stat = statBySymbol.get(p.symbol);
      const mark = stat?.mark_price ?? null;
      const value = num(pm?.positionValue);
      const liqRaw = num(pm?.liquidationPrice);
      const liq = liqRaw !== null && liqRaw > 0 ? liqRaw : null; // Phoenix returns -1 for "no liquidation price"
      const notional = value !== null ? Math.abs(value) : 0;
      const distance =
        liq !== null && mark ? ((side === "long" ? mark - liq : liq - mark) / mark) * 100 : null;
      const hourly = stat?.current_funding_rate ?? null;
      rows.push({
        id: `${p.symbol}-${sub.subaccountIndex}`,
        symbol: p.symbol,
        subaccount: sub.subaccountIndex,
        isolated: sub.subaccountIndex !== 0,
        side,
        sizeBase: mark ? Number((notional / mark).toPrecision(6)) : 0,
        notionalUsd: Math.round(notional * 100) / 100,
        entryPrice: Number(p.entryPriceUsd ?? NaN),
        markPrice: mark ?? NaN,
        liqPrice: liq,
        distanceToLiqPct: distance !== null ? Math.round(distance * 100) / 100 : null,
        uPnlUsd: num(sub.margin?.unrealizedPnl),
        riskState: sub.margin?.riskState ?? null,
        riskTier: sub.margin?.riskTier ?? null,
        funding: { hourlyRatePct: hourly, usdPerDay: fundingPerDay(hourly, side, notional) },
        actions: { solflareUrl: solflareUrl() },
        detailed: false,
      });
    }
  }

  // 2) book-walk the largest positions
  const order = [...rows].sort((a, b) => b.notionalUsd - a.notionalUsd);
  order.slice(0, MAX_DETAILED).forEach((r) => (r.detailed = true));
  if (rows.length > MAX_DETAILED) {
    warnings.push(`Shield and exit cost computed for the ${MAX_DETAILED} largest of ${rows.length} positions.`);
  }

  const out: AspisPosition[] = [];
  for (const r of rows) {
    let sh: AspisPosition["shield"] = { usdToLiq: null, bookExhausted: false, bookCoversPct: null, biggestBurstUsd: null, ratio: null };
    let ex: AspisPosition["exit"] = { slippagePct: null, slippageUsd: null };
    if (r.detailed) {
      try {
        const [rawBook, candles] = await Promise.all([getOrderbook(r.symbol), getCandles1m(r.symbol)]);
        const book = normalizeBook(rawBook);
        const s = shield(book, r.side, r.liqPrice);
        const burst = biggestBurst(candles, r.side);
        const ratio = s.usdToLiq !== null && burst ? Math.round((s.usdToLiq / burst) * 10) / 10 : null;
        sh = { ...s, biggestBurstUsd: burst, ratio: s.bookExhausted ? null : ratio };
        const e = exitCost(book, r.side, r.sizeBase);
        ex = { slippagePct: e.slippagePct, slippageUsd: e.slippageUsd };
        if (!e.filledAll && e.slippagePct !== null) warnings.push(`${r.symbol}: visible book too thin to close the whole position at once.`);
      } catch (err) {
        warnings.push(
          err instanceof RateLimitedError
            ? `${r.symbol}: Phoenix rate limit — shield will appear on the next refresh.`
            : `${r.symbol}: order book unavailable.`,
        );
      }
    }
    const { detailed: _d, ...base } = r;
    const light = trafficLight({
      distanceToLiqPct: base.distanceToLiqPct,
      riskTier: base.riskTier,
      bookExhausted: sh.bookExhausted,
      ratio: sh.ratio,
    });
    const pos: AspisPosition = { ...base, shield: sh, exit: ex, light, explanation: "" };
    pos.explanation = explain(pos);
    out.push(pos);
  }

  const rank = { red: 0, amber: 1, green: 2 } as const;
  out.sort((a, b) => rank[a.light] - rank[b.light] || b.notionalUsd - a.notionalUsd);

  return { wallet: state.authority ?? wallet, asOf: new Date().toISOString(), positions: out, warnings };
}
