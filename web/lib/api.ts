import type { AspisPosition, AspisPositionsResponse, Light } from "@/types/aspis";

export class ApiError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

const USE_MOCK = process.env.NEXT_PUBLIC_USE_MOCK === "1";
const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "";

export async function fetchPositions(
  wallet: string,
  signal?: AbortSignal,
): Promise<AspisPositionsResponse> {
  if (USE_MOCK) {
    const mod = await import("@/mocks/positions.json");
    await new Promise((r) => setTimeout(r, 450));
    const data = mod.default as unknown as AspisPositionsResponse;
    return { ...data, wallet, asOf: new Date().toISOString() };
  }

  let res: Response;
  try {
    res = await fetch(
      `${API_BASE}/api/positions?wallet=${encodeURIComponent(wallet)}`,
      { cache: "no-store", signal },
    );
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError("Network error — check your connection and try again.");
  }

  if (!res.ok) {
    let serverMessage: string | undefined;
    try {
      const body = (await res.json()) as { message?: string };
      serverMessage = body?.message;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(errorMessage(res.status, serverMessage), res.status);
  }
  return (await res.json()) as AspisPositionsResponse;
}

/** Plain-language message for each status the positions API returns. */
function errorMessage(status: number, serverMessage?: string): string {
  switch (status) {
    case 400:
      return "That isn't a valid Solana wallet address. Check it and try again.";
    case 502:
      return "Phoenix didn't answer for this wallet. This is usually brief — try again in a moment.";
    case 503:
      return "Phoenix is rate-limiting requests right now. Wait a few seconds and retry.";
    default:
      return serverMessage ?? `Something went wrong (HTTP ${status}). Try again in a moment.`;
  }
}

/** Errors where retrying the same request can't help. */
export function isPermanentError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 400;
}

const LIGHT_RANK: Record<Light, number> = { red: 0, amber: 1, green: 2 };

/** Riskiest first: red, amber, green; then closest to liquidation. */
export function sortByRisk(positions: AspisPosition[]): AspisPosition[] {
  return [...positions].sort((a, b) => {
    const byLight = LIGHT_RANK[a.light] - LIGHT_RANK[b.light];
    if (byLight !== 0) return byLight;
    const da = a.distanceToLiqPct ?? Number.POSITIVE_INFINITY;
    const db = b.distanceToLiqPct ?? Number.POSITIVE_INFINITY;
    if (da !== db) return da - db;
    return b.notionalUsd - a.notionalUsd;
  });
}
