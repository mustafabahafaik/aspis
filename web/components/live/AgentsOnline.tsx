"use client";

import Link from "next/link";
import { AGENT_IDS, isOnline } from "@/lib/agents";
import { useAgents } from "@/lib/useAgents";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { StateDot, STATE_LOOK } from "./AgentsPanel";

/** Compact header link to the Watch room: "Agents online: 4/4" with one status light per agent. */
export function AgentsOnline({ className = "" }: { className?: string }) {
  const feed = useAgents(10_000);
  const reduced = useReducedMotion();
  const agents = feed.kind === "live" ? feed.data.agents : [];
  const online = agents.filter(isOnline).length;
  const known = feed.kind === "live" && agents.length > 0;
  const label = known
    ? `Agents online: ${online} of ${agents.length}. ${agents.map((a) => `${a.name} ${STATE_LOOK[a.state].label.toLowerCase()}`).join(", ")}. Open the Watch room.`
    : feed.kind === "loading"
      ? "Agents: checking. Open the Watch room."
      : "Agents: no signal from the worker. Open the Watch room.";

  return (
    <Link
      href="/live"
      aria-label={label}
      title={known ? agents.map((a) => `${a.name}: ${STATE_LOOK[a.state].label}`).join(" · ") : undefined}
      className={`inline-flex h-11 items-center gap-2 px-3 text-muted transition hover:text-petal ${className}`}
    >
      <span className="inline-flex items-center gap-[3px]" aria-hidden="true">
        {known
          ? agents.map((a) => <StateDot key={a.id} state={a.state} animate={!reduced} className="h-[7px] w-[7px]" />)
          : AGENT_IDS.map((id) => <span key={id} className="h-[7px] w-[7px] rounded-full border border-muted/60" />)}
      </span>
      <span className="tabular-nums" aria-hidden="true">
        <span className="hidden sm:inline">Agents online: </span>
        {known ? `${online}/${agents.length}` : feed.kind === "loading" ? "…" : "—"}
      </span>
    </Link>
  );
}
