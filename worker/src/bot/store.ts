/**
 * Persistent bot state in data/bot/state.json, written atomically
 * (temp file + rename) so a crash never leaves a half-written file.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Light } from "./api.js";
import type { LedgerEntry } from "./ledger.js";

export interface Rule {
  /** Distance to liquidation, in %, below which the rule is quoted. */
  pct: number;
  text: string;
  /** ISO timestamp the rule was written. */
  createdAt: string;
}

/** What we last saw of one position, plus its alert arming state. */
export interface PosState {
  key: string;
  symbol: string;
  side: "long" | "short";
  subaccount: number;
  light: Light;
  distance: number | null;
  fundingUsdPerDay: number | null;
  notionalUsd: number;
  sizeBase: number;
  markPrice: number;
  liqPrice: number | null;
  shieldUsd: number | null;
  burstUsd: number | null;
  solflareUrl: string;
  lastSeenAt: number;
  /** Distance levels (10/5/3/2/1) that already fired and are not re-armed yet. */
  fired: number[];
  /** The chat's Calm Me rule already fired for this position. */
  ruleFired: boolean;
  /** Set when the position vanished but we could not yet tell liquidated from closed. */
  goneSince?: number;
}

export interface Subscription {
  wallet: string;
  addedAt: number;
  /** False until the first successful poll recorded a baseline. */
  baselined: boolean;
  lastPolledAt: number | null;
  positions: Record<string, PosState>;
}

export interface DigestItem {
  at: number;
  line: string;
  wallet: string;
  ledger: LedgerEntry;
}

export interface ChatState {
  chatId: string;
  wallets: Record<string, Subscription>;
  rule: Rule | null;
  budget: { day: string; sent: number };
  digest: DigestItem[];
  lastDigestAt: number;
}

export interface BotState {
  version: 1;
  chats: Record<string, ChatState>;
}

export const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

export class Store {
  state: BotState = { version: 1, chats: {} };

  constructor(readonly path: string) {}

  load(): this {
    if (!existsSync(this.path)) return this;
    try {
      const parsed = JSON.parse(readFileSync(this.path, "utf8")) as BotState;
      if (parsed && parsed.version === 1 && parsed.chats && typeof parsed.chats === "object") this.state = parsed;
    } catch (err) {
      // Keep the unreadable file for inspection; start fresh rather than crash.
      const aside = `${this.path}.corrupt-${Date.now()}`;
      try {
        renameSync(this.path, aside);
      } catch {
        /* ignore */
      }
      console.error(`[bot] state file unreadable (${(err as Error).message}); moved to ${aside}`);
    }
    return this;
  }

  save(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 1));
    // Windows can briefly refuse the rename while another process (antivirus,
    // an editor) holds the target open; retry a few times.
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(tmp, this.path);
        return;
      } catch (err) {
        if (attempt >= 4) throw err;
        const until = Date.now() + 50 * (attempt + 1);
        while (Date.now() < until) {
          /* short synchronous wait */
        }
      }
    }
  }

  chat(chatId: string | number): ChatState {
    const id = String(chatId);
    let c = this.state.chats[id];
    if (!c) {
      c = { chatId: id, wallets: {}, rule: null, budget: { day: utcDay(), sent: 0 }, digest: [], lastDigestAt: 0 };
      this.state.chats[id] = c;
    }
    return c;
  }

  /** Every wallet watched by at least one chat, with the chats watching it. */
  watchers(): Map<string, ChatState[]> {
    const out = new Map<string, ChatState[]>();
    for (const c of Object.values(this.state.chats)) {
      for (const w of Object.keys(c.wallets)) {
        const list = out.get(w) ?? [];
        list.push(c);
        out.set(w, list);
      }
    }
    return out;
  }
}
