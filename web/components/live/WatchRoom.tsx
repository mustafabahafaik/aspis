"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { AgentsResponse } from "@/lib/agents";
import { useAgents } from "@/lib/useAgents";
import type { ActivityEvent, ActivityKind, ActivityResponse, ActivityStats, Riskiest } from "@/lib/activity";
import type { AspisPosition } from "@/types/aspis";
import { fetchPositions } from "@/lib/api";
import { usdCompact } from "@/lib/format";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { AspisShield, type ShieldPulse } from "../AspisShield";
import { StatusShape, VERDICT, distanceText } from "../Status";
import { AgentsPanel } from "./AgentsPanel";

/**
 * The Watch room: Aspis's real work as it happens. Polls /api/activity every 5 s (the worker's
 * activity feed), backfills the last 30 minutes on first load, and /api/agents every 2 s (the
 * worker's four background loops). Nothing here is simulated.
 */
const POLL_MS = 5_000;
const AGENTS_POLL_MS = 2_000;
/** Key band: 90 s a turn (0.67 rpm) while every agent waits; 3× (2 rpm) while any of them works. */
const SPIN_IDLE = 1;
const SPIN_BUSY = 3;
const WINDOW_MS = 30 * 60_000;
const MAX_LOG = 120;
const LANES = ["SOL", "BTC", "ETH", "NVDA", "TSLA"] as const;
type Lane = (typeof LANES)[number] | "Other";

export const KIND: Record<ActivityKind, { label: string; color: string; badge: string }> = {
  poll: { label: "Poll", color: "var(--steel)", badge: "text-steel bg-steel/12 border-steel/30" },
  distance: { label: "Distance", color: "var(--amber)", badge: "text-amber bg-amber/12 border-amber/30" },
  liquidation: { label: "Liquidation", color: "var(--rose)", badge: "text-rose bg-rose/12 border-rose/35" },
  outcome: { label: "Ledger", color: "var(--moss)", badge: "text-moss bg-moss/12 border-moss/30" },
  alert: { label: "Alert", color: "var(--filigree)", badge: "text-filigree bg-filigree/12 border-filigree/30" },
  watch: { label: "Watch", color: "var(--petal)", badge: "text-petal bg-petal/8 border-petal/25" },
};

const utcTime = (t: number) => new Date(t).toISOString().slice(11, 19);
const laneOf = (e: ActivityEvent): Lane => ((LANES as readonly string[]).includes(e.symbol ?? "") ? (e.symbol as Lane) : "Other");

type Status = { kind: "loading" } | { kind: "live" } | { kind: "stale"; message: string } | { kind: "error"; message: string };

export function WatchRoom() {
  const reduced = useReducedMotion();
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [stats, setStats] = useState<ActivityStats | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [pulses, setPulses] = useState<ShieldPulse[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const reducedRef = useRef(reduced);
  useEffect(() => {
    reducedRef.current = reduced;
  }, [reduced]);
  // event ids that already sent a pulse (a liquidation can arrive from the agents and the feed)
  const pulsedRef = useRef(new Set<string>());
  const pulseTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const [flashId, setFlashId] = useState<string | null>(null);

  const pulse = useCallback((eventId: string, color: string, strong: boolean, delay = 0) => {
    if (pulsedRef.current.has(eventId)) return;
    pulsedRef.current.add(eventId);
    if (reducedRef.current) return;
    const id = `${eventId}-p`;
    const add = setTimeout(() => {
      setPulses((p) => [...p, { id, color, strong }]);
      const drop = setTimeout(() => setPulses((p) => p.filter((x) => x.id !== id)), 2_600);
      pulseTimers.current.add(drop);
    }, delay);
    pulseTimers.current.add(add);
  }, []);
  useEffect(() => {
    const timers = pulseTimers.current;
    return () => timers.forEach(clearTimeout);
  }, []);

  // the agents: when the scanner reports a new liquidation, flash its card and pulse the shield
  const onAgents = useCallback(
    (next: AgentsResponse, prev: AgentsResponse | null) => {
      const find = next.agents.find((a) => a.id === "scanner")?.lastFind;
      const before = prev?.agents.find((a) => a.id === "scanner")?.lastFind;
      if (!prev || !find) {
        if (find) pulsedRef.current.add(find.eventId); // already known on first load
        return;
      }
      if (find.eventId === before?.eventId) return;
      setFlashId(find.eventId);
      pulse(find.eventId, KIND.liquidation.color, true);
    },
    [pulse],
  );
  const agentsFeed = useAgents(AGENTS_POLL_MS, onAgents);
  const anyRunning =
    agentsFeed.kind === "live" && agentsFeed.data.agents.some((a) => a.state === "running");
  const shieldRef = useRef<HTMLElement>(null);
  useSpinRate(shieldRef, anyRunning ? SPIN_BUSY : SPIN_IDLE, !reduced);

  // clock for "N s ago" and the scrolling lanes
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, []);

  // the feed
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const seen = new Set<string>();
    let since = Date.now() - WINDOW_MS;
    let first = true;

    const run = async () => {
      try {
        const res = await fetch(`/api/activity?since=${since}`, { cache: "no-store", signal: controller.signal });
        const body = (await res.json().catch(() => ({}))) as Partial<ActivityResponse> & { message?: string };
        if (!res.ok) throw new Error(body.message ?? `HTTP ${res.status}`);
        if (!alive) return;
        const data = body as ActivityResponse;
        const incoming = data.events.filter((e) => !seen.has(e.id));
        incoming.forEach((e) => {
          seen.add(e.id);
          since = Math.max(since, e.rt);
        });
        if (incoming.length) {
          setEvents((prev) => [...incoming, ...prev].sort((a, b) => b.at - a.at).slice(0, 400));
        }
        setStats(data.stats);
        setFetchedAt(Date.now());
        setStatus({ kind: "live" });
        if (!first && incoming.length) {
          setFresh(new Set(incoming.map((e) => e.id)));
          incoming.slice(0, 4).forEach((e, i) => pulse(e.id, KIND[e.kind].color, e.kind === "liquidation", i * 320));
        } else if (first) {
          incoming.forEach((e) => pulsedRef.current.add(e.id));
        }
        first = false;
      } catch (err) {
        if (!alive || (err as Error).name === "AbortError") return;
        const message = (err as Error).message || "The Watch room can't reach the Aspis worker right now.";
        setStatus((s) => (s.kind === "live" || s.kind === "stale" ? { kind: "stale", message } : { kind: "error", message }));
      }
      if (alive) timer = setTimeout(run, POLL_MS);
    };
    void run();
    return () => {
      alive = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [pulse]);

  const inWindow = useMemo(() => events.filter((e) => e.at >= now - WINDOW_MS), [events, now]);
  const log = inWindow.slice(0, MAX_LOG);
  const watching = stats?.walletsWatched ?? null;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h1 className="font-display text-[44px] italic leading-none text-petal md:text-[52px]">Watch room</h1>
          <p className="mt-2 max-w-[44rem] text-[15px] leading-relaxed text-muted">
            What Aspis is doing right now: wallet polls, positions crossing a distance threshold, liquidations on
            Phoenix, ledger outcomes and Telegram alerts. Every event is real; times are UTC.
          </p>
        </div>
        <FeedBadge status={status} fetchedAt={fetchedAt} now={now} />
      </div>

      <AgentsPanel feed={agentsFeed} now={now} animate={!reduced} flashId={flashId} />

      <div className="mt-6 grid gap-4 lg:h-[clamp(480px,calc(100svh-430px),760px)] lg:grid-cols-[minmax(0,370px)_minmax(0,1fr)_minmax(0,320px)]">
        {/* center: the shield */}
        <section
          ref={shieldRef}
          aria-label="Shield"
          className="relative order-1 flex flex-col items-center justify-center overflow-hidden rounded-[14px] border border-line bg-surface px-4 py-6 lg:order-2"
        >
          <AspisShield
            idle={!reduced}
            pulses={pulses}
            title={`Aspis shield; each event sends a ring out${anyRunning ? "; turning faster while an agent works" : ""}`}
            className="h-[210px] w-[210px] sm:h-[260px] sm:w-[260px] lg:h-[min(380px,70%)] lg:w-[min(380px,70%)]"
          />
          <p className="mt-5 text-center font-display text-[24px] italic leading-tight text-petal">
            {watching != null ? `Watching ${watching.toLocaleString("en-US")} wallet${watching === 1 ? "" : "s"}` : "Watching Phoenix"}
          </p>
          <ul className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1.5 text-[12.5px] text-muted" aria-label="Event colours">
            {(Object.keys(KIND) as ActivityKind[]).map((k) => (
              <li key={k} className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ background: KIND[k].color }} aria-hidden="true" />
                {KIND[k].label}
              </li>
            ))}
          </ul>
        </section>

        {/* right: counters + riskiest */}
        <section aria-label="Counters" className="order-2 flex flex-col gap-4 lg:order-3 lg:overflow-y-auto">
          <Counters stats={stats} now={now} />
          <RiskiestCard r={stats?.riskiest ?? null} />
        </section>

        {/* left: the log */}
        <section
          aria-label="Event log"
          className="order-3 flex max-h-[520px] min-h-[280px] flex-col overflow-hidden rounded-[14px] border border-line bg-surface lg:order-1 lg:max-h-none"
        >
          <header className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-[14px] font-semibold text-petal">Event log</h2>
            <span className="text-[12px] tabular-nums text-muted">last 30 min · {inWindow.length}</span>
          </header>
          {status.kind === "error" ? (
            <p className="px-4 py-6 text-[14px] leading-relaxed text-muted">{status.message}</p>
          ) : status.kind === "loading" ? (
            <p className="px-4 py-6 text-[14px] text-muted">Reading the feed…</p>
          ) : log.length === 0 ? (
            <p className="px-4 py-8 text-center font-display text-[22px] italic leading-snug text-petal">
              Quiet right now — Aspis is watching {watching ?? "its"} wallet{watching === 1 ? "" : "s"}.
            </p>
          ) : (
            <ol className="flex-1 overflow-y-auto" aria-live="polite" aria-relevant="additions">
              {log.map((e) => (
                <LogRow key={e.id} e={e} isNew={fresh.has(e.id) && !reduced} />
              ))}
            </ol>
          )}
        </section>
      </div>

      <Lanes events={inWindow} now={reduced ? (fetchedAt ?? now) : now} animate={!reduced} />
    </div>
  );
}

/**
 * Eases the shield's key-band rotation to `rate` × its base speed, keeping its angle (a CSS
 * animation's playbackRate changes speed without a jump).
 */
function useSpinRate(ref: RefObject<HTMLElement | null>, rate: number, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const anim = ref.current?.querySelector(".shield-key-spin")?.getAnimations?.()[0];
    if (!anim) return;
    const from = anim.playbackRate;
    if (from === rate) return;
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / 1_800);
      anim.playbackRate = from + (rate - from) * (1 - (1 - k) ** 3);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ref, rate, enabled]);
}

function FeedBadge({ status, fetchedAt, now }: { status: Status; fetchedAt: number | null; now: number }) {
  const ago = fetchedAt ? Math.max(0, Math.round((now - fetchedAt) / 1000)) : null;
  const live = status.kind === "live";
  return (
    <p className="inline-flex h-11 items-center gap-2 text-[13px] text-muted" role="status">
      <span
        className={`h-2 w-2 rounded-full ${live ? "bg-moss" : status.kind === "loading" ? "bg-muted" : "bg-amber"}`}
        aria-hidden="true"
      />
      {status.kind === "loading"
        ? "Connecting…"
        : status.kind === "error"
          ? "Offline"
          : live
            ? `Live · updated ${ago != null && ago > 0 ? `${ago} s ago` : "just now"}`
            : `Reconnecting… last update ${ago ?? "?"} s ago`}
    </p>
  );
}

function LogRow({ e, isNew }: { e: ActivityEvent; isNew: boolean }) {
  const k = KIND[e.kind];
  return (
    <li
      className={`grid grid-cols-[58px_auto_minmax(0,1fr)] items-start gap-x-2.5 gap-y-0.5 border-b border-line/70 px-4 py-2.5 text-[13px] leading-snug ${
        isNew ? "log-in" : ""
      }`}
    >
      <time dateTime={new Date(e.at).toISOString()} className="pt-[2px] font-mono text-[11.5px] tabular-nums text-muted">
        {utcTime(e.at)}
      </time>
      <span className={`inline-flex h-[20px] items-center rounded-full border px-2 text-[11px] font-semibold ${k.badge}`}>{k.label}</span>
      <span className="flex min-w-0 items-start gap-2">
        <span className="line-clamp-2 min-w-0 flex-1 text-petal">{e.text}</span>
        {e.usd != null && e.kind === "liquidation" && (
          <span className="shrink-0 font-semibold tabular-nums text-rose">{usdCompact(e.usd)}</span>
        )}
      </span>
    </li>
  );
}

function Counters({ stats, now }: { stats: ActivityStats | null; now: number }) {
  const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));
  const pollAgo = stats?.lastPollAt ? Math.max(0, Math.round((now - Date.parse(stats.lastPollAt)) / 1000)) : null;
  const rows: { label: string; value: string; note?: string }[] = [
    { label: "Wallets watched", value: n(stats?.walletsWatched) },
    { label: "Positions tracked", value: n(stats?.positionsTracked), note: "last poll" },
    { label: "Liquidations seen today", value: n(stats?.liquidationsToday), note: "UTC day" },
    { label: "Alerts sent today", value: n(stats?.alertsToday), note: "Telegram, UTC day" },
    {
      label: "Last poll",
      value: pollAgo == null ? "—" : pollAgo < 90 ? `${pollAgo} s ago` : `${Math.round(pollAgo / 60)} min ago`,
      note: stats?.lastPollMs != null ? `took ${(stats.lastPollMs / 1000).toFixed(1)} s` : undefined,
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-[14px] border border-line bg-line">
      {rows.map((r, i) => (
        <div key={r.label} className={`bg-surface px-4 py-2.5 ${i === rows.length - 1 ? "col-span-2" : ""}`}>
          <dt className="text-[12.5px] text-muted">{r.label}</dt>
          <dd className="mt-0.5">
            <span className="block text-[24px] font-bold leading-tight tabular-nums text-petal">{r.value}</span>
            {r.note && <span className="block text-[12px] leading-snug text-muted">{r.note}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The closest-to-liquidation position the watcher saw; the verdict comes from the real pipeline. */
function RiskiestCard({ r }: { r: Riskiest | null }) {
  const [p, setP] = useState<{ key: string; pos: AspisPosition | null } | null>(null);
  const key = r ? `${r.wallet}/${r.positionId}` : null;

  useEffect(() => {
    if (!r || !key) return;
    let alive = true;
    const controller = new AbortController();
    const load = () =>
      fetchPositions(r.wallet, controller.signal).then(
        (d) => alive && setP({ key, pos: d.positions.find((x) => x.id === r.positionId) ?? null }),
        () => undefined,
      );
    void load();
    const id = setInterval(load, 60_000);
    return () => {
      alive = false;
      controller.abort();
      clearInterval(id);
    };
    // r changes object identity every poll; the key is what matters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!r) {
    return (
      <div className="rounded-[14px] border border-line bg-surface p-4 text-[14px] text-muted">
        Riskiest position: none with a liquidation price in the last poll.
      </div>
    );
  }
  const pos = p && p.key === key ? p.pos : null;
  const light = pos?.light ?? null;
  const distance = pos?.distanceToLiqPct ?? r.distancePct;
  return (
    <div className={`rounded-[14px] border bg-surface p-4 ${light === "red" ? "border-rose" : "border-line"}`}>
      <p className="text-[12.5px] text-muted">Riskiest tracked position right now</p>
      <p className="mt-1 flex items-baseline gap-2 font-display text-[26px] italic leading-tight text-petal">
        {light ? (
          <>
            <StatusShape light={light} size={12} className="translate-y-[-2px]" />
            <span>
              <span className={VERDICT[light].text}>{VERDICT[light].word}</span> — {distanceText(distance)} away
            </span>
          </>
        ) : (
          <span>{distanceText(distance)} from liquidation</span>
        )}
      </p>
      <p className="mt-1 text-[13.5px] text-muted">
        {r.symbol} {r.side} · <span className="font-mono">{r.wallet.slice(0, 4)}…{r.wallet.slice(-4)}</span>
        {r.notionalUsd != null ? ` · ${usdCompact(r.notionalUsd)}` : ""}
      </p>
      <Link
        href={`/w/${r.wallet}/${encodeURIComponent(r.positionId)}`}
        className="mt-2 -ml-1 inline-flex h-11 items-center px-1 text-[14px] font-semibold text-filigree underline decoration-filigree/40 underline-offset-4 transition hover:decoration-filigree"
      >
        Open its live view →
      </Link>
      <p className="text-[12px] leading-snug text-muted">From the radar watchlist (public wallets).</p>
    </div>
  );
}

/** One lane per market, the last 30 minutes, scrolling left in real time. */
function Lanes({ events, now, animate }: { events: ActivityEvent[]; now: number; animate: boolean }) {
  const start = now - WINDOW_MS;
  const x = (t: number) => ((t - start) / WINDOW_MS) * 100;
  // gridlines on whole 5-minute marks
  const ticks: number[] = [];
  const step = 5 * 60_000;
  for (let t = Math.ceil(start / step) * step; t <= now; t += step) ticks.push(t);
  const byLane = new Map<Lane, ActivityEvent[]>();
  for (const e of events) {
    const l = laneOf(e);
    byLane.set(l, [...(byLane.get(l) ?? []), e]);
  }
  const lanes: Lane[] = [...LANES, "Other"];
  const move = animate ? "transition-[left] duration-1000 ease-linear" : "";

  return (
    <section aria-label="Timeline, last 30 minutes" className="mt-4 rounded-[14px] border border-line bg-surface px-3 pb-3 pt-3 sm:px-4">
      <header className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <h2 className="text-[14px] font-semibold text-petal">Timeline</h2>
        <span className="text-[12px] text-muted">last 30 minutes, one lane per market · hover a block for details</span>
      </header>
      <div className="relative">
        {lanes.map((lane) => (
          <div key={lane} className="flex h-7 items-stretch border-b border-line/70 last:border-b-0">
            <span className="flex w-12 shrink-0 items-center text-[12px] font-semibold text-muted sm:w-14">{lane}</span>
            <div className="relative flex-1">
              {ticks.map((t) => (
                <span key={t} className={`absolute inset-y-0 w-px bg-line/70 ${move}`} style={{ left: `${x(t)}%` }} aria-hidden="true" />
              ))}
              {(byLane.get(lane) ?? []).map((e) => (
                <LaneBlock key={e.id} e={e} left={x(e.at)} move={move} />
              ))}
            </div>
          </div>
        ))}
        {/* the playhead: now */}
        <span className="pointer-events-none absolute -top-1 bottom-0 right-0 w-[2px] rounded bg-filigree" aria-hidden="true" />
      </div>
      <div className="relative ml-12 mt-1 h-4 text-[11px] tabular-nums text-muted sm:ml-14">
        {ticks.map((t) => (
          <span key={t} className={`absolute -translate-x-1/2 ${move}`} style={{ left: `${x(t)}%` }}>
            {new Date(t).toISOString().slice(11, 16)}
          </span>
        ))}
      </div>
    </section>
  );
}

function LaneBlock({ e, left, move }: { e: ActivityEvent; left: number; move: string }) {
  const k = KIND[e.kind];
  const alignRight = left > 65;
  return (
    <button
      type="button"
      className={`group absolute inset-y-1.5 w-[7px] -translate-x-1/2 rounded-[2px] focus-visible:z-20 ${move}`}
      style={{ left: `${Math.max(0.4, Math.min(99.6, left))}%`, background: k.color }}
      aria-label={`${utcTime(e.at)} UTC, ${k.label}: ${e.text}`}
    >
      <span
        role="tooltip"
        className={`pointer-events-none absolute bottom-[calc(100%+8px)] z-30 hidden w-[260px] rounded-[10px] border border-line bg-raised px-3 py-2 text-left text-[12.5px] leading-snug text-petal shadow-xl group-hover:block group-focus-visible:block ${
          alignRight ? "right-0" : "left-0"
        }`}
      >
        <span className="font-mono text-[11px] text-muted">{utcTime(e.at)} UTC</span>{" "}
        <span className="font-semibold" style={{ color: k.color }}>
          {k.label}
        </span>
        <span className="mt-0.5 block">{e.text}</span>
        {e.usd != null && e.kind === "liquidation" && <span className="mt-0.5 block font-semibold text-rose">{usdCompact(e.usd)}</span>}
      </span>
    </button>
  );
}
