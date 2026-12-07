"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { AgentId, AgentState, AgentStatus } from "@/lib/agents";
import type { AgentsFeed } from "@/lib/useAgents";

/**
 * The Watch room's "Agents" row: the worker's four background loops as cards, straight from the
 * worker's in-memory state (GET /agents.json via /api/agents). Countdowns tick on the client against
 * the worker's clock; everything else changes only when the worker reports it.
 */

export const STATE_LOOK: Record<AgentState, { label: string; dot: string; text: string }> = {
  running: { label: "Running", dot: "bg-filigree", text: "text-filigree" },
  waiting: { label: "Waiting", dot: "bg-moss", text: "text-moss" },
  error: { label: "Error", dot: "bg-rose", text: "text-rose" },
  disabled: { label: "Off", dot: "bg-transparent border border-muted", text: "text-muted" },
};

export function StateDot({ state, animate, className = "" }: { state: AgentState; animate: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${STATE_LOOK[state].dot} ${
        state === "running" && animate ? "agent-dot-pulse" : ""
      } ${className}`}
    />
  );
}

const COUNTER_LABELS: Record<AgentId, [string, string][]> = {
  watcher: [
    ["walletsPolled", "wallets polled"],
    ["positionsRead", "positions read"],
  ],
  scanner: [
    ["fillsChecked", "fills checked"],
    ["liquidationsFound", "liquidations found"],
  ],
  ledger: [
    ["outcomesResolved", "outcomes resolved"],
    ["requests", "Phoenix requests"],
  ],
  bot: [
    ["alertsSent", "alerts sent"],
    ["commandsHandled", "commands"],
    ["walletChecks", "wallet checks"],
  ],
};

const utcTime = (t: number) => new Date(t).toISOString().slice(11, 19);

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min ago`;
}

function inSeconds(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return s < 120 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

export function AgentsPanel({
  feed,
  now,
  animate,
  flashId,
}: {
  feed: AgentsFeed;
  /** Client clock, ticking every second. */
  now: number;
  animate: boolean;
  /** The scanner's latest liquidation event id to flash for (changes once per new find). */
  flashId: string | null;
}) {
  const live = feed.kind === "live" ? feed : feed.kind === "error" ? feed.last : null;
  const agents = live?.data.agents ?? [];
  const serverNow = now + (live?.offset ?? 0);
  const online = agents.filter((a) => a.state === "running" || a.state === "waiting").length;

  return (
    <section aria-label="Agents" className="mt-6">
      <header className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-[14px] font-semibold text-petal">
          Agents{" "}
          {agents.length > 0 && (
            <span className="font-normal text-muted">
              · {online}/{agents.length} online
            </span>
          )}
        </h2>
        <p className="text-[12px] text-muted">
          {feed.kind === "loading"
            ? "Connecting to the worker…"
            : feed.kind === "error"
              ? live
                ? `Can't reach the worker · showing its state from ${ago(now - live.at)}`
                : feed.message
              : feed.stale
                ? "The worker isn't answering; showing its last known state"
                : "The worker's background loops, as they run · updates every 2 s · times UTC"}
        </p>
      </header>
      {agents.length === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-hidden={feed.kind === "loading"}>
          {["Watcher", "Liquidation scanner", "Ledger", "Telegram bot"].map((n) => (
            <div key={n} className="h-[300px] rounded-[14px] border border-line bg-surface p-4">
              <p className="text-[14px] font-semibold text-muted">{n}</p>
              <p className="mt-2 text-[13px] text-muted">{feed.kind === "loading" ? "…" : "No signal"}</p>
            </div>
          ))}
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {agents.map((a) => (
            <li key={a.id} className="min-w-0">
              <AgentCard a={a} serverNow={serverNow} animate={animate} flashId={a.id === "scanner" ? flashId : null} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AgentCard({ a, serverNow, animate, flashId }: { a: AgentStatus; serverNow: number; animate: boolean; flashId: string | null }) {
  const look = STATE_LOOK[a.state];
  const off = a.state === "disabled";
  return (
    <article
      aria-label={`${a.name}: ${look.label}`}
      className={`relative flex h-full flex-col overflow-hidden rounded-[14px] border bg-surface p-4 ${
        a.state === "error" ? "border-rose/60" : "border-line"
      } ${off ? "opacity-75" : ""}`}
    >
      {flashId && (
        <span
          key={flashId}
          aria-hidden="true"
          className="agent-flash pointer-events-none absolute inset-0 rounded-[14px] border-2 border-rose bg-rose/10"
        />
      )}
      <header className="flex items-center gap-2">
        <AgentIcon id={a.id} className={off ? "text-muted" : "text-filigree"} />
        <h3 className="min-w-0 flex-1 truncate text-[14.5px] font-semibold text-petal">{a.name}</h3>
        <span className={`inline-flex items-center gap-1.5 text-[12px] font-semibold ${look.text}`}>
          <StateDot state={a.state} animate={animate} />
          {look.label}
        </span>
      </header>

      <p className="mt-2.5 min-h-[2.9em] font-ui text-[13.5px] leading-snug tabular-nums text-petal" aria-live="off">
        <TypeOn text={a.task} animate={animate && !off} />
      </p>

      <CycleBar a={a} serverNow={serverNow} />

      <p className="mt-2 min-h-[2.6em] text-[12.5px] leading-snug text-muted">
        {a.lastRun ? (
          <>
            Last run: <span className="tabular-nums text-petal/85">{a.lastRun.summary}</span> · {ago(serverNow - a.lastRun.at)}
          </>
        ) : off ? (
          "Not running on this server."
        ) : (
          "No finished run since the worker started."
        )}
      </p>

      <Terminal ops={a.ops} animate={animate} />

      <Counters a={a} />
    </article>
  );
}

/** Current cycle: done/total while running, a countdown to the next run while waiting. */
function CycleBar({ a, serverNow }: { a: AgentStatus; serverNow: number }) {
  let width = 0;
  let label: ReactNode = null;
  let tone = "bg-filigree";
  let countdown = false;

  if (a.state === "running") {
    const elapsed = a.startedAt ? serverNow - a.startedAt : null;
    if (a.progress) {
      width = (a.progress.done / a.progress.total) * 100;
      label = `${a.progress.done}/${a.progress.total}${elapsed != null ? ` · ${(Math.max(0, elapsed) / 1000).toFixed(0)} s` : ""}`;
    } else {
      label = elapsed != null ? `running ${(Math.max(0, elapsed) / 1000).toFixed(0)} s` : "running";
    }
  } else if ((a.state === "waiting" || a.state === "error") && a.nextRunAt) {
    const left = a.nextRunAt - serverNow;
    // the wait started when the last run ended (if that is the wait we're in)
    const from = a.lastRun && a.lastRun.at <= a.nextRunAt ? a.lastRun.at : null;
    width = from != null && a.nextRunAt > from ? Math.max(0, Math.min(1, left / (a.nextRunAt - from))) * 100 : 0;
    tone = a.state === "error" ? "bg-rose" : "bg-moss";
    countdown = true;
    label = left > 0 ? `${a.state === "error" ? "retry" : "next run"} in ${inSeconds(left)}` : a.state === "error" ? "retrying…" : "starting…";
  } else if (a.state === "waiting") {
    label = "between runs";
  } else if (a.state === "disabled") {
    label = "off";
  }

  return (
    <div className="mt-2.5">
      <div
        className="h-1.5 overflow-hidden rounded-full bg-raised"
        role={a.progress && a.state === "running" ? "progressbar" : undefined}
        aria-valuemin={a.progress && a.state === "running" ? 0 : undefined}
        aria-valuemax={a.progress && a.state === "running" ? a.progress.total : undefined}
        aria-valuenow={a.progress && a.state === "running" ? a.progress.done : undefined}
      >
        <div
          className={`h-full rounded-full ${tone} ${countdown ? "" : "agent-bar"}`}
          style={{ width: `${width}%`, ...(countdown ? { transition: "width 1s linear" } : {}) }}
        />
      </div>
      <p className="mt-1 text-right text-[12px] tabular-nums text-muted">{label}</p>
    </div>
  );
}

/** The latest real operations, newest at the bottom. */
function Terminal({ ops, animate }: { ops: AgentStatus["ops"]; animate: boolean }) {
  // keys are time + text; drop exact repeats so keys stay unique
  const shown = ops.filter((o, i) => ops.findIndex((x) => x.at === o.at && x.text === o.text) === i).slice(-5);
  return (
    <div className="mt-2 rounded-[10px] border border-line/70 bg-night px-2.5 py-2">
      <ol
        className="flex h-[96px] flex-col justify-end overflow-hidden font-mono text-[10.5px] leading-[1.5] [mask-image:linear-gradient(to_bottom,transparent,#000_14px)]"
        aria-label="Latest operations"
      >
        {shown.length === 0 ? (
          <li className="text-muted">no operations yet</li>
        ) : (
          shown.map((o) => (
            <li
              key={`${o.at}-${o.text}`}
              title={`${utcTime(o.at)} UTC · ${o.text}`}
              className={`flex min-w-0 gap-1.5 ${animate ? "op-in" : ""}`}
            >
              <span aria-hidden="true" className="shrink-0 text-filigree/70">
                ›
              </span>
              <span className={`min-w-0 break-words ${o.ok ? "text-petal/90" : "text-rose"}`}>
                <span className="sr-only">{utcTime(o.at)} UTC: </span>
                {/* keep "407 ms" together when a line wraps */}
                {o.text.replace(/(\d) (ms|s)(?=$|\s)/g, "$1 $2")}
              </span>
            </li>
          ))
        )}
      </ol>
      <p className="mt-1 text-right font-mono text-[10.5px] tabular-nums text-muted/80">
        {shown.length ? `latest ${utcTime(shown[shown.length - 1].at)} UTC` : " "}
      </p>
    </div>
  );
}

function Counters({ a }: { a: AgentStatus }) {
  const since = a.todaySince ? new Date(a.todaySince) : null;
  const fromBoot = since && (since.getUTCHours() !== 0 || since.getUTCMinutes() !== 0 || since.getUTCSeconds() !== 0);
  return (
    <div className="mt-3 border-t border-line pt-2.5">
      <dl className="flex flex-wrap gap-x-5 gap-y-1">
        {COUNTER_LABELS[a.id].map(([key, label]) => (
          <div key={key} className="min-w-0">
            <dd className="text-[17px] font-bold leading-tight tabular-nums text-petal">{(a.today[key] ?? 0).toLocaleString("en-US")}</dd>
            <dt className="text-[11.5px] leading-snug text-muted">{label}</dt>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-[11px] text-muted/80">{fromBoot ? `since ${utcTime(a.todaySince).slice(0, 5)} UTC (worker start)` : "today, UTC"}</p>
    </div>
  );
}

/** New text types in at ~20 ms a character; the first text and reduced motion show at once. */
function TypeOn({ text, animate }: { text: string; animate: boolean }) {
  const [shown, setShown] = useState({ text, n: text.length });
  if (shown.text !== text) setShown({ text, n: animate ? 0 : text.length });
  useEffect(() => {
    if (!animate) return;
    const id = setInterval(() => {
      setShown((s) => {
        if (s.n >= s.text.length) {
          clearInterval(id);
          return s;
        }
        return { ...s, n: s.n + 1 };
      });
    }, 20);
    return () => clearInterval(id);
  }, [animate, text]);
  const n = animate ? Math.min(shown.n, text.length) : text.length;
  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {text.slice(0, n)}
        {n < text.length && <span className="text-filigree">▍</span>}
      </span>
    </>
  );
}

function AgentIcon({ id, className = "" }: { id: AgentId; className?: string }) {
  const common = {
    width: 17,
    height: 17,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className: `shrink-0 ${className}`,
  };
  switch (id) {
    case "watcher": // eye
      return (
        <svg {...common}>
          <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      );
    case "scanner": // flame
      return (
        <svg {...common}>
          <path d="M12 2.5c.6 3.2 4.8 5.4 4.8 10.2A4.8 4.8 0 0 1 12 17.5a4.8 4.8 0 0 1-4.8-4.8c0-2 1-3.4 2-4.4.2 1.4.9 2.4 1.9 2.9C11 8.4 11.2 5 12 2.5Z" />
          <path d="M12 21.5c-3.9 0-7-2.8-7-6.6" opacity=".55" />
        </svg>
      );
    case "ledger": // book
      return (
        <svg {...common}>
          <path d="M4 19.5V5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2Zm0 0A2 2 0 0 0 6 21.5h13" />
          <path d="M8.5 7.5h6M8.5 11h4" />
        </svg>
      );
    case "bot": // paper plane
      return (
        <svg {...common}>
          <path d="M21.5 3 10.2 13.8" />
          <path d="M21.5 3 15 21l-4.8-7.2L3 9.5 21.5 3Z" />
        </svg>
      );
  }
}
