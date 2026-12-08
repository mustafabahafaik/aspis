/**
 * Message text (Telegram HTML). Plain English, no advice language.
 */
import type { AspisPosition, AspisPositionsResponse, Light } from "./api.js";
import type { AlertEvent } from "./rules.js";
import type { PosState, Rule } from "./store.js";

export const DISCLAIMER = "Information, not financial advice.";
export const MAX_MESSAGE = 4000; // Telegram's hard limit is 4096

export const LIGHT_EMOJI: Record<Light, string> = { red: "🔴", amber: "🟠", green: "🟢" };
const LIGHT_WORD: Record<Light, string> = { red: "red", amber: "amber", green: "green" };

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const shortWallet = (w: string) => (w.length > 10 ? `${w.slice(0, 4)}…${w.slice(-4)}` : w);

const MINUS = "−";

/** $1.72, $894, $5.8K, $310K, $2.1M */
export function usd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  const s = n < 0 ? MINUS : "";
  if (a < 1000) return `${s}$${a.toFixed(a >= 100 ? 0 : 2)}`;
  for (const [base, unit] of [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ] as const) {
    if (a >= base) {
      const v = a / base;
      return `${s}$${v.toFixed(v >= 100 ? 0 : 1).replace(/\.0$/, "")}${unit}`;
    }
  }
  return `${s}$${a.toFixed(2)}`;
}

export function price(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const a = Math.abs(n);
  const opts: Intl.NumberFormatOptions =
    a >= 10000 ? { maximumFractionDigits: 0 } : a >= 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 };
  return `$${a.toLocaleString("en-US", opts)}`;
}

export function distanceText(d: number | null): string {
  if (d === null) return "no liquidation price";
  if (d >= 1000) return ">999% to liquidation";
  if (d >= 100) return `${Math.round(d)}% to liquidation`;
  return `${d.toFixed(1)}% to liquidation`;
}

export function fundingText(usdPerDay: number | null): string {
  if (usdPerDay === null) return "funding n/a";
  if (usdPerDay < 0) return `pays ${usd(-usdPerDay)}/day`;
  if (usdPerDay > 0) return `earns ${usd(usdPerDay)}/day`;
  return "funding $0/day";
}

const sideWord = (side: "long" | "short") => side;

/** The visible book ends before the liquidation price: shield and ratio are lower bounds. */
const lowerBound = (p: AspisPosition) => p.shield.shieldIsLowerBound ?? p.shield.bookExhausted;
const ge = (p: AspisPosition) => (lowerBound(p) ? "≥ " : "");
const pctShort = (n: number) => `${n >= 10 ? Math.round(n) : n.toFixed(1)}%`;

/** "Visible book ends 2.0% away; liquidation is 47% away." when the shield is a lower bound. */
export function bookEndsNote(p: AspisPosition): string | null {
  if (!lowerBound(p) || p.shield.bookCoversPct == null || p.distanceToLiqPct == null) return null;
  return `Visible book ends ${pctShort(p.shield.bookCoversPct)} away; liquidation is ${pctShort(p.distanceToLiqPct)} away.`;
}

function shieldLine(p: AspisPosition): string {
  const s = p.shield;
  if (p.liqPrice === null) return "shield: out of reach";
  if (s.usdToLiq === null && s.biggestBurstUsd === null) return "shield: not computed";
  const ratio = s.ratio !== null ? ` (${ge(p)}${s.ratio.toFixed(1)}×)` : "";
  return `shield ${s.usdToLiq !== null ? ge(p) : ""}${usd(s.usdToLiq)} vs burst ${usd(s.biggestBurstUsd)}${ratio}`;
}

/** One compact block per position, riskiest first. */
export function statusText(wallet: string, resp: AspisPositionsResponse): string {
  const head = `<b>${esc(shortWallet(wallet))}</b>`;
  if (!resp.positions.length) return `${head}\nNo open Phoenix positions right now. Watching anyway.`;
  const rank: Record<Light, number> = { red: 0, amber: 1, green: 2 };
  const sorted = [...resp.positions].sort(
    (a, b) =>
      rank[a.light] - rank[b.light] ||
      (a.distanceToLiqPct ?? Infinity) - (b.distanceToLiqPct ?? Infinity) ||
      b.notionalUsd - a.notionalUsd,
  );
  const lines = [head];
  for (const p of sorted) {
    lines.push(
      `${LIGHT_EMOJI[p.light]} <b>${esc(p.symbol)}</b> ${sideWord(p.side)} · ${usd(p.notionalUsd)} · ${distanceText(p.distanceToLiqPct)}`,
      `    ${shieldLine(p)} · ${fundingText(p.funding.usdPerDay)}`,
    );
  }
  return lines.join("\n");
}

function ruleQuote(rule: Rule): string {
  return `Your rule (written ${rule.createdAt.slice(0, 10)}): "${esc(rule.text)}"`;
}

/** Full alert text. `simulated` prefixes it clearly and forces a red headline. */
export function alertText(ev: AlertEvent, opts: { simulated?: boolean } = {}): string {
  const prefix = opts.simulated ? "<b>[SIMULATED]</b> " : "";
  const wallet = esc(shortWallet(ev.wallet));
  const lines: string[] = [];

  if (ev.triggers[0] === "liquidated") {
    const g = ev.prev;
    const e = ev.liquidation;
    const fill = e?.price ? Number(e.price) : null;
    const size = e?.size ? Number(e.size) : g.sizeBase;
    const when = e ? new Date(e.timestamp * 1000).toISOString().slice(11, 16) + " UTC" : "since the last check";
    lines.push(
      `${prefix}💥 <b>${esc(g.symbol)} ${sideWord(g.side)}</b> · ${wallet}`,
      `Liquidated: ${size} ${esc(g.symbol)} at ${price(fill)} (${when}), per Phoenix.`,
      `At stake: about ${usd(fill !== null ? size * fill : g.notionalUsd)} of position. It is no longer open.`,
      `→ Review the account in Aspis.`,
    );
    return [...lines, "", `<i>${DISCLAIMER}</i>`].join("\n");
  }

  const p = ev.position!;
  const light: Light = opts.simulated ? "red" : p.light;
  const d = p.distanceToLiqPct;
  const flow = p.side === "long" ? "selling" : "buying";
  const burst = p.side === "long" ? "sell" : "buy";

  const urgent = ev.critical ? "🚨 " : "";
  lines.push(`${prefix}${urgent}${LIGHT_EMOJI[light]} <b>${esc(p.symbol)} ${sideWord(p.side)}</b> · ${wallet}`);

  // what changed
  for (const t of ev.triggers) {
    if (t === "distance") lines.push(`Now ${d !== null ? `${d.toFixed(1)}%` : "?"} from liquidation (crossed ${ev.level}%).`);
    if (t === "light_worse")
      lines.push(`Risk light: ${LIGHT_WORD[ev.fromLight ?? "amber"]} → ${LIGHT_WORD[ev.toLight ?? light]}.`);
    if (t === "rule" && !ev.triggers.includes("distance") && ev.rule)
      lines.push(`Now ${d !== null ? `${d.toFixed(1)}%` : "?"} from liquidation (below your ${ev.rule.pct}% rule).`);
    if (t === "funding_flip")
      lines.push(
        `Funding turned against you: now ${fundingText(p.funding.usdPerDay)}` +
          (ev.prevFunding ? ` (it was ${fundingText(ev.prevFunding).replace(/^earns/, "earning").replace(/^pays/, "paying")}).` : "."),
      );
  }

  // dollar impact
  if (d !== null) lines.push(`Mark ${price(p.markPrice)} · liquidation ${price(p.liqPrice)}.`);
  const stake = [`${usd(p.notionalUsd)} position`];
  if (ev.triggers.includes("funding_flip") && p.funding.usdPerDay !== null)
    stake.push(`about ${usd(-p.funding.usdPerDay * 30)}/month at this funding rate`);
  lines.push(`At stake: ${stake.join(", ")}.`);
  if (p.liqPrice !== null && p.shield.usdToLiq !== null) {
    const vs =
      p.shield.ratio !== null ? ` — ${ge(p)}${p.shield.ratio.toFixed(1)}× today's biggest 1-min ${burst} burst` : "";
    lines.push(`Shield: ${ge(p)}${usd(p.shield.usdToLiq)} of ${flow} on Phoenix would reach ${price(p.liqPrice)}${vs}.`);
    const note = bookEndsNote(p);
    if (note) lines.push(note);
  }

  // one action
  lines.push(`→ Review the position (buttons below).`);
  if (ev.rule) lines.push("", ruleQuote(ev.rule));
  return [...lines, "", `<i>${DISCLAIMER}</i>`].join("\n");
}

/** Single line used in the hourly digest. */
export function digestLine(ev: AlertEvent, at: number): string {
  const time = new Date(at).toISOString().slice(11, 16);
  const s = ev.position ?? ev.prev;
  const name = `${esc(s.symbol)} ${s.side} (${esc(shortWallet(ev.wallet))})`;
  const d = ev.position?.distanceToLiqPct ?? null;
  const parts: string[] = [];
  for (const t of ev.triggers) {
    if (t === "distance") parts.push(`crossed ${ev.level}%, now ${d?.toFixed(1)}%`);
    if (t === "light_worse") parts.push(`light ${ev.fromLight} → ${ev.toLight}`);
    if (t === "rule" && ev.rule) parts.push(`below your ${ev.rule.pct}% rule`);
    if (t === "funding_flip" && ev.position) parts.push(`funding now ${fundingText(ev.position.funding.usdPerDay)}`);
  }
  return `• ${time} UTC ${name}: ${parts.join("; ")}`;
}

export function digestText(lines: string[], limit: number): string {
  const body = lines.length > 25 ? [...lines.slice(0, 25), `• …and ${lines.length - 25} more`] : lines;
  return [
    `🗒 <b>Aspis digest</b> — ${lines.length} alert${lines.length === 1 ? "" : "s"} held back (daily limit of ${limit} reached)`,
    ...body,
    "",
    `<i>${DISCLAIMER}</i>`,
  ].join("\n");
}

export function clip(text: string): string {
  return text.length <= MAX_MESSAGE ? text : `${text.slice(0, MAX_MESSAGE - 20)}\n…(truncated)`;
}

export function lastSeenSummary(positions: Record<string, PosState>): string {
  const list = Object.values(positions).filter((p) => !p.goneSince);
  if (!list.length) return "no open positions";
  const rank: Record<Light, number> = { red: 0, amber: 1, green: 2 };
  const worst = list.reduce((a, b) => (rank[b.light] < rank[a.light] ? b : a));
  return `${list.length} position${list.length === 1 ? "" : "s"}, worst ${LIGHT_EMOJI[worst.light]} ${esc(worst.symbol)} (${distanceText(worst.distance)})`;
}
