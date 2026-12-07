"use client";

import { useEffect, useRef, useState } from "react";
import type { AgentsResponse } from "./agents";

export type AgentsFeed =
  | { kind: "loading" }
  | { kind: "live"; data: AgentsResponse; /** worker clock minus ours (ms) */ offset: number; at: number; stale: boolean }
  | { kind: "error"; message: string; last: { data: AgentsResponse; offset: number; at: number } | null };

/**
 * Polls /api/agents every `everyMs` while the tab is visible (and once more when it comes back).
 * `onData(next, prev)` runs for every answer, outside rendering, so callers can react to changes.
 */
export function useAgents(everyMs: number, onData?: (next: AgentsResponse, prev: AgentsResponse | null) => void): AgentsFeed {
  const [feed, setFeed] = useState<AgentsFeed>({ kind: "loading" });
  const onDataRef = useRef(onData);
  useEffect(() => {
    onDataRef.current = onData;
  }, [onData]);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | null = null;
    let prev: AgentsResponse | null = null;
    let last: { data: AgentsResponse; offset: number; at: number } | null = null;

    const run = async () => {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return; // resumes on visibilitychange
      controller?.abort();
      controller = new AbortController();
      try {
        const res = await fetch("/api/agents", { cache: "no-store", signal: controller.signal });
        const body = (await res.json().catch(() => ({}))) as Partial<AgentsResponse> & { message?: string; stale?: boolean };
        if (!res.ok || !Array.isArray(body.agents)) throw new Error(body.message ?? `HTTP ${res.status}`);
        if (!alive) return;
        const data = body as AgentsResponse;
        const at = Date.now();
        last = { data, offset: data.serverTime - at, at };
        setFeed({ kind: "live", ...last, stale: !!body.stale });
        onDataRef.current?.(data, prev);
        prev = data;
      } catch (err) {
        if (!alive || (err as Error).name === "AbortError") return;
        setFeed({ kind: "error", message: (err as Error).message || "The agents can't be reached right now.", last });
      }
      if (alive && document.visibilityState === "visible") timer = setTimeout(run, everyMs);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void run();
    };
    document.addEventListener("visibilitychange", onVisible);
    void run();
    return () => {
      alive = false;
      clearTimeout(timer);
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [everyMs]);

  return feed;
}
