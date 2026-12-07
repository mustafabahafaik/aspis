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

/** Usage counters. Chat ids stay in this private file; only aggregates are ever published. */
export interface Usage {
  /** Chats that ever started (or otherwise used) the bot. */
  startedChats: string[];
  alertsTotal: number;
  /** When alerts were delivered, kept for 24 h. */
  alertTimes: number[];
  /** Commands used, kept for 24 h. */
  commands: Array<{ at: number; cmd: string }>;
}

export interface BotState {
  version: 1;
  chats: Record<string, ChatState>;
  usage?: Usage;
}

/** Aggregate numbers only: no ids, no wallets, no chat data. */
export interface UsageStats {
  chatsStarted: number;
  chatsWatching: number;
  watchedWallets: number;
  alertsSentTotal: number;
  alertsSent24h: number;
  /** Alerts delivered since 00:00 UTC. */
  alertsSentToday: number;
  commands24h: Record<string, number>;
  commands24hTotal: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function usageStats(state: BotState, now = Date.now()): UsageStats {
  const u = state.usage;
  const chats = Object.values(state.chats);
  const watching = chats.filter((c) => Object.keys(c.wallets).length > 0);
  const started = new Set([...(u?.startedChats ?? []), ...watching.map((c) => c.chatId)]);
  const commands24h: Record<string, number> = {};
  for (const c of u?.commands ?? []) if (now - c.at <= DAY_MS) commands24h[c.cmd] = (commands24h[c.cmd] ?? 0) + 1;
  return {
    chatsStarted: started.size,
    chatsWatching: watching.length,
    watchedWallets: new Set(watching.flatMap((c) => Object.keys(c.wallets))).size,
    alertsSentTotal: u?.alertsTotal ?? 0,
    alertsSent24h: (u?.alertTimes ?? []).filter((t) => now - t <= DAY_MS).length,
    alertsSentToday: (u?.alertTimes ?? []).filter((t) => utcDay(t) === utcDay(now)).length,
    commands24h,
    commands24hTotal: Object.values(commands24h).reduce((a, b) => a + b, 0),
  };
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

  usage(): Usage {
    const u = (this.state.usage ??= { startedChats: [], alertsTotal: 0, alertTimes: [], commands: [] });
    const cutoff = Date.now() - DAY_MS;
    if (u.alertTimes.length && u.alertTimes[0] < cutoff) u.alertTimes = u.alertTimes.filter((t) => t >= cutoff);
    if (u.commands.length && u.commands[0].at < cutoff) u.commands = u.commands.filter((c) => c.at >= cutoff);
    return u;
  }

  recordChat(chatId: string | number): void {
    const u = this.usage();
    const id = String(chatId);
    if (!u.startedChats.includes(id)) u.startedChats.push(id);
  }

  recordCommand(cmd: string, at = Date.now()): void {
    this.usage().commands.push({ at, cmd });
  }

  recordAlerts(n: number, at = Date.now()): void {
    const u = this.usage();
    u.alertsTotal += n;
    for (let i = 0; i < n; i++) u.alertTimes.push(at);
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
