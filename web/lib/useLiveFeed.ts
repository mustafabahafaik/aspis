"use client";

import { useEffect, useRef, useState } from "react";

/**
 * One WebSocket per open Position view, straight to Phoenix's public feed: 1m candles, trades and
 * the market ticker for one symbol. Reconnects with backoff (1 s doubling to 15 s) and treats 30 s
 * of silence as a dead socket.
 *
 * Trade side, verified against Phoenix's fills on 2026-12-07: "ask" is a taker sell (its fill has a
 * negative base quantity), "bid" a taker buy.
 */
const WS_URL = process.env.NEXT_PUBLIC_PHOENIX_WS ?? "wss://perp-api.phoenix.trade/v1/ws";
const STALE_MS = 30_000;
const MAX_BACKOFF_MS = 15_000;

export type LiveStatus = "connecting" | "live" | "reconnecting";

export interface LiveCandle {
  time: number; // seconds
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface LiveTrade {
  at: number; // ms
  side: "sell" | "buy"; // the taker's side
  usd: number;
  price: number;
}

export interface LiveHandlers {
  onCandle?: (c: LiveCandle) => void;
  onTrades?: (t: LiveTrade[]) => void;
  onMarket?: (m: { markPx: number | null; fundingHourlyPct: number | null }) => void;
  /** Called after a reconnect, so the caller can refill anything it missed. */
  onReconnect?: () => void;
}

const num = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

export function useLiveFeed(symbol: string | null, handlers: LiveHandlers): LiveStatus {
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const h = useRef(handlers);
  useEffect(() => {
    h.current = handlers;
  });

  useEffect(() => {
    if (!symbol) return;
    let ws: WebSocket | null = null;
    let closed = false;
    let backoff = 1000;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let lastMsg = Date.now();
    let everOpened = false;

    const connect = () => {
      ws = new WebSocket(WS_URL);
      ws.onopen = () => {
        lastMsg = Date.now();
        for (const subscription of [
          { channel: "candles", symbol, timeframe: "1m" },
          { channel: "trades", symbol },
          { channel: "market", symbol },
        ]) {
          ws?.send(JSON.stringify({ type: "subscribe", subscription }));
        }
      };
      ws.onmessage = (e) => {
        lastMsg = Date.now();
        let m: Record<string, unknown>;
        try {
          m = JSON.parse(String(e.data));
        } catch {
          return;
        }
        if (m.channel === "subscriptionStatus") {
          if (!everOpened) everOpened = true;
          else if (backoff > 1000) h.current.onReconnect?.();
          backoff = 1000;
          setStatus("live");
          return;
        }
        if (m.symbol !== undefined && m.symbol !== symbol) return;
        if (m.channel === "candle") {
          const c = m.candle as Record<string, unknown> | undefined;
          const time = num(c?.time);
          const o = num(c?.open), hi = num(c?.high), lo = num(c?.low), cl = num(c?.close);
          if (time !== null && o !== null && hi !== null && lo !== null && cl !== null) {
            h.current.onCandle?.({ time: time > 1e11 ? Math.floor(time / 1000) : time, open: o, high: hi, low: lo, close: cl });
          }
        } else if (m.channel === "trades" && Array.isArray(m.trades)) {
          const out: LiveTrade[] = [];
          for (const t of m.trades as Record<string, unknown>[]) {
            const usd = num(t.quoteAmount);
            const base = num(t.baseAmount);
            const ts = num(t.timestamp);
            if (usd === null || !base) continue;
            out.push({
              at: ts !== null ? ts * 1000 : Date.now(),
              side: t.side === "ask" ? "sell" : "buy",
              usd,
              price: usd / base,
            });
          }
          if (out.length) h.current.onTrades?.(out);
        } else if (m.channel === "market") {
          h.current.onMarket?.({ markPx: num(m.markPx), fundingHourlyPct: num(m.funding) });
        }
      };
      ws.onclose = () => {
        if (closed) return;
        setStatus("reconnecting");
        retry = setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
      };
      ws.onerror = () => ws?.close();
    };

    connect();
    const watchdog = setInterval(() => {
      if (Date.now() - lastMsg > STALE_MS && ws && ws.readyState === WebSocket.OPEN) ws.close();
    }, 5_000);

    return () => {
      closed = true;
      clearTimeout(retry);
      clearInterval(watchdog);
      ws?.close();
    };
  }, [symbol]);

  return status;
}
