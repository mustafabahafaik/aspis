/**
 * Public copy of ledger.json for GET /ledger.json: wallets shortened to abcd…wxyz, chat hashes
 * and liquidation transaction signatures (which would reveal the full wallet) removed.
 * Built field by field, so anything added to the private file later stays private by default.
 */
import type { LedgerEvent, LedgerFile } from "./types.js";

export const shortWallet = (w: string) => (w.length > 10 ? `${w.slice(0, 4)}…${w.slice(-4)}` : w);

export function publicEvent(e: LedgerEvent) {
  const s = e.outcome.status;
  return {
    id: e.id,
    source: e.source,
    ts: e.ts,
    wallet: shortWallet(e.wallet),
    symbol: e.symbol,
    side: e.side,
    trigger: e.trigger,
    level: e.level,
    critical: e.critical,
    light: e.light,
    markPrice: e.markPrice,
    liqPrice: e.liqPrice,
    distanceToLiqPct: e.distanceToLiqPct,
    outcome: {
      m15: e.outcome.m15,
      h1: e.outcome.h1,
      status: s && {
        status: s.status,
        liquidatedWithin1h: s.liquidatedWithin1h,
        closedWithin1h: s.closedWithin1h,
        liquidation: s.liquidation && {
          at: s.liquidation.at,
          price: s.liquidation.price,
          size: s.liquidation.size,
          positionClosed: s.liquidation.positionClosed,
          evidence: s.liquidation.evidence,
        },
        liqPrintedNearby: s.liqPrintedNearby ? { at: s.liqPrintedNearby.at, price: s.liqPrintedNearby.price } : null,
        relabeled: s.relabeled ? { at: s.relabeled.at, from: s.relabeled.from } : null,
        evidence: s.evidence,
        resolvedAt: s.resolvedAt,
      },
    },
    proof: e.proof ? { network: e.proof.network, signature: e.proof.signature, sha256: e.proof.sha256 } : null,
  };
}

/** Confirmed liquidations, and closed positions where an unattributed liquidation printed nearby. */
export function ledgerCounts(events: LedgerEvent[]) {
  return {
    liquidationsConfirmed: events.filter((e) => e.outcome.status?.status === "liquidated").length,
    liqPrintedNearby: events.filter((e) => e.outcome.status?.liqPrintedNearby).length,
  };
}

export function publicLedger(f: LedgerFile) {
  const events = f.events ?? [];
  return { version: f.version, generatedAt: f.generatedAt, method: f.method, counts: ledgerCounts(events), events: events.map(publicEvent) };
}
