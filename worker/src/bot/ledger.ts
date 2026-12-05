/**
 * Public alert ledger: one JSON line per real alert in data/ledger/alerts.ndjson.
 * Chat ids are never stored, only their sha256. Simulated alerts never land here.
 */
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Light } from "./api.js";
import type { Trigger } from "./rules.js";

export interface LedgerEntry {
  id: string;
  ts: string;
  chatHash: string;
  wallet: string;
  symbol: string;
  side: "long" | "short";
  subaccount: number;
  /** Primary trigger of the alert. */
  trigger: Trigger;
  /** All triggers merged into this alert. */
  triggers: Trigger[];
  critical: boolean;
  /** "instant" or "digest" (held back by the daily budget, sent in the hourly digest). */
  delivery: "instant" | "digest";
  light: Light;
  markPrice: number | null;
  liqPrice: number | null;
  distanceToLiqPct: number | null;
  shield: { usdToLiq: number | null; biggestBurstUsd: number | null };
  funding: { usdPerDay: number | null };
}

export const chatHash = (chatId: string | number) => createHash("sha256").update(String(chatId)).digest("hex");

export function newLedgerEntry(
  fields: Omit<LedgerEntry, "id" | "ts" | "chatHash" | "delivery"> & { chatId: string | number; at?: number },
): LedgerEntry {
  const { chatId, at, ...rest } = fields;
  return {
    id: randomUUID(),
    ts: new Date(at ?? Date.now()).toISOString(),
    chatHash: chatHash(chatId),
    delivery: "instant",
    ...rest,
  };
}

export function appendLedger(path: string, entry: LedgerEntry): void {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify(entry) + "\n");
}
