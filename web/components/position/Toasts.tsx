"use client";

import { useEffect } from "react";
import type { Alert } from "@/lib/alerts";
import { StatusShape } from "../Status";

const AUTO_DISMISS_MS = 8_000;
const MAX_VISIBLE = 3;

const LIGHT = { danger: "red", watch: "amber", info: "green" } as const;

/**
 * Toasts: bottom on phones, top-right of the viewport on tablets, top-right of the chart area on
 * desktop (rendered inside the chart's section). Danger stays until dismissed.
 */
export function Toasts({
  alerts,
  onDismiss,
  onAction,
}: {
  alerts: Alert[];
  onDismiss: (id: string) => void;
  onAction: (a: Alert) => void;
}) {
  const visible = alerts.slice(-MAX_VISIBLE).reverse();
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-3 z-40 flex flex-col-reverse gap-2 md:inset-x-auto md:bottom-auto md:right-5 md:top-5 md:w-[380px] md:flex-col lg:absolute lg:right-4 lg:top-4 lg:w-[360px] lg:z-20">
      {visible.map((a) => (
        <Toast key={a.id} a={a} onDismiss={onDismiss} onAction={onAction} />
      ))}
    </div>
  );
}

function Toast({ a, onDismiss, onAction }: { a: Alert; onDismiss: (id: string) => void; onAction: (a: Alert) => void }) {
  useEffect(() => {
    if (a.severity === "danger") return;
    const t = setTimeout(() => onDismiss(a.id), AUTO_DISMISS_MS);
    return () => clearTimeout(t);
  }, [a.id, a.severity, onDismiss]);

  const border = a.severity === "danger" ? "border-rose" : a.severity === "watch" ? "border-amber/70" : "border-line";
  return (
    <div
      role={a.severity === "danger" ? "alert" : "status"}
      className={`toast-enter pointer-events-auto rounded-[12px] border bg-raised p-4 shadow-[0_16px_40px_rgb(0_0_0/0.45)] ${border}`}
    >
      <div className="flex items-start gap-2.5">
        <StatusShape light={LIGHT[a.severity]} size={12} className="mt-1" />
        <div className="min-w-0 flex-1">
          {a.simulated && (
            <p className="mb-0.5 text-[12px] font-bold text-steel">Simulated</p>
          )}
          <p className="text-[15px] font-bold leading-snug text-petal">{a.title}</p>
          <p className="mt-0.5 text-[13.5px] leading-snug text-muted">{a.detail}</p>
          <div className="mt-2 flex items-center gap-1">
            <button
              type="button"
              onClick={() => onAction(a)}
              className="inline-flex h-11 -skew-x-12 items-center rounded-[3px] bg-filigree px-4 text-[14px] font-extrabold text-night transition hover:bg-[#ecd7a6]"
            >
              <span className="skew-x-12">{a.action === "reduce" ? "Preview reduce" : "View"}</span>
            </button>
            <button
              type="button"
              onClick={() => onDismiss(a.id)}
              className="ml-auto inline-flex h-11 items-center px-3 text-[13.5px] text-muted hover:text-petal"
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
