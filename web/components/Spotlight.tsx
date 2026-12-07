"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { SpotlightResponse } from "@/lib/spotlight";
import { EXAMPLE_WALLETS, shortWallet } from "@/lib/format";
import { PositionCard } from "./PositionCard";

const DESKTOP = "(min-width: 1024px)";
const REFRESH_MS = 60_000;

function subscribeDesktop(cb: () => void) {
  const mq = window.matchMedia(DESKTOP);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

/**
 * Start page, desktop only: one real position from an example wallet (GET /api/spotlight), with the
 * example wallets as chips under it. Phones never fetch it.
 */
export function Spotlight() {
  const desktop = useSyncExternalStore(subscribeDesktop, () => window.matchMedia(DESKTOP).matches, () => false);
  const [state, setState] = useState<{ kind: "loading" } | { kind: "ready"; data: SpotlightResponse } | { kind: "error"; message: string }>({
    kind: "loading",
  });

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const load = async () => {
      try {
        const res = await fetch("/api/spotlight", { cache: "no-store", signal: controller.signal });
        const body = (await res.json().catch(() => ({}))) as Partial<SpotlightResponse> & { message?: string };
        if (!res.ok || !body.position) throw new Error(body.message ?? `HTTP ${res.status}`);
        if (alive) setState({ kind: "ready", data: body as SpotlightResponse });
      } catch (err) {
        if (!alive || (err as Error).name === "AbortError") return;
        setState((s) => (s.kind === "ready" ? s : { kind: "error", message: (err as Error).message }));
      }
      if (alive) timer = setTimeout(load, REFRESH_MS);
    };
    void load();
    return () => {
      alive = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [desktop]);

  return (
    <section aria-label="Live preview" className="w-full max-w-[520px]">
      <p className="mb-3 flex items-center gap-2 text-[14px] text-petal/90">
        <span className="h-2 w-2 rounded-full bg-moss" aria-hidden="true" />
        Live from Phoenix right now
        {state.kind === "ready" && (
          <span className="text-muted">
            · <span className="font-mono text-[13px]">{shortWallet(state.data.wallet)}</span> · {state.data.label.toLowerCase()}
            {state.data.stale ? " · last known" : ""}
          </span>
        )}
      </p>
      {state.kind === "ready" ? (
        <div className="shadow-[0_24px_80px_rgb(0_0_0/0.4)]">
          <PositionCard p={state.data.position} wallet={state.data.wallet} />
        </div>
      ) : state.kind === "loading" ? (
        <div className="h-[520px] animate-pulse rounded-[14px] border border-line bg-surface/80" role="status" aria-label="Reading a live position" />
      ) : (
        <div className="rounded-[14px] border border-line bg-surface/90 p-6 text-[15px] leading-relaxed text-muted">
          The live preview isn&apos;t available right now ({state.message}). The example wallets below still open live.
        </div>
      )}

      <p className="mb-2 mt-6 text-[13px] text-muted">Or try a live wallet</p>
      <ul className="flex flex-wrap gap-2">
        {EXAMPLE_WALLETS.map((ex) => (
          <li key={ex.wallet}>
            <Link
              href={`/w/${ex.wallet}`}
              className="inline-flex h-11 items-center rounded-full border border-line bg-surface/70 px-4 text-[14px] text-petal backdrop-blur transition hover:border-filigree/60"
            >
              {ex.label}
              <span className="sr-only"> — {ex.hint}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
