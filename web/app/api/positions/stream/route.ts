import { NextResponse, connection } from "next/server";
import { buildPositions } from "@/lib/positions";
import { RateLimitedError } from "@/lib/phoenix";
import type { PipelineEvent } from "@/types/aspis";

/**
 * GET /api/positions/stream?wallet=… — the same pipeline as /api/positions, as Server-Sent Events.
 * One `step` event as each real step finishes (with its measured duration), then `done` with the
 * full AspisPositionsResponse, or `error`. The agent console on the wallet page and the Position
 * view draws from these; the client falls back to /api/positions if streaming fails.
 */
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export async function GET(req: Request) {
  await connection();
  const wallet = new URL(req.url).searchParams.get("wallet")?.trim() ?? "";
  if (!BASE58.test(wallet)) {
    return NextResponse.json({ error: "invalid_wallet", message: "Expected a base58 Solana address." }, { status: 400 });
  }

  const enc = new TextEncoder();
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (ev: PipelineEvent) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`));
        } catch {
          closed = true; // the client went away
        }
      };
      controller.enqueue(enc.encode(": aspis pipeline\n\n")); // flush the headers right away
      const t0 = performance.now();
      try {
        const data = await buildPositions(wallet, (step) => send({ type: "step", step }));
        send({ type: "done", totalMs: Math.round(performance.now() - t0), data });
      } catch (err) {
        if (err instanceof RateLimitedError) {
          send({ type: "error", status: 503, error: "rate_limited", message: "Phoenix is rate-limiting us. Try again in a few seconds." });
        } else {
          console.error("[api/positions/stream]", err);
          send({ type: "error", status: 502, error: "upstream_error", message: "Could not read this wallet from Phoenix." });
        }
      } finally {
        if (!closed) controller.close();
        closed = true;
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      // no-transform keeps compression from buffering the stream
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
