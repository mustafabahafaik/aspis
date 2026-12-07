/**
 * Agent status registry: the live state of the worker's four background loops, for the Watch room's
 * "Agents" panel (GET /agents.json in src/main.ts). Every field is set by the loop itself at a real
 * step; nothing here is estimated or simulated.
 *
 * Privacy: task lines and ops carry shortened wallets only (abcd…wxyz), never chat ids, tokens,
 * usernames or transaction signatures.
 */
import { shortWallet } from "./activity.js";

export type AgentId = "watcher" | "scanner" | "ledger" | "bot";
/** "disabled": turned off on this server (an env flag, or no bot token). */
export type AgentState = "running" | "waiting" | "error" | "disabled";

export interface AgentOp {
  at: number;
  text: string;
  ok: boolean;
}

export interface AgentStatus {
  id: AgentId;
  name: string;
  state: AgentState;
  /** One short line: what it is doing right now. */
  task: string;
  progress: { done: number; total: number } | null;
  /** Start of the current cycle (ms). */
  startedAt: number | null;
  /** When it runs next, while waiting (ms). */
  nextRunAt: number | null;
  lastRun: { at: number; durationMs: number; summary: string } | null;
  /** Small counters since `todaySince` (start of the UTC day, or the worker's start if later). */
  today: Record<string, number>;
  todaySince: number;
  /** The last few real operations, oldest first. */
  ops: AgentOp[];
  /** The latest liquidation the scanner recorded (its Watch room event id), to flash the card once. */
  lastFind: { at: number; eventId: string } | null;
}

const OPS_MAX = 8;
const NAMES: Record<AgentId, string> = {
  watcher: "Watcher",
  scanner: "Liquidation scanner",
  ledger: "Ledger",
  bot: "Telegram bot",
};
const COUNTERS: Record<AgentId, string[]> = {
  watcher: ["walletsPolled", "positionsRead"],
  scanner: ["fillsChecked", "liquidationsFound"],
  ledger: ["outcomesResolved", "requests"],
  bot: ["alertsSent", "commandsHandled", "walletChecks"],
};

const utcDayStart = (t: number) => {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};
const bootAt = Date.now();

export class Agent {
  readonly s: AgentStatus;

  constructor(id: AgentId) {
    this.s = {
      id,
      name: NAMES[id],
      state: "waiting",
      task: "Starting",
      progress: null,
      startedAt: null,
      nextRunAt: null,
      lastRun: null,
      today: Object.fromEntries(COUNTERS[id].map((k) => [k, 0])),
      todaySince: Math.max(bootAt, utcDayStart(Date.now())),
      ops: [],
      lastFind: null,
    };
  }

  /** A new cycle starts. */
  begin(task: string, total?: number): void {
    this.rollDay();
    this.s.state = "running";
    this.s.task = task;
    this.s.startedAt = Date.now();
    this.s.nextRunAt = null;
    this.s.progress = total != null && total > 0 ? { done: 0, total } : null;
  }

  /** A step inside the cycle; `done` = steps finished so far. */
  step(task: string, done?: number, total?: number): void {
    if (this.s.state === "disabled") return;
    if (this.s.state !== "running") {
      this.s.state = "running";
      this.s.startedAt ??= Date.now();
    }
    this.s.task = task;
    if (done != null) {
      const t = total ?? this.s.progress?.total ?? 0;
      this.s.progress = t > 0 ? { done: Math.min(done, t), total: t } : null;
    }
  }

  /** The cycle finished; `summary` becomes "Last run". */
  end(summary: string): void {
    const at = Date.now();
    this.s.lastRun = { at, durationMs: this.s.startedAt ? at - this.s.startedAt : 0, summary };
    if (this.s.progress) this.s.progress = { ...this.s.progress, done: this.s.progress.total };
  }

  /** Between cycles. */
  wait(task: string, nextRunAt: number | null): void {
    if (this.s.state === "disabled") return;
    this.s.state = "waiting";
    this.s.task = task;
    this.s.nextRunAt = nextRunAt;
    this.s.progress = null;
    this.s.startedAt = null;
  }

  /** The loop failed; `retryAt` when the supervisor restarts it. */
  fail(message: string, retryAt: number | null): void {
    this.s.state = "error";
    this.s.task = message.slice(0, 120);
    this.s.nextRunAt = retryAt;
    this.s.progress = null;
    this.op(`error: ${message.slice(0, 80)}`, false);
  }

  disable(reason: string): void {
    this.s.state = "disabled";
    this.s.task = reason;
    this.s.progress = null;
    this.s.nextRunAt = null;
    this.s.startedAt = null;
  }

  op(text: string, ok = true): void {
    this.s.ops.push({ at: Date.now(), text, ok });
    if (this.s.ops.length > OPS_MAX) this.s.ops.splice(0, this.s.ops.length - OPS_MAX);
  }

  count(key: string, n = 1): void {
    this.rollDay();
    this.s.today[key] = (this.s.today[key] ?? 0) + n;
  }

  found(eventId: string, at: number): void {
    this.s.lastFind = { at, eventId };
  }

  private rollDay(): void {
    const day = utcDayStart(Date.now());
    if (this.s.todaySince < day) {
      this.s.todaySince = day;
      for (const k of Object.keys(this.s.today)) this.s.today[k] = 0;
    }
  }

  snapshot(): AgentStatus {
    this.rollDay();
    return { ...this.s, today: { ...this.s.today }, ops: [...this.s.ops], progress: this.s.progress && { ...this.s.progress } };
  }
}

export const agents: Record<AgentId, Agent> = {
  watcher: new Agent("watcher"),
  scanner: new Agent("scanner"),
  ledger: new Agent("ledger"),
  bot: new Agent("bot"),
};

export function agentsSnapshot(): AgentStatus[] {
  return (Object.keys(agents) as AgentId[]).map((id) => agents[id].snapshot());
}

// ---------- small helpers for op lines ----------

/** "412 ms" / "1.2 s" */
export const dur = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

/** Turn a Phoenix REST path into a short op label with wallets shortened, e.g. "trader/state 73aU…ewZo". */
export function opPath(path: string): string {
  const segs = path.split("?")[0].replace(/^\/v1\//, "").split("/").map(decodeURIComponent);
  // the wallet goes last: "trader/state 73aU…ewZo", "users/liquidation-history 73aU…ewZo"
  const wallet = segs.find((s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s));
  const rest = segs.filter((s) => s !== wallet).join("/");
  return wallet ? `${rest} ${shortWallet(wallet)}` : rest;
}
