/**
 * The worker's four background agents (GET /agents.json on Railway), passed through /api/agents.
 * shapeAgents whitelists every field, so nothing the worker adds later leaks by default.
 */
export type AgentId = "watcher" | "scanner" | "ledger" | "bot";
export type AgentState = "running" | "waiting" | "error" | "disabled";

export const AGENT_IDS: AgentId[] = ["watcher", "scanner", "ledger", "bot"];
const STATES = new Set<AgentState>(["running", "waiting", "error", "disabled"]);

export interface AgentOp {
  at: number;
  text: string;
  ok: boolean;
}

export interface AgentStatus {
  id: AgentId;
  name: string;
  state: AgentState;
  task: string;
  progress: { done: number; total: number } | null;
  startedAt: number | null;
  nextRunAt: number | null;
  lastRun: { at: number; durationMs: number; summary: string } | null;
  today: Record<string, number>;
  todaySince: number;
  ops: AgentOp[];
  lastFind: { at: number; eventId: string } | null;
}

export interface AgentsResponse {
  /** The worker's clock (ms) when this answer was current; the client corrects its countdowns with it. */
  serverTime: number;
  agents: AgentStatus[];
}

const str = (v: unknown, max = 160) => (typeof v === "string" ? v.slice(0, max) : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const nonNeg = (v: unknown) => {
  const n = num(v);
  return n != null && n >= 0 ? n : null;
};

function shapeAgent(raw: unknown): AgentStatus | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  const id = a.id as AgentId;
  const state = a.state as AgentState;
  if (!AGENT_IDS.includes(id) || !STATES.has(state)) return null;

  const p = a.progress as Record<string, unknown> | null;
  const done = nonNeg(p?.done);
  const total = nonNeg(p?.total);
  const lr = a.lastRun as Record<string, unknown> | null;
  const lrAt = num(lr?.at);
  const lrMs = nonNeg(lr?.durationMs);
  const lrSummary = str(lr?.summary);
  const lf = a.lastFind as Record<string, unknown> | null;
  const lfAt = num(lf?.at);
  const lfId = str(lf?.eventId, 64);

  const today: Record<string, number> = {};
  if (a.today && typeof a.today === "object") {
    for (const [k, v] of Object.entries(a.today as Record<string, unknown>).slice(0, 6)) {
      const n = nonNeg(v);
      if (n != null && /^[a-zA-Z]{1,32}$/.test(k)) today[k] = Math.floor(n);
    }
  }
  const ops: AgentOp[] = [];
  if (Array.isArray(a.ops)) {
    for (const o of a.ops.slice(-8)) {
      const at = num((o as AgentOp)?.at);
      const text = str((o as AgentOp)?.text, 140);
      if (at != null && text) ops.push({ at, text, ok: (o as AgentOp).ok !== false });
    }
  }
  return {
    id,
    name: str(a.name, 40) ?? id,
    state,
    task: str(a.task) ?? "",
    progress: done != null && total != null && total > 0 ? { done: Math.min(done, total), total } : null,
    startedAt: num(a.startedAt),
    nextRunAt: num(a.nextRunAt),
    lastRun: lrAt != null && lrMs != null && lrSummary ? { at: lrAt, durationMs: lrMs, summary: lrSummary } : null,
    today,
    todaySince: num(a.todaySince) ?? 0,
    ops,
    lastFind: lfAt != null && lfId ? { at: lfAt, eventId: lfId } : null,
  };
}

export function shapeAgents(raw: unknown): AgentsResponse {
  const r = (raw ?? {}) as Record<string, unknown>;
  const list = Array.isArray(r.agents) ? r.agents.map(shapeAgent).filter((a): a is AgentStatus => !!a) : [];
  // always in the panel's order
  const agents = AGENT_IDS.map((id) => list.find((a) => a.id === id)).filter((a): a is AgentStatus => !!a);
  return { serverTime: num(r.serverTime) ?? Date.now(), agents };
}

/** Running or waiting counts as online; an error or "off" does not. */
export const isOnline = (a: AgentStatus) => a.state === "running" || a.state === "waiting";
