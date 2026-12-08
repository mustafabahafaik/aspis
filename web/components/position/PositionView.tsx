"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import type { AspisPosition } from "@/types/aspis";
import { fetchPositions, streamPositions } from "@/lib/api";
import { isValidWallet, price, shortWallet, usdCompact, usdExact } from "@/lib/format";
import { bookEndsNote, lowerBoundMark } from "@/lib/engine";
import {
  distanceStep,
  fundingFlipped,
  initialFired,
  lightWorsened,
  severityFor,
  waveThreshold,
  type Alert,
} from "@/lib/alerts";
import { useLiveFeed, type LiveCandle, type LiveTrade } from "@/lib/useLiveFeed";
import { useReducedMotion } from "@/lib/useReducedMotion";
import type { LiquidationFill } from "@/app/api/fills/route";
import type { PublicLedger } from "@/lib/ledger";
import { ReduceSheet, type Fraction } from "../ReduceActions";
import { slant, SlantLabel } from "../Slant";
import { StatusShape, VERDICT, verdict } from "../Status";
import { ExternalIcon } from "../icons";
import { PipelineTrace, emptyTrace, type TraceState } from "../PipelineTrace";
import { PriceChart, type ChartMarker } from "./PriceChart";
import { ShieldMeter } from "./ShieldMeter";
import { Toasts } from "./Toasts";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "";
const POLL_MS = 15_000;
const FILLS_MS = 30_000;
const WINDOW_MS = 60_000;
/** A minute of flow against the position this big (share of today's biggest burst) gets a chart marker. */
const FLOW_MARKER_OF_BURST = 0.25;
const MUTE_KEY = "aspis:alerts-muted";

type Flow = { at: number; usd: number; sim: boolean };

type Load =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "missing" }
  | { status: "ready"; p: AspisPosition; fetchedAt: number };

export function PositionView() {
  const params = useParams<{ wallet: string; positionId: string }>();
  const wallet = decodeURIComponent(params.wallet ?? "").trim();
  const positionId = decodeURIComponent(params.positionId ?? "");
  const demo = useSearchParams().get("demo") === "1";
  if (!isValidWallet(wallet)) {
    return <Panel title="That doesn't look like a Solana address" body="Check the link, or look up another wallet." href="/start" cta="Check another wallet" />;
  }
  return <LivePosition key={`${wallet}/${positionId}`} wallet={wallet} positionId={positionId} demo={demo} />;
}

// ---------- small client stores ----------

function subscribeMute(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener("aspis:mute", cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener("aspis:mute", cb);
  };
}
const readMute = () => localStorage.getItem(MUTE_KEY) === "1";
function setMute(v: boolean) {
  localStorage.setItem(MUTE_KEY, v ? "1" : "0");
  window.dispatchEvent(new Event("aspis:mute"));
}

function subscribeNarrow(cb: () => void) {
  const mq = window.matchMedia("(max-width: 767px)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
const readNarrow = () => window.matchMedia("(max-width: 767px)").matches;

// ---------- the view ----------

function LivePosition({ wallet, positionId, demo }: { wallet: string; positionId: string; demo: boolean }) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  // The first load streams the pipeline (agent console); the 15 s polls use the plain request.
  const [trace, setTrace] = useState<TraceState>(emptyTrace);
  const streamed = useRef(false);
  // Keep the console up until its gold flash has played, then show the position.
  const [revealed, setRevealed] = useState(false);
  const reducedMotion = useReducedMotion();
  useEffect(() => {
    if (trace.running || revealed) return;
    const t = setTimeout(() => setRevealed(true), reducedMotion || !trace.steps.length ? 0 : 950);
    return () => clearTimeout(t);
  }, [trace.running, trace.steps.length, revealed, reducedMotion]);
  const [candles, setCandles] = useState<LiveCandle[]>([]);
  const [live, setLive] = useState<LiveCandle | null>(null);
  const [mark, setMark] = useState<number | null>(null);
  const [liqFills, setLiqFills] = useState<LiquidationFill[]>([]);
  const [ledgerMarks, setLedgerMarks] = useState<ChartMarker[]>([]);
  const [flowMarks, setFlowMarks] = useState<ChartMarker[]>([]);
  const [flow, setFlow] = useState({ usd: 0, sim: false });
  const [log, setLog] = useState<Alert[]>([]);
  const [toasts, setToasts] = useState<Alert[]>([]);
  const [pulse, setPulse] = useState(0);
  const [sheet, setSheet] = useState<Fraction | null>(null);
  const [candleNonce, setCandleNonce] = useState(0);
  const [simulating, setSimulating] = useState(false);
  const router = useRouter();
  const muted = useSyncExternalStore(subscribeMute, readMute, () => false);
  const compact = useSyncExternalStore(subscribeNarrow, readNarrow, () => false);
  const chartBox = useRef<HTMLDivElement>(null);

  const pRef = useRef<AspisPosition | null>(null);
  const mutedRef = useRef(muted);
  const flows = useRef<Flow[]>([]);
  const minuteFlow = useRef(new Map<number, { usd: number; sim: boolean }>());
  const fired = useRef<number[] | null>(null);
  const prevLight = useRef<AspisPosition["light"] | null>(null);
  const prevFunding = useRef<number | null>(null);
  const waveArmed = useRef(true);
  const seenFills = useRef<Set<string> | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const p = load.status === "ready" ? load.p : null;
  const symbol = p?.symbol ?? positionId.split("-")[0] ?? null;
  const against = p?.side === "short" ? "buy" : "sell";

  const pushAlert = useCallback((a: Omit<Alert, "id" | "at">) => {
    const full: Alert = { ...a, id: `a${++seq.current}`, at: Date.now() };
    setLog((l) => [...l, full]);
    if (!mutedRef.current) setToasts((t) => [...t, full]);
    if (full.severity === "danger") setPulse((n) => n + 1);
  }, []);

  /** Distance-level crossings, from a poll or a live mark. */
  const checkDistance = useCallback(
    (pos: AspisPosition, d: number | null) => {
      if (fired.current === null) {
        fired.current = initialFired(d);
        return;
      }
      const step = distanceStep(fired.current, d);
      fired.current = step.fired;
      if (!step.crossed.length || d === null) return;
      const level = Math.min(...step.crossed);
      const flowWord = pos.side === "long" ? "selling" : "buying";
      pushAlert({
        kind: "distance",
        severity: level <= 3 ? "danger" : "watch",
        title: `${pos.symbol} ${pos.side} is ${d.toFixed(1)}% from liquidation`,
        detail:
          pos.shield.usdToLiq != null
            ? `Crossed ${level}%. ${pos.shield.shieldIsLowerBound ? "At least" : "About"} ${usdCompact(pos.shield.usdToLiq)} of ${flowWord} stands between the price and ${price(pos.liqPrice)}.`
            : `Crossed ${level}%. Liquidation is at ${price(pos.liqPrice)}.`,
        action: "reduce",
      });
    },
    [pushAlert],
  );

  // ---- positions poll (15 s): the position, its wall, and the poll-based alerts ----
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const run = () => {
      const request = streamed.current
        ? fetchPositions(wallet, controller.signal)
        : streamPositions(
            wallet,
            (step) => {
              if (alive) setTrace((t) => ({ ...t, steps: [...t.steps, step] }));
            },
            controller.signal,
          ).then((r) => {
            if (alive) setTrace((t) => ({ ...t, running: false, totalMs: r.totalMs, streamed: r.streamed }));
            return r.data;
          });
      streamed.current = true;
      request.then(
        (data) => {
          if (!alive) return;
          const pos = data.positions.find((x) => x.id === positionId) ?? null;
          if (!pos) {
            setLoad((l) => (l.status === "ready" ? l : { status: "missing" }));
          } else {
            const prev = pRef.current;
            pRef.current = pos;
            setLoad({ status: "ready", p: pos, fetchedAt: Date.now() });
            if (prev) {
              if (prevLight.current && lightWorsened(prevLight.current, pos.light)) {
                pushAlert({
                  kind: "light",
                  severity: severityFor(pos.light),
                  title: `${VERDICT[prevLight.current].word} → ${VERDICT[pos.light].word}`,
                  detail: `${pos.symbol} ${pos.side}: ${verdict(pos).rest.slice(3)}${
                    pos.shield.usdToLiq != null ? `; shield ${lowerBoundMark(pos.shield)}${usdCompact(pos.shield.usdToLiq)}` : ""
                  }.`,
                  action: pos.light === "red" ? "reduce" : "view",
                });
              }
              if (fundingFlipped(prevFunding.current, pos.funding.usdPerDay)) {
                pushAlert({
                  kind: "funding",
                  severity: "watch",
                  title: "Funding turned against you",
                  detail: `You now pay ${usdExact(Math.abs(pos.funding.usdPerDay ?? 0))} a day to hold this ${pos.side}.`,
                  action: "view",
                });
              }
            }
            checkDistance(pos, pos.distanceToLiqPct);
            prevLight.current = pos.light;
            prevFunding.current = pos.funding.usdPerDay;
          }
          timer = setTimeout(run, POLL_MS);
        },
        (err: Error) => {
          if (!alive || err.name === "AbortError") return;
          setLoad((l) => (l.status === "ready" ? l : { status: "error", message: err.message }));
          timer = setTimeout(run, POLL_MS);
        },
      );
    };
    run();
    return () => {
      alive = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [wallet, positionId, pushAlert, checkDistance]);

  // ---- candle history (again after a reconnect) ----
  useEffect(() => {
    if (!symbol) return;
    let alive = true;
    fetch(`${API_BASE}/api/candles?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { candles: LiveCandle[] }) => alive && setCandles(d.candles))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [symbol, candleNonce]);

  // ---- liquidation fills in this market (30 s) ----
  useEffect(() => {
    if (!symbol) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      fetch(`${API_BASE}/api/fills?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((d: { liquidations: LiquidationFill[] }) => {
          if (!alive) return;
          setLiqFills(d.liquidations);
          const fresh = seenFills.current ? d.liquidations.filter((f) => !seenFills.current!.has(f.signature)) : [];
          seenFills.current = new Set([...(seenFills.current ?? []), ...d.liquidations.map((f) => f.signature)]);
          for (const f of fresh) {
            if (Date.now() / 1000 - f.time > 600) continue;
            pushAlert({
              kind: "liquidation",
              severity: "watch",
              title: `Liquidation in ${symbol}: ${usdCompact(f.usd)}`,
              detail: `A ${f.side === "sell" ? "long" : "short"} was force-closed at ${price(f.price)}${
                f.side === against ? ", pushing the price toward your liquidation" : ""
              }.`,
              action: "view",
            });
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (alive) timer = setTimeout(run, FILLS_MS);
        });
    };
    run();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [symbol, against, pushAlert]);

  // ---- this position's alerts from the public ledger (once) ----
  useEffect(() => {
    if (!p) return;
    const short = shortWallet(wallet);
    let alive = true;
    fetch(`${API_BASE}/api/ledger`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: PublicLedger | null) => {
        if (!alive || !d) return;
        setLedgerMarks(
          d.events
            .filter((e) => e.wallet === short && e.symbol === p.symbol && e.side === p.side)
            .map((e) => ({
              time: Math.floor(Date.parse(e.ts) / 1000),
              kind: "alert" as const,
              text: e.distanceToLiqPct != null ? `Aspis alert ${e.distanceToLiqPct.toFixed(1)}%` : "Aspis alert",
            })),
        );
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // the ledger only needs fetching once the position is known
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p?.id, wallet]);

  // ---- live feed: one WebSocket for this view ----
  const onTrades = useCallback(
    (ts: LiveTrade[]) => {
      const pos = pRef.current;
      if (!pos) return;
      const side = pos.side === "long" ? "sell" : "buy";
      for (const t of ts) {
        if (t.side !== side) continue;
        flows.current.push({ at: Date.now(), usd: t.usd, sim: false });
        const minute = Math.floor(t.at / 60_000) * 60;
        const m = minuteFlow.current.get(minute) ?? { usd: 0, sim: false };
        m.usd += t.usd;
        minuteFlow.current.set(minute, m);
      }
    },
    [],
  );
  const status = useLiveFeed(symbol, {
    onCandle: setLive,
    onTrades,
    onMarket: ({ markPx }) => {
      if (markPx === null) return;
      setMark(markPx);
      const pos = pRef.current;
      if (pos?.liqPrice != null) {
        const d = ((pos.side === "long" ? markPx - pos.liqPrice : pos.liqPrice - markPx) / markPx) * 100;
        checkDistance(pos, Math.round(d * 100) / 100);
      }
    },
    onReconnect: () => setCandleNonce((n) => n + 1),
  });

  // ---- 1 s tick: rolling 60 s flow, sell-wave alerts, flow markers ----
  useEffect(() => {
    const t = setInterval(() => {
      const now = Date.now();
      flows.current = flows.current.filter((f) => now - f.at <= WINDOW_MS);
      const usd = flows.current.reduce((s, f) => s + f.usd, 0);
      const sim = flows.current.some((f) => f.sim);
      setFlow((old) => (Math.abs(old.usd - usd) < 0.5 && old.sim === sim ? old : { usd, sim }));

      const pos = pRef.current;
      if (!pos) return;
      const thr = waveThreshold(pos.shield.biggestBurstUsd, pos.shield.usdToLiq);
      if (thr !== null) {
        if (waveArmed.current && usd >= thr) {
          waveArmed.current = false;
          const shield = pos.shield.usdToLiq;
          const share = shield ? usd / shield : null;
          const word = pos.side === "long" ? "Sell" : "Buy";
          pushAlert({
            kind: "wave",
            severity: pos.light === "red" || (share !== null && share >= 0.5) ? "danger" : "watch",
            title: `${word} wave: ${usdCompact(usd)} in 60 s`,
            detail:
              share !== null
                ? `That's ${pos.shield.shieldIsLowerBound ? "at most " : ""}${Math.round(share * 100)}% of your ${lowerBoundMark(pos.shield)}${usdCompact(shield)} shield${
                    pos.shield.biggestBurstUsd ? ` and ${(usd / pos.shield.biggestBurstUsd).toFixed(1)}× today's biggest one-minute ${word.toLowerCase()}` : ""
                  }.`
                : `${(usd / (pos.shield.biggestBurstUsd ?? usd)).toFixed(1)}× today's biggest one-minute ${word.toLowerCase()}.`,
            action: "reduce",
            simulated: sim,
          });
        } else if (!waveArmed.current && usd < thr / 2) {
          waveArmed.current = true;
        }
      }

      const big = (pos.shield.biggestBurstUsd ?? Infinity) * FLOW_MARKER_OF_BURST;
      const word = pos.side === "long" ? "Sell" : "Buy";
      const marks: ChartMarker[] = [];
      for (const [minute, m] of minuteFlow.current) {
        if (now / 1000 - minute > 6 * 3600) minuteFlow.current.delete(minute);
        else if (m.usd >= big) marks.push({ time: minute, kind: "flow", text: `${m.sim ? "Simulated " : ""}${word.toLowerCase()} flow ${usdCompact(m.usd)}` });
      }
      setFlowMarks((old) => (JSON.stringify(old) === JSON.stringify(marks) ? old : marks));
    }, 1000);
    return () => clearInterval(t);
  }, [pushAlert]);

  // ---- demo: inject a fake wave against the position ----
  const simulate = useCallback(() => {
    const pos = pRef.current;
    if (!pos || simulating) return;
    setSimulating(true);
    const thr = waveThreshold(pos.shield.biggestBurstUsd, pos.shield.usdToLiq) ?? 250_000;
    const total = thr * 1.35;
    const steps = 12;
    let i = 0;
    const iv = setInterval(() => {
      const usd = total / steps;
      flows.current.push({ at: Date.now(), usd, sim: true });
      const minute = Math.floor(Date.now() / 60_000) * 60;
      const m = minuteFlow.current.get(minute) ?? { usd: 0, sim: true };
      m.usd += usd;
      m.sim = true;
      minuteFlow.current.set(minute, m);
      if (++i >= steps) {
        clearInterval(iv);
        setSimulating(false);
      }
    }, 450);
  }, [simulating]);

  /** The hint under the chart: switch the page to demo mode (?demo=1) and start a simulated wave. */
  const simulateFromHint = useCallback(
    (e: ReactMouseEvent<HTMLAnchorElement>) => {
      e.preventDefault();
      if (!demo) router.replace(`/w/${encodeURIComponent(wallet)}/${encodeURIComponent(positionId)}?demo=1`, { scroll: false });
      simulate();
    },
    [demo, router, wallet, positionId, simulate],
  );

  const dismiss = useCallback((id: string) => setToasts((t) => t.filter((a) => a.id !== id)), []);
  const onAction = useCallback(
    (a: Alert) => {
      dismiss(a.id);
      if (a.action === "reduce") setSheet(0.25);
      else chartBox.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    },
    [dismiss],
  );

  const markers = useMemo<ChartMarker[]>(() => {
    const t0 = candles[0]?.time ?? 0;
    const liqs = liqFills
      .filter((f) => f.time >= t0)
      .map((f) => ({ time: f.time, kind: "liquidation" as const, text: `Liquidation ${usdCompact(f.usd)}` }));
    return [...liqs, ...flowMarks, ...ledgerMarks.filter((m) => m.time >= t0)];
  }, [liqFills, flowMarks, ledgerMarks, candles]);

  if (load.status === "loading" || (load.status === "ready" && !revealed))
    return (
      <div className="mx-auto max-w-[640px] pt-6 md:pt-12">
        <PipelineTrace wallet={wallet} trace={trace} />
      </div>
    );
  if (load.status === "error")
    return <Panel title="We couldn't load this position" body={`${load.message} It retries every 15 seconds.`} href={`/w/${wallet}`} cta="Back to the wallet" />;
  if (load.status === "missing" || !p)
    return (
      <Panel
        title="This position isn't open any more"
        body="It may have been closed or liquidated since you opened the link."
        href={`/w/${wallet}`}
        cta="See the wallet's positions"
      />
    );

  const liveMark = mark ?? p.markPrice;
  const liveDistance =
    p.liqPrice != null && liveMark ? Math.round(((p.side === "long" ? liveMark - p.liqPrice : p.liqPrice - liveMark) / liveMark) * 10000) / 100 : p.distanceToLiqPct;
  const v = verdict(p, liveDistance);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <Link href={`/w/${wallet}`} className="inline-flex h-11 items-center text-[14px] text-muted transition hover:text-petal">
            ← All positions · <span className="ml-1 font-mono">{shortWallet(wallet)}</span>
          </Link>
          <h1 className="font-display text-[40px] italic leading-none text-petal sm:text-[48px]">
            {p.symbol} {p.side}
          </h1>
          <p className="mt-1.5 text-[14px] text-muted">
            {p.isolated ? "Isolated" : "Cross"} · {usdExact(p.notionalUsd)} · entry {price(p.entryPrice)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LiveBadge status={status} />
          <button
            type="button"
            onClick={() => setMute(!muted)}
            aria-pressed={muted}
            className="inline-flex h-11 items-center gap-2 rounded-full border border-line px-4 text-[13.5px] text-petal transition hover:border-filigree/60"
          >
            {muted ? "Alerts muted" : "Alerts on"}
          </button>
          {demo && (
            <button type="button" onClick={simulate} disabled={simulating} className={slant("outline")}>
              <SlantLabel>{simulating ? "Simulating…" : `Simulate ${p.side === "long" ? "sell" : "buy"} wave`}</SlantLabel>
            </button>
          )}
        </div>
      </div>

      <div className="mt-6 grid gap-6 md:grid-cols-[minmax(0,65fr)_minmax(0,35fr)] lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-8">
        <section aria-label="Price chart" ref={chartBox} className="relative">
          <div className="h-[380px] md:h-[580px] lg:h-[max(560px,calc(100svh-290px))] overflow-hidden rounded-[14px] border border-line bg-surface">
            <PriceChart
              side={p.side}
              candles={candles}
              live={live}
              mark={liveMark}
              entry={Number.isFinite(p.entryPrice) ? p.entryPrice : null}
              liq={p.liqPrice}
              wall={p.shield.wall ?? null}
              wallNear={p.shield.wallNear ?? null}
              markers={markers}
              pulse={pulse}
              compact={compact}
            />
          </div>
          <Legend side={p.side} />
          {!log.some((a) => !a.simulated) && waveThreshold(p.shield.biggestBurstUsd, p.shield.usdToLiq) !== null && (
            <p className="mt-2 px-1 text-[13px] leading-relaxed text-muted">
              Alerts appear here live. Want to see one now?{" "}
              {simulating ? (
                <span className="text-petal/80" role="status">
                  Simulating a {against} wave…
                </span>
              ) : (
                <a
                  href="?demo=1"
                  onClick={simulateFromHint}
                  className="inline-flex min-h-11 items-center font-semibold text-filigree underline decoration-filigree/40 underline-offset-4 transition hover:decoration-filigree md:min-h-0"
                >
                  Simulate a {against} wave
                </a>
              )}
            </p>
          )}
          {/* desktop: toasts sit top-right of the chart; phones and tablets keep them on the viewport */}
          <Toasts alerts={muted ? [] : toasts} onDismiss={dismiss} onAction={onAction} />
        </section>

        <aside className="space-y-5 lg:sticky lg:top-6 lg:self-start">
          <div className={`rounded-[14px] border bg-surface p-5 ${VERDICT[p.light].border}`}>
            <h2 className="flex items-baseline gap-2.5 font-display text-[30px] italic leading-[1.1] text-petal">
              <StatusShape light={p.light} size={14} className="translate-y-[-3px]" />
              <span>
                <span className={VERDICT[p.light].text}>{v.word}</span>
                {v.rest}
              </span>
            </h2>
            {p.liqPrice != null && <p className="mt-1.5 text-[14px] text-muted">Liquidation at {price(p.liqPrice)}</p>}

            <div className="mt-5">
              <ShieldMeter
                shieldUsd={p.shield.usdToLiq}
                flowUsd={flow.usd}
                side={p.side}
                simulated={flow.sim}
                lowerBound={p.shield.shieldIsLowerBound}
                note={bookEndsNote(p)}
              />
            </div>

            <dl className="mt-5 grid grid-cols-3 gap-3 border-t border-line pt-4 text-[13px] leading-snug">
              <Fact label="Close now costs" value={p.exit.slippageUsd != null ? usdExact(Math.abs(p.exit.slippageUsd)) : "—"} />
              <Fact
                label={p.funding.usdPerDay != null && p.funding.usdPerDay > 0 ? "Funding: you earn" : "Funding: you pay"}
                value={p.funding.usdPerDay != null ? `${usdExact(Math.abs(p.funding.usdPerDay))}/day` : "—"}
              />
              <Fact label="Unrealized" value={p.uPnlUsd != null ? `${p.uPnlUsd > 0 ? "+" : ""}${usdExact(p.uPnlUsd)}` : "—"} />
            </dl>

            <p className="mt-4 text-[14px] leading-relaxed text-muted">{p.explanation}</p>

            <div className="mt-5 grid grid-cols-2 items-center gap-3 px-1">
              <button type="button" onClick={() => setSheet(0.25)} className={slant("gold", "card")}>
                <SlantLabel>Reduce 25%</SlantLabel>
              </button>
              <button type="button" onClick={() => setSheet(0.5)} className={slant("outline", "card")}>
                <SlantLabel>Reduce 50%</SlantLabel>
              </button>
              <a
                href={p.actions.solflareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="col-span-2 inline-flex h-11 items-center justify-center gap-1.5 text-[14px] font-semibold text-petal underline decoration-petal/30 underline-offset-4 transition hover:decoration-petal"
              >
                Open in Solflare <ExternalIcon size={14} />
              </a>
            </div>
          </div>

          <AlertsLog log={log} />
          <PipelineTrace wallet={wallet} trace={trace} />
        </aside>
      </div>

      {sheet !== null && <ReduceSheet wallet={wallet} p={p} fraction={sheet} onClose={() => setSheet(null)} />}
    </>
  );
}

// ---------- pieces ----------

function LiveBadge({ status }: { status: ReturnType<typeof useLiveFeed> }) {
  const live = status === "live";
  return (
    <span role="status" className="inline-flex h-11 items-center gap-2 px-2 text-[13.5px] text-muted">
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${live ? "bg-moss" : "bg-amber"}`} />
      {live ? "Live" : status === "connecting" ? "Connecting…" : "Reconnecting…"}
    </span>
  );
}

function Legend({ side }: { side: "long" | "short" }) {
  const item = (swatch: ReactNode, label: string) => (
    <span className="inline-flex items-center gap-1.5">
      {swatch}
      {label}
    </span>
  );
  return (
    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 px-1 text-[12.5px] text-muted">
      {item(<span className="inline-block h-0 w-4 border-t border-dashed border-muted" />, "Entry")}
      {item(<span className="inline-block h-0.5 w-4 bg-rose" />, "Liquidation")}
      {item(<span className="inline-block h-px w-4 bg-steel" />, "Mark")}
      {item(<span className="inline-block h-2 w-3 rounded-[1px] bg-filigree" />, `Shield wall: resting ${side === "long" ? "bids" : "asks"}`)}
      <span>1-minute candles, times in UTC</span>
    </p>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col justify-between">
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 text-[15px] font-semibold tabular-nums text-petal">{value}</dd>
    </div>
  );
}

function AlertsLog({ log }: { log: Alert[] }) {
  const LIGHT = { danger: "red", watch: "amber", info: "green" } as const;
  return (
    <section aria-label="Alerts" className="rounded-[14px] border border-line bg-surface p-5">
      <h2 className="text-[15px] font-bold text-petal">Alerts</h2>
      {log.length === 0 ? (
        <p className="mt-1 text-[14px] leading-relaxed text-muted">
          Nothing yet. Alerts from this session show up here, with the same thresholds as the Telegram bot.
        </p>
      ) : (
        <ol className="mt-3 space-y-3">
          {[...log].reverse().map((a) => (
            <li key={a.id} className="flex gap-2.5 text-[13.5px] leading-snug">
              <StatusShape light={LIGHT[a.severity]} size={10} className="mt-1" />
              <div className="min-w-0">
                <p className="text-petal">
                  <time className="mr-1.5 tabular-nums text-muted">
                    {new Date(a.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                  </time>
                  {a.title}
                  {a.simulated && <span className="ml-1.5 text-steel">Simulated</span>}
                </p>
                <p className="text-muted">{a.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Panel({ title, body, href, cta }: { title: string; body: string; href: string; cta: string }) {
  return (
    <div className="mx-auto mt-10 max-w-[560px] rounded-[14px] border border-line bg-surface px-5 py-8 text-center">
      <h1 className="font-display text-[30px] italic leading-tight text-petal">{title}</h1>
      <p className="mx-auto mt-2 max-w-sm text-[15px] leading-relaxed text-muted">{body}</p>
      <div className="mt-6">
        <Link href={href} className={slant("outline")}>
          <SlantLabel>{cta}</SlantLabel>
        </Link>
      </div>
    </div>
  );
}

export function Skeleton() {
  return (
    <div className="animate-pulse" role="status" aria-label="Loading position">
      <div className="h-11 w-48 rounded-md bg-raised" />
      <div className="mt-2 h-11 w-56 rounded-md bg-raised" />
      <div className="mt-6 grid gap-6 md:grid-cols-[minmax(0,65fr)_minmax(0,35fr)] lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-8">
        <div className="h-[380px] md:h-[580px] lg:h-[max(560px,calc(100svh-290px))] rounded-[14px] bg-surface" />
        <div className="h-[420px] rounded-[14px] bg-surface" />
      </div>
    </div>
  );
}
