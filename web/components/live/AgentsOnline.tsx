"use client";

import Link from "next/link";
import { AGENT_IDS, isOnline } from "@/lib/agents";
import { useAgents } from "@/lib/useAgents";
import { useReducedMotion } from "@/lib/useReducedMotion";
import { StateDot, STATE_LOOK } from "./AgentsPanel";

/** The four agents as a short list (wallet page sidebar), linking to the Watch room. */
export function AgentsList({ className = "" }: { className?: string }) {
  const feed = useAgents(10_000);
  const reduced = useReducedMotion();
  const agents = feed.kind === "live" ? feed.data.agents : [];
  return (
    <section aria-label="Aspis agents" className={`rounded-[14px] border border-line bg-surface px-4 py-3 ${className}`}>
      <h2 className="text-[13px] font-semibold text-petal">
        Agents{" "}
        {agents.length > 0 && (
          <span className="font-normal text-muted">
            · {agents.filter(isOnline).length}/{agents.length} online
          </span>
        )}
      </h2>
      {agents.length === 0 ? (
        <p className="mt-1.5 text-[13px] text-muted">{feed.kind === "loading" ? "Checking…" : "No signal from the worker right now."}</p>
      ) : (
        <ul className="mt-1.5 space-y-1">
          {agents.map((a) => (
            <li key={a.id} className="flex items-center gap-2 text-[13px]">
              <StateDot state={a.state} animate={!reduced} />
              <span className="min-w-0 flex-1 truncate text-petal">{a.name}</span>
              <span className={`shrink-0 text-[12px] ${STATE_LOOK[a.state].text}`}>{STATE_LOOK[a.state].label}</span>
            </li>
          ))}
        </ul>
      )}
      <Link href="/live" className="-mb-2 inline-flex h-11 items-center text-[13px] font-semibold text-filigree underline decoration-filigree/40 underline-offset-4 hover:decoration-filigree">
        Open the Watch room →
      </Link>
    </section>
  );
}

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
