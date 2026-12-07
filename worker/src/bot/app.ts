/**
 * Aspis Telegram bot: commands, alert delivery (daily budget + hourly digest)
 * and the polling loop.
 */
import { Bot, GrammyError, InlineKeyboard, type Context } from "grammy";
import type { BotConfig as GrammyBotConfig } from "grammy";
import { ApiError, fetchLiquidations, fetchPositions, RateLimiter, type AspisPositionsResponse, type LiquidationEntry } from "./api.js";
import { recordActivity } from "../activity.js";
import { agents, dur } from "../agents.js";
import type { BotConfig } from "./config.js";
import { alertText, clip, digestLine, digestText, DISCLAIMER, esc, lastSeenSummary, shortWallet, statusText } from "./format.js";
import { appendLedger, newLedgerEntry, type LedgerEntry } from "./ledger.js";
import {
  admit,
  baselineState,
  evaluateSnapshot,
  isBelow,
  LEVELS,
  liquidatedEvent,
  matchLiquidation,
  posKey,
  type AlertEvent,
} from "./rules.js";
import { usageStats, utcDay, type ChatState, type Store, type Subscription } from "./store.js";

export const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** The bot's triggers in plain words, for the Watch room feed. */
const TRIGGER_WORDS: Record<string, string> = {
  liquidated: "liquidated",
  distance: "distance threshold",
  light_worse: "risk light worsened",
  rule: "custom rule",
  funding_flip: "funding flipped",
};
/** Give up telling liquidated from closed after this long; drop the position silently. */
const GONE_GIVE_UP_MS = 30 * 60 * 1000;

const KNOWN_COMMANDS = new Set(["start", "help", "whoami", "watch", "unwatch", "list", "status", "rule", "simulate", "stats"]);

export const PUBLIC_COMMANDS = [
  { command: "watch", description: "Watch a wallet: /watch <wallet>" },
  { command: "unwatch", description: "Stop watching: /unwatch <wallet>" },
  { command: "list", description: "Wallets you watch" },
  { command: "status", description: "Fresh status of watched wallets" },
  { command: "rule", description: "Your Calm Me rule: /rule 5 <your plan>" },
  { command: "whoami", description: "Show this chat's id" },
  { command: "help", description: "How Aspis works" },
];

const HELP = [
  "<b>Commands</b>",
  "/watch &lt;wallet&gt; — watch a Phoenix wallet (up to 3)",
  "/unwatch &lt;wallet&gt; — stop watching it",
  "/list — wallets you watch",
  "/status — fresh numbers for every watched wallet",
  "/rule &lt;percent&gt; &lt;text&gt; — write your own plan while calm; Aspis quotes it back when a position gets that close to liquidation. /rule shows it, /rule off removes it.",
  "/whoami — this chat's id",
  "",
  "Alerts: risk light worsens, distance to liquidation crosses 10/5/3/2/1 %, funding turns against you, or a position is liquidated. At most 5 a day; anything under 2% from liquidation always comes through, the rest waits for an hourly digest.",
  "",
  "Aspis is read-only. It never asks for a private key, seed phrase or wallet connection.",
  `<i>${DISCLAIMER}</i>`,
].join("\n");

const START = [
  "🛡 <b>Aspis</b> watches your Phoenix perp positions and tells you how thick the shield is between you and liquidation.",
  "Alerts are about your positions only: what changed, what it means in dollars, one link to act on.",
  "Read-only: Aspis never asks for a private key, seed phrase or wallet connection.",
  "",
  "<b>How to use:</b> send /watch followed by your wallet address. /help lists everything else.",
  "",
  `<i>${DISCLAIMER}</i>`,
].join("\n");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), "[bot]", ...a);

type Button = { text: string; url: string };

export class AspisBot {
  readonly bot: Bot;
  readonly limiter: RateLimiter;
  private stopping = false;
  private wake: (() => void) | null = null;

  constructor(
    readonly cfg: BotConfig,
    readonly store: Store,
    opts: { botInfo?: NonNullable<GrammyBotConfig<Context>["botInfo"]> } = {},
  ) {
    this.bot = new Bot(cfg.token, opts.botInfo ? { botInfo: opts.botInfo } : undefined);
    this.limiter = new RateLimiter(cfg.apiGapMs);
    this.registerCommands();
    // agents panel: every Telegram call except empty long polls, without chat ids or text
    this.bot.api.config.use(async (prev, method, payload, signal) => {
      const t0 = performance.now();
      try {
        const res = await prev(method, payload, signal);
        const ms = performance.now() - t0;
        if (method === "getUpdates") {
          const n = res.ok && Array.isArray(res.result) ? res.result.length : 0;
          if (!res.ok) agents.bot.op(`getUpdates → ${res.error_code}`, false);
          else if (n) agents.bot.op(`getUpdates → ${n} update${n === 1 ? "" : "s"}`);
        } else {
          agents.bot.op(`${method} → ${res.ok ? "ok" : res.error_code} · ${dur(ms)}`, res.ok);
        }
        return res;
      } catch (err) {
        if (method !== "getUpdates" || !signal?.aborted) agents.bot.op(`${method} → network error`, false);
        throw err;
      }
    });
    this.bot.catch((err) => log("handler error:", err.error instanceof Error ? err.error.message : err.error));
  }

  isAdmin(chatId: string | number): boolean {
    return this.cfg.adminChatId !== null && String(chatId) === this.cfg.adminChatId;
  }

  // ---------------- sending ----------------

  buttons(wallet: string, solflareUrl?: string): Button[] {
    const b: Button[] = [{ text: "Open in Aspis", url: `${this.cfg.publicWebUrl}/w/${wallet}` }];
    if (solflareUrl) b.push({ text: "Open in Solflare", url: solflareUrl });
    return b;
  }

  /**
   * Send HTML text with URL buttons. Telegram refuses some button URLs (e.g.
   * http://localhost during development): retry with only https buttons and
   * the remaining links as plain text, then with no buttons at all.
   */
  async send(chatId: string | number, text: string, buttons: Button[] = []): Promise<boolean> {
    const kb = (list: Button[]) => {
      if (!list.length) return undefined;
      const k = new InlineKeyboard();
      list.forEach((b) => k.url(b.text, b.url));
      return k;
    };
    const attempt = (body: string, list: Button[]) =>
      this.bot.api.sendMessage(chatId, clip(body), {
        parse_mode: "HTML",
        reply_markup: kb(list),
        link_preview_options: { is_disabled: true },
      });
    try {
      await attempt(text, buttons);
      return true;
    } catch (err) {
      if (!(err instanceof GrammyError) || err.error_code !== 400 || !buttons.length) {
        log("send failed:", err instanceof GrammyError ? err.description : (err as Error).message);
        return false;
      }
      const https = buttons.filter((b) => b.url.startsWith("https://"));
      const asText = buttons.filter((b) => !b.url.startsWith("https://")).map((b) => `${b.text}: ${esc(b.url)}`);
      try {
        await attempt(asText.length ? `${text}\n\n${asText.join("\n")}` : text, https);
        return true;
      } catch {
        try {
          await attempt(text, []);
          return true;
        } catch (err3) {
          log("send failed:", err3 instanceof GrammyError ? err3.description : (err3 as Error).message);
          return false;
        }
      }
    }
  }

  private ledgerFor(chat: ChatState, ev: AlertEvent, at: number): LedgerEntry {
    const p = ev.position;
    const g = ev.prev;
    const liqFill = ev.liquidation?.price ? Number(ev.liquidation.price) : null;
    return newLedgerEntry({
      chatId: chat.chatId,
      at,
      wallet: ev.wallet,
      symbol: p?.symbol ?? g.symbol,
      side: p?.side ?? g.side,
      subaccount: p?.subaccount ?? g.subaccount,
      trigger: ev.triggers[0],
      triggers: ev.triggers,
      critical: ev.critical,
      light: p?.light ?? g.light,
      markPrice: p ? p.markPrice : (liqFill ?? g.markPrice),
      liqPrice: p ? p.liqPrice : g.liqPrice,
      distanceToLiqPct: p ? p.distanceToLiqPct : 0,
      shield: {
        usdToLiq: p ? p.shield.usdToLiq : g.shieldUsd,
        biggestBurstUsd: p ? p.shield.biggestBurstUsd : g.burstUsd,
      },
      funding: { usdPerDay: p ? p.funding.usdPerDay : g.fundingUsdPerDay },
    });
  }

  /** Deliver one real alert: now (budget/critical) or into the hourly digest. */
  async dispatch(chat: ChatState, ev: AlertEvent, now = Date.now()): Promise<"sent" | "digest" | "failed"> {
    const ledger = this.ledgerFor(chat, ev, now);
    const decision = admit(chat.budget, ev.critical, this.cfg.dailyBudget, utcDay(now));
    if (decision === "digest") {
      chat.digest.push({ at: now, line: digestLine(ev, now), wallet: ev.wallet, ledger: { ...ledger, delivery: "digest" } });
      return "digest";
    }
    const solflare = ev.position?.actions.solflareUrl ?? ev.prev.solflareUrl;
    const ok = await this.send(chat.chatId, alertText(ev), this.buttons(ev.wallet, solflare));
    if (!ok) {
      if (!ev.critical) chat.budget.sent = Math.max(0, chat.budget.sent - 1);
      return "failed";
    }
    appendLedger(this.cfg.ledgerPath, ledger);
    this.store.recordAlerts(1, now);
    agents.bot.count("alertsSent");
    // Watch room: anonymous (no chat, no wallet)
    recordActivity({
      kind: "alert",
      text: `Telegram alert sent: ${ledger.symbol} ${ledger.side} — ${TRIGGER_WORDS[ev.triggers[0]] ?? ev.triggers[0]}`,
      symbol: ledger.symbol,
      side: ledger.side,
      tag: ev.triggers[0],
    });
    return "sent";
  }

  async sendDigests(now = Date.now()): Promise<void> {
    for (const chat of Object.values(this.store.state.chats)) {
      if (!chat.digest.length) continue;
      if (now - Math.max(chat.lastDigestAt, chat.digest[0].at) < this.cfg.digestEveryMs) continue;
      const wallets = [...new Set(chat.digest.map((d) => d.wallet))].slice(0, 3);
      const ok = await this.send(
        chat.chatId,
        digestText(chat.digest.map((d) => d.line), this.cfg.dailyBudget),
        wallets.map((w) => ({ text: `Open ${shortWallet(w)} in Aspis`, url: `${this.cfg.publicWebUrl}/w/${w}` })),
      );
      if (!ok) continue;
      for (const d of chat.digest) appendLedger(this.cfg.ledgerPath, d.ledger);
      this.store.recordAlerts(chat.digest.length, now);
      agents.bot.count("alertsSent", chat.digest.length);
      recordActivity({
        kind: "alert",
        text: `Telegram digest sent: ${chat.digest.length} alert${chat.digest.length === 1 ? "" : "s"}`,
        tag: "digest",
        n: { count: chat.digest.length },
      });
      chat.digest = [];
      chat.lastDigestAt = now;
      this.store.save();
    }
  }

  // ---------------- polling ----------------

  /** Poll one wallet and evaluate it for every chat watching it. */
  async pollWallet(wallet: string): Promise<void> {
    let resp: AspisPositionsResponse;
    const t0 = performance.now();
    try {
      resp = await fetchPositions(this.cfg, this.limiter, wallet);
      agents.bot.op(`positions ${shortWallet(wallet)} → 200 · ${resp.positions.length} open · ${dur(performance.now() - t0)}`);
    } catch (err) {
      agents.bot.op(`positions ${shortWallet(wallet)} → ${err instanceof ApiError && err.status ? err.status : "error"}`, false);
      if (err instanceof ApiError && err.busy) {
        log(`${shortWallet(wallet)}: rate-limited (${err.status}); backing off ${this.cfg.backoffMs / 1000}s, keeping last state`);
        await this.sleep(this.cfg.backoffMs);
      } else {
        log(`${shortWallet(wallet)}: ${(err as Error).message}; keeping last state`);
      }
      return;
    }

    const now = Date.now();
    let liqs: LiquidationEntry[] | null | undefined; // undefined: not fetched yet, null: failed
    const getLiqs = async () => {
      if (liqs === undefined) {
        try {
          const t1 = performance.now();
          liqs = await fetchLiquidations(this.cfg, this.limiter, wallet);
          agents.bot.op(`liquidation-history ${shortWallet(wallet)} → 200 · ${dur(performance.now() - t1)}`);
        } catch (err) {
          agents.bot.op(`liquidation-history ${shortWallet(wallet)} → error`, false);
          liqs = null;
          log(`${shortWallet(wallet)}: liquidation history unavailable (${(err as Error).message})`);
        }
      }
      return liqs;
    };

    for (const chat of this.store.watchers().get(wallet) ?? []) {
      const sub = chat.wallets[wallet];
      if (!sub) continue;
      const { positions, events, gone } = evaluateSnapshot(sub, resp, chat.rule, now);

      for (const g of gone) {
        const entries = await getLiqs();
        const match = entries ? matchLiquidation(g, entries) : null;
        if (match) events.push(liquidatedEvent(wallet, g, match));
        else if (entries === null && now - (g.goneSince ?? now) < GONE_GIVE_UP_MS) {
          positions[g.key] = { ...g, goneSince: g.goneSince ?? now }; // retry next cycle
        }
        // else: closed (or undecidable for too long) -> stop tracking silently
      }

      if (chat.wallets[wallet] !== sub) continue; // unwatched while we were waiting
      sub.positions = positions;
      sub.baselined = true;
      sub.lastPolledAt = now;
      for (const ev of events) {
        const r = await this.dispatch(chat, ev, now);
        log(`${shortWallet(wallet)} ${ev.prev.symbol}: ${ev.triggers.join("+")}${ev.critical ? " (critical)" : ""} -> ${r}`);
      }
    }
    this.store.save();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.wake = null;
        resolve();
      }, ms);
      this.wake = () => {
        clearTimeout(t);
        this.wake = null;
        resolve();
      };
    });
  }

  async runLoop(): Promise<void> {
    const agent = agents.bot;
    while (!this.stopping) {
      const started = Date.now();
      const wallets = [...this.store.watchers().keys()];
      const sentBefore = agent.s.today.alertsSent ?? 0;
      agent.begin("Checking watched wallets", wallets.length);
      for (const [i, w] of wallets.entries()) {
        if (this.stopping) break;
        agent.step(`Checking wallet ${i + 1}/${wallets.length} · ${shortWallet(w)}`, i);
        try {
          await this.pollWallet(w);
          agent.count("walletChecks");
        } catch (err) {
          log(`poll ${shortWallet(w)} crashed: ${(err as Error).message}`);
        }
      }
      try {
        agent.step("Sending hourly digests that are due");
        await this.sendDigests();
      } catch (err) {
        log(`digest failed: ${(err as Error).message}`);
      }
      const sent = Math.max(0, (agent.s.today.alertsSent ?? 0) - sentBefore);
      agent.end(
        wallets.length
          ? `${wallets.length} wallet${wallets.length === 1 ? "" : "s"} checked, ${sent} alert${sent === 1 ? "" : "s"} sent in ${((Date.now() - started) / 1000).toFixed(1)} s`
          : "No wallets watched in Telegram yet",
      );
      if (this.stopping) break;
      const delay = Math.max(1_000, this.cfg.cycleMs - (Date.now() - started));
      agent.wait("Polling Telegram for commands", Date.now() + delay);
      await this.sleep(delay);
    }
  }

  stop(): void {
    this.stopping = true;
    this.wake?.();
  }

  // ---------------- commands ----------------

  private registerCommands(): void {
    const b = this.bot;
    // usage counters: which known command was used, and which chats ever used the bot
    b.use(async (ctx, next) => {
      const text = ctx.message?.text ?? "";
      const cmd = text.startsWith("/") ? text.slice(1).split(/[\s@]/)[0].toLowerCase() : "";
      const known = !!ctx.chat && KNOWN_COMMANDS.has(cmd);
      if (ctx.chat && known) {
        this.store.recordCommand(cmd);
        this.store.recordChat(ctx.chat.id);
        try {
          this.store.save();
        } catch (err) {
          log("could not save usage:", (err as Error).message);
        }
      }
      const t0 = performance.now();
      await next();
      if (known) {
        agents.bot.count("commandsHandled");
        agents.bot.op(`/${cmd} handled · ${dur(performance.now() - t0)}`);
      }
    });
    b.command("start", (ctx) => ctx.reply(START, { parse_mode: "HTML" }));
    b.command("help", (ctx) => ctx.reply(HELP, { parse_mode: "HTML" }));
    b.command("whoami", (ctx) =>
      ctx.reply(
        `This chat's id: <code>${ctx.chat.id}</code>` +
          (this.cfg.adminChatId === null ? "\nTo enable admin commands, put it in worker/.env as ADMIN_CHAT_ID and restart the bot." : ""),
        { parse_mode: "HTML" },
      ),
    );
    b.command("watch", (ctx) => this.cmdWatch(ctx));
    b.command("unwatch", (ctx) => this.cmdUnwatch(ctx));
    b.command("list", (ctx) => this.cmdList(ctx));
    b.command("status", (ctx) => this.cmdStatus(ctx));
    b.command("rule", (ctx) => this.cmdRule(ctx));
    b.command("simulate", (ctx) => this.cmdSimulate(ctx));
    b.command("stats", (ctx) => this.cmdStats(ctx));
  }

  private arg(ctx: Context): string {
    return (typeof ctx.match === "string" ? ctx.match : "").trim();
  }

  private async fetchForCommand(wallet: string): Promise<AspisPositionsResponse | string> {
    try {
      return await fetchPositions(this.cfg, this.limiter, wallet);
    } catch (err) {
      if (err instanceof ApiError && err.busy) return "Phoenix is rate-limiting requests right now.";
      if (err instanceof ApiError && err.status === 400) return "Phoenix didn't accept that wallet address.";
      return "Couldn't reach the Aspis service right now.";
    }
  }

  async cmdWatch(ctx: Context): Promise<void> {
    const chatId = ctx.chat!.id;
    const wallet = this.arg(ctx);
    if (!wallet) {
      await ctx.reply("Send it like this: /watch <wallet address>");
      return;
    }
    if (!BASE58.test(wallet)) {
      await ctx.reply("That doesn't look like a Solana wallet address (base58, 32–44 characters).");
      return;
    }
    const chat = this.store.chat(chatId);
    const already = !!chat.wallets[wallet];
    if (!already && Object.keys(chat.wallets).length >= this.cfg.maxWalletsPerChat) {
      await ctx.reply(`You can watch up to ${this.cfg.maxWalletsPerChat} wallets. /unwatch one first (see /list).`);
      return;
    }
    await ctx.replyWithChatAction("typing").catch(() => undefined);
    const resp = await this.fetchForCommand(wallet);
    const now = Date.now();

    if (!already) {
      const sub: Subscription = { wallet, addedAt: now, baselined: false, lastPolledAt: null, positions: {} };
      if (typeof resp !== "string") {
        // this is the first poll: record the baseline without alerting
        for (const p of resp.positions) sub.positions[posKey(wallet, p)] = baselineState(wallet, p, chat.rule, now);
        sub.baselined = true;
        sub.lastPolledAt = now;
      }
      chat.wallets[wallet] = sub;
      this.store.save();
      const watched = usageStats(this.store.state).watchedWallets;
      recordActivity({
        kind: "watch",
        text: `A wallet was added to a Telegram watch — ${watched} wallet${watched === 1 ? "" : "s"} watched there now`,
        n: { count: watched },
      });
    }

    const intro = already ? "Already watching this wallet." : "👀 Watching this wallet. I'll message you when something changes.";
    if (typeof resp === "string") {
      await ctx.reply(`${intro}\n${resp} The first check will run within about 2 minutes.`);
      return;
    }
    const first = resp.positions[0];
    await this.send(chatId, `${intro}\n\n${statusText(wallet, resp)}\n\n<i>${DISCLAIMER}</i>`, this.buttons(wallet, first?.actions.solflareUrl));
  }

  async cmdUnwatch(ctx: Context): Promise<void> {
    const chat = this.store.chat(ctx.chat!.id);
    const wallet = this.arg(ctx);
    const watched = Object.keys(chat.wallets);
    // allow the short form shown in /list (first4…last4)
    const target = watched.find((w) => w === wallet || shortWallet(w) === wallet);
    if (!target) {
      await ctx.reply(watched.length ? "You're not watching that wallet. /list shows the ones you watch." : "You're not watching any wallet.");
      return;
    }
    delete chat.wallets[target];
    chat.digest = chat.digest.filter((d) => d.wallet !== target);
    this.store.save();
    await ctx.reply(`Stopped watching ${shortWallet(target)}.`);
  }

  async cmdList(ctx: Context): Promise<void> {
    const chat = this.store.chat(ctx.chat!.id);
    const subs = Object.values(chat.wallets);
    if (!subs.length) {
      await ctx.reply("You're not watching any wallet yet. Send /watch <wallet address>.");
      return;
    }
    const lines = subs.map((s) => {
      const when = s.lastPolledAt ? `checked ${Math.max(0, Math.round((Date.now() - s.lastPolledAt) / 60000))} min ago` : "not checked yet";
      return `• <code>${esc(s.wallet)}</code>\n   ${s.baselined ? lastSeenSummary(s.positions) : "waiting for first check"} · ${when}`;
    });
    const rule = chat.rule ? `\n\nYour rule (${chat.rule.pct}%): "${esc(chat.rule.text)}"` : "";
    await ctx.reply(`<b>Watching ${subs.length}/${this.cfg.maxWalletsPerChat}</b>\n${lines.join("\n")}${rule}`, { parse_mode: "HTML" });
  }

  async cmdStatus(ctx: Context): Promise<void> {
    const chatId = ctx.chat!.id;
    const wallets = Object.keys(this.store.chat(chatId).wallets);
    if (!wallets.length) {
      await ctx.reply("You're not watching any wallet yet. Send /watch <wallet address>.");
      return;
    }
    await ctx.replyWithChatAction("typing").catch(() => undefined);
    for (const w of wallets) {
      const resp = await this.fetchForCommand(w);
      if (typeof resp === "string") {
        await ctx.reply(`${shortWallet(w)}: ${resp} Try again in a minute.`);
        continue;
      }
      await this.send(chatId, `${statusText(w, resp)}\n\n<i>${DISCLAIMER}</i>`, this.buttons(w, resp.positions[0]?.actions.solflareUrl));
    }
  }

  async cmdRule(ctx: Context): Promise<void> {
    const chat = this.store.chat(ctx.chat!.id);
    const arg = this.arg(ctx);
    const example = "Example: /rule 5 If I get within 5% of liquidation I close half.";
    if (!arg) {
      await ctx.reply(
        chat.rule
          ? `Your rule (written ${chat.rule.createdAt.slice(0, 10)}, quoted below ${chat.rule.pct}% to liquidation):\n"${esc(chat.rule.text)}"\n\n/rule off removes it.`
          : `No rule yet. Write your plan while you're calm; Aspis quotes it back when a position gets that close to liquidation.\n${example}`,
        { parse_mode: "HTML" },
      );
      return;
    }
    if (arg.toLowerCase() === "off") {
      chat.rule = null;
      for (const s of Object.values(chat.wallets)) for (const p of Object.values(s.positions)) p.ruleFired = false;
      this.store.save();
      await ctx.reply("Rule removed.");
      return;
    }
    const m = arg.match(/^(\d+(?:[.,]\d+)?)\s*%?\s+([\s\S]+)$/);
    const pct = m ? Number(m[1].replace(",", ".")) : NaN;
    const text = m ? m[2].trim() : "";
    if (!m || !(pct >= 0.5 && pct <= 50) || !text) {
      await ctx.reply(`Send a percent (0.5–50) and your plan.\n${example}`);
      return;
    }
    if (text.length > 300) {
      await ctx.reply("Keep the rule under 300 characters so it reads fast when it matters.");
      return;
    }
    chat.rule = { pct, text, createdAt: new Date().toISOString() };
    // positions already inside the rule don't fire on the next poll; they re-arm after recovering
    const inside: string[] = [];
    for (const s of Object.values(chat.wallets))
      for (const p of Object.values(s.positions)) {
        p.ruleFired = isBelow(p.distance, pct);
        if (p.ruleFired) inside.push(`${p.symbol} ${p.side} (${p.distance?.toFixed(1)}%)`);
      }
    this.store.save();
    await ctx.reply(
      `Saved. When a watched position gets within ${pct}% of liquidation, the alert will quote:\n"${esc(text)}"` +
        (inside.length ? `\n\nAlready inside ${pct}%: ${esc(inside.join(", "))}.` : ""),
      { parse_mode: "HTML" },
    );
  }

  async cmdStats(ctx: Context): Promise<void> {
    const chatId = ctx.chat!.id;
    if (!this.isAdmin(chatId)) {
      await ctx.reply(this.cfg.adminChatId === null ? "Admin commands are disabled (no ADMIN_CHAT_ID set)." : "This command is for the bot admin only.");
      return;
    }
    const s = usageStats(this.store.state);
    const cmds = Object.entries(s.commands24h)
      .sort((a, b) => b[1] - a[1])
      .map(([c, n]) => `/${c} ${n}`)
      .join(", ");
    await ctx.reply(
      [
        "<b>Aspis usage</b>",
        `Chats that started the bot: ${s.chatsStarted}`,
        `Chats watching ≥1 wallet: ${s.chatsWatching}`,
        `Watched wallets: ${s.watchedWallets}`,
        `Alerts sent: ${s.alertsSentTotal} all time, ${s.alertsSent24h} in the last 24 h`,
        `Commands in the last 24 h: ${s.commands24hTotal}${cmds ? ` (${esc(cmds)})` : ""}`,
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  }

  async cmdSimulate(ctx: Context): Promise<void> {
    const chatId = ctx.chat!.id;
    if (!this.isAdmin(chatId)) {
      await ctx.reply(this.cfg.adminChatId === null ? "Admin commands are disabled (no ADMIN_CHAT_ID set)." : "This command is for the bot admin only.");
      return;
    }
    const wallet = this.arg(ctx);
    if (!BASE58.test(wallet)) {
      await ctx.reply("Usage: /simulate <wallet address>");
      return;
    }
    const resp = await this.fetchForCommand(wallet);
    if (typeof resp === "string") {
      await ctx.reply(resp);
      return;
    }
    const ev = simulatedEvent(wallet, resp, this.store.chat(chatId).rule);
    if (!ev) {
      await ctx.reply("That wallet has no open positions to build a sample alert from.");
      return;
    }
    // Simulated: never ledgered, never counted against the budget.
    await this.send(chatId, alertText(ev, { simulated: true }), this.buttons(wallet, ev.position?.actions.solflareUrl));
  }
}

/** A red sample alert built from the riskiest real position of a wallet. */
export function simulatedEvent(wallet: string, resp: AspisPositionsResponse, rule: import("./store.js").Rule | null): AlertEvent | null {
  const rank = { red: 0, amber: 1, green: 2 } as const;
  const p = [...resp.positions].sort(
    (a, b) => rank[a.light] - rank[b.light] || (a.distanceToLiqPct ?? Infinity) - (b.distanceToLiqPct ?? Infinity),
  )[0];
  if (!p) return null;
  const now = Date.now();
  const prev = baselineState(wallet, p, null, now);
  const d = p.distanceToLiqPct;
  const level = d !== null ? [...LEVELS].reverse().find((l) => d < l) : undefined;
  return {
    wallet,
    key: prev.key,
    triggers: level !== undefined ? ["distance", "light_worse"] : ["light_worse"],
    critical: isBelow(d, 2),
    position: p,
    prev,
    level,
    fromLight: p.light === "red" ? "amber" : p.light,
    toLight: "red",
    rule: rule ?? undefined,
  };
}
