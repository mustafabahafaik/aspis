"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { AspisPosition, AspisPositionsResponse } from "@/types/aspis";
import { price, shortWallet, usdCompact } from "@/lib/format";
import { StatusShape, VERDICT } from "./Status";

/**
 * What Aspis read to reach its verdict, as a short trace above the cards:
 *
 *   › Reading Phoenix trader state for 73aU…ewZo … 2 positions
 *   › Walking SOL order book … 214 bid levels
 *   › $2.24M stands between $56.52 and your liquidation at $55.36
 *   › Checking 1,440 one-minute candles … biggest sell burst $310K
 *   › Shield = 7.2× ✓
 *
 * While the wallet loads, the steps appear one by one with nothing after the "…"; once the data is
 * in, the remaining lines play out quickly and every line gets its result. The trace follows the
 * riskiest position whose book was walked (the first card).
 */
const LOADING_STEP_MS = 700;
const READY_STEP_MS = 170;

interface Line {
  key: string;
  text: ReactNode;
  result?: ReactNode;
}

const n = (x: number) => x.toLocaleString("en-US");
const B = ({ children }: { children: ReactNode }) => <b className="font-semibold text-petal">{children}</b>;

function loadingLines(wallet: string): Line[] {
  return [
    { key: "state", text: <>Reading Phoenix trader state for {shortWallet(wallet)}</> },
    { key: "book", text: <>Walking order books</> },
    { key: "candles", text: <>Checking one-minute candles</> },
  ];
}

function readyLines(wallet: string, positions: AspisPosition[]): Line[] {
  const count = positions.length;
  const lines: Line[] = [
    {
      key: "state",
      text: <>Reading Phoenix trader state for {shortWallet(wallet)}</>,
      result: count === 0 ? "no open positions" : count === 1 ? "1 position" : `${n(count)} positions`,
    },
  ];
  const p = positions.find((x) => x.shield.bookLevels != null) ?? positions[0];
  if (!p) return lines;

  const sh = p.shield;
  const protect = p.side === "long" ? "bid" : "ask";
  const burstWord = p.side === "long" ? "sell" : "buy";

  if (sh.bookLevels != null) {
    lines.push({
      key: "book",
      text: <>Walking {p.symbol} order book</>,
      result: `${n(sh.bookLevels)} ${protect} level${sh.bookLevels === 1 ? "" : "s"}`,
    });
  }

  if (p.liqPrice == null) {
    lines.push({ key: "between", text: <>No price can liquidate {p.symbol} {p.side} right now</> });
    return lines;
  }
  if (sh.usdToLiq == null) {
    lines.push({
      key: "between",
      text:
        sh.bookLevels != null ? (
          <>No visible {protect}s between {price(p.markPrice)} and your liquidation at {price(p.liqPrice)}</>
        ) : (
          <>
            {p.symbol} order book not walked this time; liquidation at <B>{price(p.liqPrice)}</B>
          </>
        ),
    });
    return lines;
  }
  lines.push({
    key: "between",
    text: sh.bookExhausted ? (
      <>
        <B>{usdCompact(sh.usdToLiq)}</B> is all the visible book holds between {price(p.markPrice)} and your
        liquidation at <B>{price(p.liqPrice)}</B>
      </>
    ) : (
      <>
        <B>{usdCompact(sh.usdToLiq)}</B> stands between {price(p.markPrice)} and your liquidation at{" "}
        <B>{price(p.liqPrice)}</B>
      </>
    ),
  });

  if (sh.candles != null && sh.biggestBurstUsd != null) {
    lines.push({
      key: "candles",
      text: <>Checking {n(sh.candles)} one-minute candles</>,
      result: (
        <>
          biggest {burstWord} burst <B>{usdCompact(sh.biggestBurstUsd)}</B>
        </>
      ),
    });
  }

  if (sh.ratio != null) {
    const ratio = sh.ratio >= 10 ? n(Math.round(sh.ratio)) : sh.ratio.toFixed(1);
    lines.push({
      key: "ratio",
      text: (
        <>
          Shield = <B>{ratio}×</B>{" "}
          {p.light === "green" ? (
            <span className="text-moss" aria-label="safe">
              ✓
            </span>
          ) : (
            <span className={`inline-flex items-center gap-1 ${VERDICT[p.light].text}`}>
              <StatusShape light={p.light} size={10} />
              {VERDICT[p.light].word}
            </span>
          )}
        </>
      ),
    });
  }
  return lines;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

export function ComputeTrace({ wallet, data }: { wallet: string; data: AspisPositionsResponse | null }) {
  const reduced = useReducedMotion();
  const lines = data ? readyLines(wallet, data.positions) : loadingLines(wallet);
  const [shown, setShown] = useState(1);
  const target = lines.length;
  const visible = reduced ? target : Math.min(shown, target);

  useEffect(() => {
    if (reduced || shown >= target) return;
    const t = setTimeout(() => setShown((s) => s + 1), data ? READY_STEP_MS : LOADING_STEP_MS);
    return () => clearTimeout(t);
  }, [reduced, shown, target, data]);

  return (
    <section
      aria-label="How Aspis read this wallet"
      aria-busy={!data}
      className="rounded-[14px] border border-line bg-surface px-4 py-3.5 font-mono text-[13px] leading-[1.7] text-muted sm:px-5"
    >
      <ol>
        {lines.slice(0, visible).map((l, i) => {
          const pending = !data && i === visible - 1;
          return (
            <li key={l.key} className="trace-line flex gap-2">
              <span aria-hidden="true" className="text-filigree">
                ›
              </span>
              <span className="min-w-0">
                {l.text}
                {(l.result || !data) && (
                  <>
                    {" "}
                    <span className={pending ? "trace-dots" : undefined}>…</span>
                    {l.result && <> {l.result}</>}
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
