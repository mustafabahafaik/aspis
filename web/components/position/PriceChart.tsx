"use client";

/*
 * Charts: TradingView Lightweight Charts™, Copyright (c) 2025 TradingView, Inc.
 * https://www.tradingview.com/ — Apache License 2.0. The library's attribution logo stays on
 * (layout.attributionLogo), which links to tradingview.com as the license asks.
 */
import { useEffect, useRef, useState } from "react";
import {
  CandlestickSeries,
  createChart,
  createSeriesMarkers,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { ShieldWall } from "@/types/aspis";
import type { LiveCandle } from "@/lib/useLiveFeed";
import { price as fmtPrice, usdCompact } from "@/lib/format";

const C = {
  ground: "#201f24",
  grid: "#29282e",
  line: "#34333b",
  muted: "#a6a2ae",
  petal: "#f3efe6",
  gold: "#e2c98f",
  steel: "#8fa9c9",
  moss: "#8fb39a",
  rose: "#e39a9a",
};

export interface ChartMarker {
  time: number; // seconds, any time inside the minute
  kind: "liquidation" | "flow" | "alert";
  text: string;
}

/** Only include the liquidation price in the autoscale when it is this close to the mark. */
const LIQ_IN_VIEW_PCT = 12;

interface Props {
  side: "long" | "short";
  candles: LiveCandle[];
  live: LiveCandle | null;
  mark: number | null;
  entry: number | null;
  liq: number | null;
  wall: ShieldWall | null;
  /** The finer wall over the first few percent, when the full one is coarse. */
  wallNear: ShieldWall | null;
  markers: ChartMarker[];
  /** Bumped to make the liquidation line pulse three times. */
  pulse: number;
  compact: boolean;
}

interface Geo {
  plotW: number;
  plotH: number;
  y: (p: number) => number | null;
}

export function PriceChart(props: Props) {
  const { side, candles, live, mark, entry, liq, wall, wallNear, markers, pulse, compact } = props;
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const markerApi = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const lines = useRef<{ entry?: IPriceLine; liq?: IPriceLine; mark?: IPriceLine }>({});
  // The far end of the wall to keep in view: the full wall if it is near, else the fine one.
  const fullEnd = wall ? wall.prices[wall.prices.length - 1] : null;
  const nearEnd = wallNear ? wallNear.prices[wallNear.prices.length - 1] : null;
  const scaleRef = useRef({ liq, entry, mark, wallEnd: fullEnd });
  const [geo, setGeo] = useState<Geo | null>(null);

  useEffect(() => {
    const ref = mark ?? 0;
    const near = (p: number | null) => p != null && ref > 0 && Math.abs(p - ref) / ref <= LIQ_IN_VIEW_PCT / 100;
    scaleRef.current = { liq, entry, mark, wallEnd: near(fullEnd) ? fullEnd : nearEnd };
    chart.current?.priceScale("right").applyOptions({ autoScale: true });
  }, [liq, entry, mark, fullEnd, nearEnd]);

  // Create the chart once.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const font = getComputedStyle(document.body).fontFamily;
    const c = createChart(el, {
      autoSize: true,
      layout: {
        background: { color: C.ground },
        textColor: C.muted,
        fontFamily: font,
        fontSize: 12,
        attributionLogo: true,
      },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.line, scaleMargins: { top: 0.08, bottom: 0.16 } },
      timeScale: { borderColor: C.line, timeVisible: true, secondsVisible: false },
      crosshair: {
        vertLine: { color: C.line, labelBackgroundColor: "#2a2930" },
        horzLine: { color: C.line, labelBackgroundColor: "#2a2930" },
      },
    });
    const s = c.addSeries(CandlestickSeries, {
      upColor: C.moss,
      downColor: C.rose,
      borderVisible: false,
      wickUpColor: C.moss,
      wickDownColor: C.rose,
      priceLineVisible: false,
      lastValueVisible: false,
      // Keep the entry and a nearby liquidation price in view.
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
        const r = original();
        if (!r) return r;
        const { liq: l, entry: e, mark: m, wallEnd: w } = scaleRef.current;
        let { minValue, maxValue } = r.priceRange;
        const ref = m ?? (minValue + maxValue) / 2;
        for (const p of [l, e, w]) {
          if (p == null || Math.abs(p - ref) / ref > LIQ_IN_VIEW_PCT / 100) continue;
          minValue = Math.min(minValue, p);
          maxValue = Math.max(maxValue, p);
        }
        return { ...r, priceRange: { minValue, maxValue } };
      },
    });
    chart.current = c;
    series.current = s;
    markerApi.current = createSeriesMarkers(s, []);

    // Track where prices land on screen, for the wall overlay.
    // Re-render the overlay only when the plot size or the price scale actually moved.
    let raf = 0;
    let lastKey = "";
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const plotW = c.timeScale().width();
        const plotH = c.paneSize().height;
        const last = s.data().at(-1);
        const ref = scaleRef.current.mark ?? (last && "close" in last ? last.close : 1);
        const key = `${plotW}|${plotH}|${s.priceToCoordinate(ref)}|${s.priceToCoordinate(ref * 1.01)}`;
        if (key === lastKey) return;
        lastKey = key;
        setGeo({ plotW, plotH, y: (p) => s.priceToCoordinate(p) });
      });
    };
    c.timeScale().subscribeVisibleLogicalRangeChange(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const poll = setInterval(measure, 500);
    return () => {
      clearInterval(poll);
      ro.disconnect();
      cancelAnimationFrame(raf);
      c.remove();
      chart.current = null;
      series.current = null;
    };
  }, []);

  // Leave room on the right for the wall.
  useEffect(() => {
    chart.current?.timeScale().applyOptions({ rightOffset: compact ? 16 : 30, barSpacing: compact ? 5 : 6 });
  }, [compact]);

  // History
  useEffect(() => {
    if (!series.current) return;
    series.current.setData(candles.map((c) => ({ ...c, time: c.time as UTCTimestamp })));
  }, [candles]);

  // Live candle
  useEffect(() => {
    const s = series.current;
    if (!s || !live) return;
    const last = s.data().at(-1);
    if (last && (last.time as number) > live.time) return; // stale update
    s.update({ ...live, time: live.time as UTCTimestamp });
  }, [live]);

  // Price lines: entry (muted dashed), liquidation (rose), mark (steel).
  useEffect(() => {
    const s = series.current;
    if (!s) return;
    const set = (key: "entry" | "liq" | "mark", p: number | null, opts: Parameters<typeof s.createPriceLine>[0]) => {
      const cur = lines.current[key];
      if (p == null || !Number.isFinite(p)) {
        if (cur) s.removePriceLine(cur);
        lines.current[key] = undefined;
        return;
      }
      if (cur) cur.applyOptions({ ...opts, price: p });
      else lines.current[key] = s.createPriceLine({ ...opts, price: p });
    };
    set("entry", entry, { price: 0, color: C.muted, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "Entry" });
    set("liq", liq, {
      price: 0,
      color: C.rose,
      lineWidth: 2,
      lineStyle: LineStyle.Solid,
      axisLabelVisible: true,
      title: liq != null ? `Liquidation ${fmtPrice(liq)}` : "",
    });
    set("mark", mark, { price: 0, color: C.steel, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: "" });
  }, [entry, liq, mark]);

  // Markers
  useEffect(() => {
    const api = markerApi.current;
    if (!api) return;
    const list: SeriesMarker<Time>[] = markers
      .map((m) => ({
        time: (Math.floor(m.time / 60) * 60) as UTCTimestamp,
        position: m.kind === "alert" ? ("aboveBar" as const) : ("belowBar" as const),
        shape: m.kind === "liquidation" ? ("circle" as const) : m.kind === "flow" ? ("arrowDown" as const) : ("square" as const),
        color: m.kind === "alert" ? C.gold : C.rose,
        text: m.text,
        size: 1,
      }))
      .sort((a, b) => (a.time as number) - (b.time as number));
    api.setMarkers(list);
  }, [markers, candles]);

  return (
    <div className="relative h-full w-full">
      <div ref={box} className="absolute inset-0" />
      {geo && (
        <WallOverlay geo={geo} side={side} wall={wall} wallNear={wallNear} liq={liq} mark={mark} compact={compact} pulse={pulse} />
      )}
    </div>
  );
}

/** The Shield wall, hugging the price axis between the mark and the liquidation price. */
function WallOverlay({
  geo,
  side,
  wall,
  wallNear,
  liq,
  mark,
  compact,
  pulse,
}: {
  geo: Geo;
  side: "long" | "short";
  wall: ShieldWall | null;
  wallNear: ShieldWall | null;
  liq: number | null;
  mark: number | null;
  compact: boolean;
  pulse: number;
}) {
  const { plotW, plotH, y } = geo;
  const maxLen = Math.min(compact ? 84 : 150, plotW * 0.3);
  const right = plotW - 2;
  const isLong = side === "long";
  const flowWord = isLong ? "sell" : "buy";
  const sideWord = isLong ? "bids" : "asks";
  const clampY = (v: number) => Math.max(0, Math.min(plotH, v));

  const liqY = liq != null ? y(liq) : null;
  const liqOff = liqY == null || liqY < 0 || liqY > plotH;

  const bars: React.ReactNode[] = [];
  let burstBand: React.ReactNode = null;
  let empty: React.ReactNode = null;
  if (wall) {
    // Bars from whichever wall reads better at this zoom: the full one unless its buckets are taller
    // than ~14 px on screen, then the fine one near the price.
    const bucketPx = Math.abs((y(wall.prices[1]) ?? 0) - (y(wall.prices[0]) ?? 0));
    const bars_ = wallNear && bucketPx > 14 ? wallNear : wall;
    const n = bars_.usd.length;
    const maxUsd = Math.max(...bars_.usd, 1);
    for (let i = 0; i < n; i++) {
      const y0 = y(bars_.prices[i]);
      const y1 = y(bars_.prices[i + 1]);
      if (y0 == null || y1 == null || bars_.usd[i] <= 0) continue;
      const top = clampY(Math.min(y0, y1));
      const bot = clampY(Math.max(y0, y1));
      const h = bot - top - 1;
      if (h < 0.5) continue;
      // square-root scale, as on the cards: liquidity piles up near mid
      const len = Math.max(2, Math.sqrt(bars_.usd[i] / maxUsd) * maxLen);
      bars.push(<rect key={i} x={right - len} y={top + 0.5} width={len} height={Math.max(0.75, h)} rx={1} fill={C.gold} fillOpacity={0.88} />);
    }

    const markY = mark != null ? y(mark) : y(wall.prices[0]);
    const reachY = wall.burstReachPrice != null ? y(wall.burstReachPrice) : null;
    if (markY != null && reachY != null) {
      const top = clampY(Math.min(markY, reachY));
      const bot = clampY(Math.max(markY, reachY));
      const lineY = clampY(reachY);
      burstBand = (
        <g>
          <rect x={right - maxLen - 6} y={top} width={maxLen + 6} height={Math.max(1, bot - top)} fill={C.rose} fillOpacity={0.12} />
          <path
            d={`M${right - maxLen - 6},${lineY + (isLong ? -5 : 5)}V${lineY}H${right}`}
            fill="none"
            stroke={C.rose}
            strokeWidth={1.5}
          />
          <text
            x={right - maxLen - 12}
            y={lineY + 4}
            textAnchor="end"
            fill={C.rose}
            fontSize={11}
            fontWeight={600}
            paintOrder="stroke"
            stroke={C.ground}
            strokeWidth={3}
          >
            {compact ? `Biggest 1-min ${flowWord}` : `Biggest 1-min ${flowWord} today reaches here`}
          </text>
        </g>
      );
    }

    if (wall.bookEndPrice != null && liq != null) {
      const a = y(wall.bookEndPrice);
      const b = liqOff ? (isLong ? plotH : 0) : liqY;
      if (a != null && b != null) {
        const top = clampY(Math.min(a, b));
        const bot = clampY(Math.max(a, b));
        if (bot - top > 4) {
          empty = (
            <g>
              <rect
                x={right - maxLen}
                y={top + 1}
                width={maxLen}
                height={bot - top - 2}
                rx={3}
                fill="none"
                stroke={C.muted}
                strokeOpacity={0.6}
                strokeDasharray="4 4"
              />
              {bot - top > 26 && (
                <text x={right - maxLen / 2} y={(top + bot) / 2 + 4} textAnchor="middle" fill={C.muted} fontSize={11}>
                  {compact ? `No ${sideWord}` : `No visible ${sideWord} here`}
                </text>
              )}
            </g>
          );
        }
      }
    }
  }

  return (
    <div className="pointer-events-none absolute left-0 top-0 z-10" style={{ width: plotW, height: plotH }}>
      <svg width={plotW} height={plotH} className="absolute inset-0 overflow-hidden" aria-hidden="true">
        {empty}
        {bars}
        {burstBand}
      </svg>
      {liq != null && !liqOff && liqY != null && (
        <div key={pulse} className={`liq-pulse absolute inset-x-0 h-[2px] bg-rose ${pulse ? "is-pulsing" : ""}`} style={{ top: liqY - 1 }} />
      )}
      {liq != null && liqOff && mark != null && (
        <div
          key={`chip-${pulse}`}
          className={`liq-pulse absolute left-3 rounded-md border border-rose/60 bg-[#201f24]/95 px-2.5 py-1 text-[12px] font-semibold text-rose ${pulse ? "is-pulsing" : ""} ${isLong ? "bottom-2" : "top-2"}`}
        >
          Liquidation {fmtPrice(liq)} {isLong ? "↓" : "↑"} {Math.abs(((liq - mark) / mark) * 100).toFixed(1)}% away
        </div>
      )}
      {wall && !compact && (
        <p className="sr-only">
          Shield wall: {usdCompact(wall.usd.reduce((a, b) => a + b, 0))} resting between the mark and{" "}
          {wall.bookEndPrice != null ? "where the visible book ends" : "the liquidation price"}.
        </p>
      )}
    </div>
  );
}
