"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { PipelineStep } from "@/types/aspis";
import { shortWallet } from "@/lib/format";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { AspisShield, SHIELD_PARTS } from "./AspisShield";

/**
 * The agent console: Aspis's real pipeline for one wallet, step by step, as /api/positions/stream
 * reports it. While it runs, a wireframe shield draws itself (one more part per finished step) next
 * to a console that types each step. When the last event lands the shield flashes gold once and the
 * console folds into a "How Aspis computed this" disclosure that shows the same trace.
 */
export interface TraceState {
  steps: PipelineStep[];
  running: boolean;
  /** Server-measured total, from the final event; null when the plain request was used. */
  totalMs: number | null;
  /** False when streaming failed and the page fell back to the plain request. */
  streamed: boolean;
}

export const emptyTrace = (): TraceState => ({ steps: [], running: true, totalMs: null, streamed: true });

const FLASH_MS = 950;
const VISIBLE_LINES = 9;

/**
 * How much of the shield is drawn. The first three steps (wallet, market stats, trader state) each
 * complete one part; the per-position steps share the rest, since their count is only known once the
 * trader state is read. Never goes backwards.
 */
function drawnShare(steps: PipelineStep[]): number {
  const n = steps.length;
  if (n <= 3) return n / SHIELD_PARTS;
  const expected = steps[n - 1].expected;
  const rest = Math.max(expected - 3, 1);
  return (3 + ((n - 3) / rest) * (SHIELD_PARTS - 3)) / SHIELD_PARTS;
}

export function stepText(s: PipelineStep): string {
  return `${s.label} … ${s.result}`;
}

function msText(s: PipelineStep): string {
  if (s.status === "skip") return "";
  return `${s.ms < 1 ? "<1" : s.ms.toLocaleString("en-US")} ms${s.cached ? ", cached" : ""}`;
}

export function PipelineTrace({
  wallet,
  trace,
  className = "",
  only,
}: {
  wallet: string;
  trace: TraceState;
  className?: string;
  /** Render just one phase: the live console ("live", until it folds) or the folded disclosure ("done"). */
  only?: "live" | "done";
}) {
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<"live" | "flash" | "collapsed">(trace.running ? "live" : "collapsed");

  // finished: flash once, then fold into the disclosure
  useEffect(() => {
    if (trace.running || phase !== "live") return;
    const t = setTimeout(() => setPhase(reduced ? "collapsed" : "flash"), 0);
    return () => clearTimeout(t);
  }, [trace.running, phase, reduced]);
  useEffect(() => {
    if (phase !== "flash") return;
    const t = setTimeout(() => setPhase("collapsed"), FLASH_MS);
    return () => clearTimeout(t);
  }, [phase]);

  if (phase === "collapsed") {
    if (!trace.steps.length || only === "live") return null;
    return <TraceDisclosure trace={trace} className={className} />;
  }
  if (only === "done") return null;
  return <LiveConsole wallet={wallet} trace={trace} flash={phase === "flash"} animate={!reduced} className={className} />;
}

function LiveConsole({
  wallet,
  trace,
  flash,
  animate,
  className,
}: {
  wallet: string;
  trace: TraceState;
  flash: boolean;
  animate: boolean;
  className: string;
}) {
  const { steps, running } = trace;
  const progress = running ? Math.min(drawnShare(steps), 0.97) : 1;
  const failed = steps.some((s) => s.status === "error") && !running && trace.totalMs == null;
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(id);
  }, [running]);

  return (
    <section
      aria-label={`Aspis reading ${shortWallet(wallet)}`}
      aria-busy={running}
      className={`rounded-[14px] border border-line bg-surface p-4 sm:p-5 ${className}`}
    >
      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start sm:gap-5">
        <AspisShield
          progress={progress}
          flash={flash}
          error={failed}
          className="h-[120px] w-[120px] shrink-0 sm:h-[136px] sm:w-[136px]"
        />
        <div className="w-full min-w-0 flex-1">
          <p className="flex items-baseline justify-between gap-3 text-[13px] text-muted">
            <span>
              Reading <span className="font-mono text-petal">{shortWallet(wallet)}</span> on Phoenix
            </span>
            <span className="tabular-nums">
              {running
                ? `${((now - startedAt) / 1000).toFixed(1)} s`
                : trace.totalMs != null
                  ? `done in ${trace.totalMs.toLocaleString("en-US")} ms`
                  : "done"}
            </span>
          </p>
          <ol
            className="console-fade mt-2 flex h-[188px] flex-col justify-end overflow-hidden font-ui text-[13px] leading-[1.55] tabular-nums"
            aria-live="polite"
          >
            {steps.slice(-VISIBLE_LINES).map((s) => (
              <ConsoleLine key={s.id} step={s} animate={animate} />
            ))}
            {running && (
              <li className="flex gap-2 text-muted" aria-hidden="true">
                <span className="text-filigree">›</span>
                <span className="trace-dots">…</span>
              </li>
            )}
          </ol>
        </div>
      </div>
    </section>
  );
}

function StatusMark({ status }: { status: PipelineStep["status"] }) {
  if (status === "error")
    return (
      <svg width="12" height="12" viewBox="0 0 12 12" aria-label="failed" className="mt-[4px] shrink-0">
        <path d="M2.5 2.5 9.5 9.5M9.5 2.5 2.5 9.5" stroke="var(--rose)" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  if (status === "skip")
    return (
      <svg width="12" height="12" viewBox="0 0 12 12" aria-label="skipped" className="mt-[4px] shrink-0">
        <path d="M2.5 6h7" stroke="var(--muted)" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-label="done" className="mt-[4px] shrink-0">
      <path d="M2 6.4 4.8 9 10 3" fill="none" stroke="var(--filigree)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ConsoleLine({ step, animate }: { step: PipelineStep; animate: boolean }) {
  const text = stepText(step);
  const ms = msText(step);
  return (
    <li className={`flex gap-2 ${animate ? "trace-line" : ""}`}>
      <span aria-hidden="true" className="text-filigree">
        ›
      </span>
      <span className={`min-w-0 flex-1 ${step.status === "error" ? "text-rose" : "text-petal"}`}>
        <span className="sr-only">{text}</span>
        <span aria-hidden="true">
          <Typed text={text} animate={animate} after={ms ? <span className="text-muted"> ({ms})</span> : null} />
        </span>
        {ms && <span className="sr-only"> ({ms})</span>}
      </span>
      <StatusMark status={step.status} />
    </li>
  );
}

/** Types the text out over about half a second, then shows `after`; all at once without animation. */
function Typed({ text, animate, after }: { text: string; animate: boolean; after?: ReactNode }) {
  const [n, setN] = useState(animate ? 0 : text.length);
  useEffect(() => {
    if (!animate) return;
    const per = Math.max(1, Math.ceil(text.length / 28));
    const id = setInterval(() => {
      setN((v) => {
        const next = Math.min(text.length, v + per);
        if (next >= text.length) clearInterval(id);
        return next;
      });
    }, 16);
    return () => clearInterval(id);
  }, [animate, text]);
  const complete = !animate || n >= text.length;
  return (
    <>
      {complete ? text : text.slice(0, n)}
      {complete && after}
    </>
  );
}

/** The finished trace, folded: re-openable, shows every step with its measured time. */
export function TraceDisclosure({ trace, className = "" }: { trace: TraceState; className?: string }) {
  const { steps, totalMs, streamed } = trace;
  return (
    <details className={`group rounded-[14px] border border-line bg-surface ${className}`}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-[14px] px-4 py-2.5 text-[14px] text-petal [&::-webkit-details-marker]:hidden">
        <AspisShield className="h-6 w-6 shrink-0" />
        <span className="font-semibold">How Aspis computed this</span>
        <span className="text-[13px] tabular-nums text-muted">
          {steps.length} steps{totalMs != null ? ` · ${totalMs.toLocaleString("en-US")} ms` : ""}
        </span>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="ml-auto shrink-0 transition group-open:rotate-180">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="var(--muted)" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </summary>
      <div className="border-t border-line px-4 pb-4 pt-3">
        <ol className="space-y-1 font-ui text-[13px] leading-[1.55] tabular-nums">
          {steps.map((s) => (
            <ConsoleLine key={s.id} step={s} animate={false} />
          ))}
        </ol>
        <p className="mt-3 text-[12.5px] leading-relaxed text-muted">
          {streamed
            ? "Each step is real work on the Aspis server, timed as it ran. “Cached” means Phoenix's answer came from Aspis's few-second cache."
            : "The live trace was interrupted, so this page finished loading with a plain request; the steps above are the ones that streamed."}{" "}
          Numbers refresh every 15 s; this trace is from the first load.
        </p>
      </div>
    </details>
  );
}
