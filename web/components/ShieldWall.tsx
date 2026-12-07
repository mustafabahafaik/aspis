"use client";

import { useEffect, useRef, useState } from "react";
import type { AspisPosition, ShieldWall as Wall } from "@/types/aspis";
import { price, usdCompact } from "@/lib/format";

/** Chart geometry, in px. */
const H = 112;
const BRACKET_Y = 20;
const BAR_TOP = 28;
const BASE = 78;
const BAR_MAX = BASE - BAR_TOP;

const GOLD = "var(--filigree)";
/** Least share of the width the visible book gets when it ends far before liquidation (axis breaks). */
const MIN_BOOK_SHARE = 0.6;
const ROSE = "var(--rose)";

/**
 * The Shield wall: resting liquidity between the current price and the liquidation price, one gold
 * bar per price bucket. Longs read right to left (selling pushes the price left), shorts left to right.
 */
export function ShieldWallChart({ p }: { p: AspisPosition }) {
  const wall = p.shield.wall ?? null;
  const isLong = p.side === "long";

  if (p.liqPrice == null) {
    return (
      <div className="flex min-h-[84px] items-center justify-center rounded-[10px] bg-filigree/90 px-5 py-4 text-center text-[14px] font-bold leading-snug text-night">
        No price can liquidate this position right now
      </div>
    );
  }
  if (!wall) {
    return (
      <p className="rounded-[10px] border border-dashed border-line px-4 py-6 text-center text-[14px] text-muted">
        No visible {isLong ? "bids" : "asks"} on Phoenix&apos;s order book right now.
      </p>
    );
  }
  return <WallSvg wall={wall} p={p} />;
}

/** The two plain sentences under the chart. */
export function WallSentences({ p }: { p: AspisPosition }) {
  const s = p.shield;
  if (p.liqPrice == null || s.usdToLiq == null) return null;
  const flow = p.side === "long" ? "selling" : "buying";
  const burst = p.side === "long" ? "sell" : "buy";
  const first = s.bookExhausted
    ? `${usdCompact(s.usdToLiq)} of ${flow} empties the visible book before your liquidation.`
    : `${usdCompact(s.usdToLiq)} of ${flow} reaches your liquidation.`;
  const second =
    s.ratio == null
      ? null
      : s.ratio >= 1.5
        ? `That's ${Math.round(s.ratio)}× today's biggest one-minute ${burst}.`
        : s.ratio >= 1
          ? `That's about today's biggest one-minute ${burst}.`
          : `That's less than today's biggest one-minute ${burst}.`;
  return (
    <p className="mt-3 text-[15px] leading-relaxed text-petal">
      {first}
      {second && <> {second}</>}
    </p>
  );
}

function WallSvg({ wall, p }: { wall: Wall; p: AspisPosition }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isLong = p.side === "long";
  const n = wall.usd.length;
  const mid = wall.prices[0];
  const end = wall.prices[n];
  const span = Math.abs(end - mid) || 1;
  const W = width;
  // Share of the width the buckets take. When the book ends before liquidation the rest is the empty
  // zone; if the true scale would squeeze the book into a sliver, the axis breaks at the book's end.
  const trueShare =
    wall.bookEndPrice != null && p.liqPrice != null ? Math.abs(end - mid) / Math.abs(p.liqPrice - mid) : 1;
  const share = Math.min(1, Math.max(trueShare, wall.bookEndPrice != null ? MIN_BOOK_SHARE : 1));
  const broken = share > trueShare + 0.01;
  /** Distance along the chart from now (0) to liquidation (1), to x: longs run right-to-left, shorts left-to-right. */
  const xAt = (t: number) => (isLong ? W * (1 - t) : W * t);
  /** A price inside the bucketed range, as a chart distance. */
  const tOf = (price: number) => Math.min(1, Math.max(0, Math.abs(price - mid) / span)) * share;

  const edgeT = wall.bookEndPrice != null ? share : null;
  const max = Math.max(...wall.usd, 1);
  const bw = (W * share) / n;
  const gap = bw > 6 ? 2 : 1;
  const barW = Math.max(1, bw - gap);
  const r = Math.min(2.5, barW / 2);

  const bars = wall.usd.map((usd, i) => {
    if (usd <= 0) return null;
    // Square-root scale: liquidity piles up near mid, and on a linear scale the rest of the wall
    // shrinks to dots. Exact dollars are in the tooltip.
    const h = Math.max(1.5, Math.sqrt(usd / max) * BAR_MAX);
    const x = (isLong ? W - (i + 1) * bw : i * bw) + gap / 2;
    const y = BASE - h;
    const rr = Math.min(r, h);
    const d = `M${x},${BASE}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + barW - rr}Q${x + barW},${y} ${x + barW},${y + rr}V${BASE}Z`;
    return (
      <path
        key={i}
        d={d}
        fill={GOLD}
        fillOpacity={hover === null || hover === i ? 1 : 0.55}
        className="wall-bar"
        style={{ animationDelay: `${i * 8}ms` }}
      />
    );
  });

  const burstT = wall.burstReachPrice != null ? tOf(wall.burstReachPrice) : null;
  const flowWord = isLong ? "sell" : "buy";
  const sideWord = isLong ? "bids" : "asks";
  const [nowX, liqX] = [xAt(0), xAt(1)];

  const summary =
    `Order book between now (${price(p.markPrice)}) and liquidation (${price(p.liqPrice)}).` +
    (p.shield.usdToLiq != null ? ` ${usdCompact(p.shield.usdToLiq)} of liquidity in total.` : "") +
    (wall.burstReachPrice != null && p.liqPrice != null
      ? ` Today's biggest one-minute ${flowWord} would eat ${Math.round(Math.min(1, Math.abs(wall.burstReachPrice - mid) / Math.abs(p.liqPrice - mid)) * 100)}% of the way.`
      : "") +
    (edgeT !== null ? ` No visible ${sideWord} past ${price(wall.bookEndPrice)}${broken ? " (empty zone not to scale)" : ""}.` : "");

  const tip = hover !== null ? tooltip(wall, hover) : null;
  const tipX = hover !== null ? (isLong ? W - (hover + 0.5) * bw : (hover + 0.5) * bw) : 0;

  return (
    <div ref={box} className="relative w-full select-none">
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={summary}
        className="block overflow-visible"
        onPointerLeave={() => setHover(null)}
      >
        {/* Burst bracket: from now toward liquidation, as far as today's biggest one-minute burst reaches. */}
        {burstT !== null && burstT > 0 && (
          <g>
            <rect
              x={Math.min(nowX, xAt(burstT))}
              y={BRACKET_Y}
              width={Math.abs(xAt(burstT) - nowX)}
              height={BASE - BRACKET_Y}
              fill={ROSE}
              fillOpacity={0.13}
            />
            <path
              d={`M${nowX},${BRACKET_Y + 6}V${BRACKET_Y}H${xAt(burstT)}V${BRACKET_Y + 6}`}
              fill="none"
              stroke={ROSE}
              strokeWidth={1.5}
            />
            <text
              x={isLong ? nowX : nowX}
              y={BRACKET_Y - 7}
              textAnchor={isLong ? "end" : "start"}
              fill={ROSE}
              fontSize={11.5}
              fontWeight={600}
            >
              Biggest 1-min {flowWord} today eats this much
            </text>
          </g>
        )}

        {/* Where the visible book runs out before liquidation. */}
        {edgeT !== null && (
          <g>
            <rect
              x={Math.min(xAt(edgeT), liqX) + 1}
              y={BAR_TOP + 4}
              width={Math.max(0, Math.abs(liqX - xAt(edgeT)) - 2)}
              height={BASE - BAR_TOP - 4}
              rx={4}
              fill="none"
              stroke="var(--muted)"
              strokeOpacity={0.6}
              strokeDasharray="4 4"
            />
            {broken && (
              // axis break: the empty zone is not to scale
              <path
                d={`M${xAt(edgeT) - 5},${BASE + 5}l4,-10M${xAt(edgeT) + 1},${BASE + 5}l4,-10`}
                stroke="var(--muted)"
                strokeWidth={1.25}
              />
            )}
            {Math.abs(liqX - xAt(edgeT)) > 112 && (
              <text
                x={(xAt(edgeT) + liqX) / 2}
                y={(BAR_TOP + BASE) / 2 + 6}
                textAnchor="middle"
                fill="var(--muted)"
                fontSize={12}
              >
                No visible {sideWord} here
              </text>
            )}
          </g>
        )}

        <g>{bars}</g>

        {/* Baseline and the two ends */}
        <line x1={0} x2={W} y1={BASE + 0.5} y2={BASE + 0.5} stroke="var(--line)" strokeWidth={1} />
        <line x1={liqX} x2={liqX} y1={BAR_TOP - 2} y2={BASE + 4} stroke={ROSE} strokeWidth={1.5} />
        <line x1={nowX} x2={nowX} y1={BASE - 6} y2={BASE + 4} stroke="var(--petal)" strokeWidth={1.5} />

        <EndLabel x={nowX} anchor={isLong ? "end" : "start"} value={price(p.markPrice)} caption="now" />
        <EndLabel x={liqX} anchor={isLong ? "start" : "end"} value={price(p.liqPrice)} caption="liquidation" />

        {/* Hit areas, one per bucket, the full chart height */}
        {wall.usd.map((_, i) => (
          <rect
            key={i}
            x={isLong ? W - (i + 1) * bw : i * bw}
            y={0}
            width={bw}
            height={BASE + 4}
            fill="transparent"
            onPointerEnter={() => setHover(i)}
            onClick={() => setHover((h) => (h === i ? null : i))}
          />
        ))}
      </svg>

      {tip && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md border border-line bg-raised px-2.5 py-1.5 text-[12px] leading-tight text-petal shadow-lg"
          style={{ left: Math.min(W - 80, Math.max(80, tipX)) }}
        >
          <span className="block tabular-nums text-muted">{tip.range}</span>
          <span className="block font-semibold tabular-nums">{tip.usd}</span>
        </div>
      )}
    </div>
  );
}

function EndLabel({ x, anchor, value, caption }: { x: number; anchor: "start" | "end"; value: string; caption: string }) {
  return (
    <text x={x} textAnchor={anchor} className="tabular-nums">
      <tspan x={x} y={BASE + 18} fill="var(--petal)" fontSize={13} fontWeight={600}>
        {value}
      </tspan>
      <tspan x={x} y={BASE + 32} fill="var(--muted)" fontSize={11.5}>
        {caption}
      </tspan>
    </text>
  );
}

function tooltip(wall: Wall, i: number) {
  const a = wall.prices[i];
  const b = wall.prices[i + 1];
  const [lo, hi] = a < b ? [a, b] : [b, a];
  const usd = wall.usd[i];
  return {
    range: `${price(lo)} – ${price(hi)}`,
    usd: usd > 0 ? `${usdCompact(usd)} resting` : "Nothing resting",
  };
}
