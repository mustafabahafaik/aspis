/**
 * Offline self-test for the bot: trigger rules, budget + digest, every command
 * (against the real Aspis API at ASPIS_API_BASE), persistence and the
 * button-URL fallback. Telegram is never contacted: outgoing Bot API calls
 * are captured by a transformer. State and ledger go to a temp folder.
 *
 * Run:  npm run bot:selftest            (add --samples to print sample alerts)
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AspisPosition } from "./api.js";
import { setActivityFile } from "../activity.js";
import { AspisBot, simulatedEvent } from "./app.js";
import { loadConfig, type BotConfig } from "./config.js";
import { alertText, digestLine } from "./format.js";
import {
  admit,
  baselineState,
  evaluatePosition,
  evaluateSnapshot,
  liquidatedEvent,
  matchLiquidation,
  posKey,
  type AlertEvent,
} from "./rules.js";
import { Store, usageStats, type Rule, type Subscription } from "./store.js";

const W = "73aU1AAWtCQ1gR8uSCqqfjFPDkkFS7FbiC9SvACmewZo";
const W2 = "J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH";
const W3 = "3ctHNWw9NtU2Vwnx2fAhLpcgHHqjEV4nY9BQvxSrtuFr";
const W4 = "So11111111111111111111111111111111111111112";
const SAMPLES = process.argv.includes("--samples");

// Keep the Watch room feed in memory: the self-test must never write to the real DATA_DIR.
setActivityFile(null);

let passed = 0;
function test(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      console.log(`  ✓ ${name}`);
    });
}

function mkPos(o: Partial<AspisPosition> & { d?: number | null; f?: number | null } = {}): AspisPosition {
  const d = o.d === undefined ? 4 : o.d;
  return {
    id: "SOL-1",
    symbol: "SOL",
    subaccount: 1,
    isolated: true,
    side: "long",
    sizeBase: 81.25,
    notionalUsd: 4650,
    entryPrice: 56.62,
    markPrice: 57.2,
    liqPrice: d === null ? null : 55.4,
    distanceToLiqPct: d,
    uPnlUsd: 10,
    riskState: "healthy",
    riskTier: "safe",
    light: "amber",
    shield: { usdToLiq: 2_570_000, bookExhausted: true, bookCoversPct: 2.5, shieldIsLowerBound: true, biggestBurstUsd: 766_000, ratio: 3.4 },
    exit: { slippagePct: 0.03, slippageUsd: 1.2 },
    funding: { hourlyRatePct: 0.0012, usdPerDay: o.f === undefined ? -1.36 : o.f },
    explanation: "",
    actions: { solflareUrl: "https://solflare.com/ul/v1/browse/https%3A%2F%2Fphoenix.trade" },
    ...o,
  };
}

/** Feed a sequence of distances; return the triggers each step produced. */
function run(distances: (number | null)[], rule: Rule | null = null, extra: Partial<AspisPosition> = {}) {
  let st = baselineState(W, mkPos({ d: distances[0], ...extra }), rule, 0);
  const out: (AlertEvent | null)[] = [];
  for (const d of distances.slice(1)) {
    const r = evaluatePosition(W, st, mkPos({ d, ...extra }), rule, 1);
    st = r.next;
    out.push(r.event);
  }
  return out;
}

async function main() {
  console.log("rules");
  await test("baseline records without alerting and pre-fires crossed levels", () => {
    const sub: Subscription = { wallet: W, addedAt: 0, baselined: false, lastPolledAt: null, positions: {} };
    const r = evaluateSnapshot(sub, { wallet: W, asOf: "", warnings: [], positions: [mkPos({ d: 4 })] }, null, 0);
    assert.equal(r.events.length, 0);
    assert.deepEqual(Object.values(r.positions)[0].fired, [10, 5]);
  });

  await test("distance levels fire once, lowest level reported, critical below 2%", () => {
    const ev = run([4, 2.5, 2.6, 1.5, 0.8]);
    assert.equal(ev[0]?.level, 3);
    assert.equal(ev[0]?.critical, false);
    assert.equal(ev[1], null);
    assert.equal(ev[2]?.level, 2);
    assert.equal(ev[2]?.critical, true);
    assert.equal(ev[3]?.level, 1);
  });

  await test("several levels in one jump give one alert at the lowest level", () => {
    const ev = run([12, 2.5]);
    assert.equal(ev[0]?.level, 3);
    assert.deepEqual(ev[0]?.triggers, ["distance"]);
  });

  await test("hysteresis: re-arms only after recovering >= 1pp above the level", () => {
    const ev = run([2.5, 1.9, 2.8, 1.9, 3.1, 1.9]);
    assert.equal(ev[0]?.level, 2); // 2.5 -> 1.9 crosses 2
    assert.equal(ev[1], null); // 2.8 < 3: not re-armed
    assert.equal(ev[2], null); // so 1.9 again is silent
    assert.equal(ev[3], null); // 3.1 >= 3: re-armed
    assert.equal(ev[4]?.level, 2); // fires again
  });

  await test("light worsening alerts, recovery does not", () => {
    let st = baselineState(W, mkPos({ light: "green", d: 30 }), null, 0);
    let r = evaluatePosition(W, st, mkPos({ light: "amber", d: 30 }), null, 1);
    assert.deepEqual(r.event?.triggers, ["light_worse"]);
    assert.equal(r.event?.fromLight, "green");
    st = r.next;
    r = evaluatePosition(W, st, mkPos({ light: "green", d: 30 }), null, 2);
    assert.equal(r.event, null);
    r = evaluatePosition(W, r.next, mkPos({ light: "red", d: 30 }), null, 3);
    assert.equal(r.event?.toLight, "red");
  });

  await test("funding flip only when going from >= 0 to < 0", () => {
    let st = baselineState(W, mkPos({ d: 30, f: 0.5 }), null, 0);
    let r = evaluatePosition(W, st, mkPos({ d: 30, f: -0.3 }), null, 1);
    assert.deepEqual(r.event?.triggers, ["funding_flip"]);
    st = r.next;
    r = evaluatePosition(W, st, mkPos({ d: 30, f: -0.5 }), null, 2);
    assert.equal(r.event, null);
    r = evaluatePosition(W, baselineState(W, mkPos({ d: 30, f: 0 }), null, 0), mkPos({ d: 30, f: -0.01 }), null, 1);
    assert.deepEqual(r.event?.triggers, ["funding_flip"]);
  });

  await test("Calm Me rule fires below its percent, quotes it, same hysteresis", () => {
    const rule: Rule = { pct: 7, text: "Close half.", createdAt: "2026-12-06T00:00:00Z" };
    const ev = run([9, 6.5, 6.9, 8.1, 6.8], rule);
    assert.deepEqual(ev[0]?.triggers, ["rule"]);
    assert.equal(ev[0]?.rule?.text, "Close half.");
    assert.equal(ev[1], null); // 6.9: still below, already fired
    assert.equal(ev[2], null); // 8.1 >= 8: re-armed
    assert.deepEqual(ev[3]?.triggers, ["rule"]);
  });

  await test("rule is quoted on distance alerts while inside it", () => {
    const rule: Rule = { pct: 5, text: "Close half.", createdAt: "2026-12-06T00:00:00Z" };
    const ev = run([6, 4.5, 2.9], rule);
    assert.deepEqual(ev[0]?.triggers, ["distance", "rule"]);
    assert.equal(ev[1]?.rule?.pct, 5); // 3% alert still quotes the rule
  });

  await test("vanished position: liquidated vs closed via liquidation history", () => {
    const sub: Subscription = {
      wallet: W,
      addedAt: 0,
      baselined: true,
      lastPolledAt: 0,
      positions: { [posKey(W, mkPos())]: { ...baselineState(W, mkPos(), null, Date.parse("2026-12-06T10:00:00Z")) } },
    };
    const r = evaluateSnapshot(sub, { wallet: W, asOf: "", warnings: [], positions: [] }, null, Date.now());
    assert.equal(r.gone.length, 1);
    const entry = { symbol: "SOL", subaccountIndex: 1, timestamp: Date.parse("2026-12-06T10:01:00Z") / 1000, size: "81.25", price: "55.38" };
    assert.ok(matchLiquidation(r.gone[0], [entry]));
    assert.equal(matchLiquidation(r.gone[0], [{ ...entry, subaccountIndex: 0 }]), null); // other subaccount
    assert.equal(matchLiquidation(r.gone[0], [{ ...entry, timestamp: entry.timestamp - 86400 }]), null); // old
  });

  await test("new position after baseline is recorded silently", () => {
    const sub: Subscription = { wallet: W, addedAt: 0, baselined: true, lastPolledAt: 0, positions: {} };
    const r = evaluateSnapshot(sub, { wallet: W, asOf: "", warnings: [], positions: [mkPos({ d: 1.5 })] }, null, 0);
    assert.equal(r.events.length, 0);
  });

  await test("budget: 5 non-critical a day, critical bypasses, new UTC day resets", () => {
    const b = { day: "2026-12-06", sent: 0 };
    const got = Array.from({ length: 6 }, () => admit(b, false, 5, "2026-12-06"));
    assert.deepEqual(got, ["send", "send", "send", "send", "send", "digest"]);
    assert.equal(admit(b, true, 5, "2026-12-06"), "send");
    assert.equal(b.sent, 5);
    assert.equal(admit(b, false, 5, "2026-12-07"), "send");
  });

  // ---------------- bot with captured Telegram transport ----------------
  const dir = mkdtempSync(join(tmpdir(), "aspis-bot-"));
  const ADMIN = "1001";
  const USER = 2002;
  const base = loadConfig();
  const cfg: BotConfig = {
    ...base,
    token: "123456:TEST",
    adminChatId: null,
    statePath: join(dir, "state.json"),
    ledgerPath: join(dir, "alerts.ndjson"),
  };
  const sent: { chatId: string; text: string; buttons: string[] }[] = [];
  let rejectLocalhostButtons = true;

  function makeBot(c: BotConfig, store: Store) {
    const app = new AspisBot(c, store, {
      botInfo: {
        id: 1,
        is_bot: true,
        first_name: "Aspis",
        username: "aspis_test_bot",
        can_join_groups: false,
        can_read_all_group_messages: false,
        supports_inline_queries: false,
        can_connect_to_business: false,
        has_main_web_app: false,
      } as never,
    });
    app.bot.api.config.use(async (_prev, method, payload) => {
      const p = payload as { chat_id?: number | string; text?: string; reply_markup?: { inline_keyboard?: { url?: string; text: string }[][] } };
      const buttons = (p.reply_markup?.inline_keyboard ?? []).flat();
      if (method === "sendMessage" && rejectLocalhostButtons && buttons.some((b) => b.url?.includes("localhost")))
        return { ok: false, error_code: 400, description: "Bad Request: BUTTON_URL_INVALID" } as never;
      if (method === "sendMessage") sent.push({ chatId: String(p.chat_id), text: p.text ?? "", buttons: buttons.map((b) => `${b.text} -> ${b.url}`) });
      return { ok: true, result: method === "sendMessage" ? { message_id: sent.length, date: 0, chat: { id: p.chat_id, type: "private" } } : true } as never;
    });
    return app;
  }

  let updateId = 1;
  const say = (app: AspisBot, chatId: number | string, text: string) => {
    const cmd = text.split(" ")[0];
    return app.bot.handleUpdate({
      update_id: updateId++,
      message: {
        message_id: updateId,
        date: Math.floor(Date.now() / 1000),
        chat: { id: Number(chatId), type: "private", first_name: "T" },
        from: { id: Number(chatId), is_bot: false, first_name: "T" },
        text,
        entities: [{ type: "bot_command", offset: 0, length: cmd.length }],
      },
    } as never);
  };
  const last = () => sent[sent.length - 1];

  console.log("delivery (fake Telegram)");
  await test("5 alerts a day, rest into one hourly digest; ledger gets every real alert", async () => {
    const store = new Store(cfg.statePath);
    const app = makeBot(cfg, store);
    const chat = store.chat(USER);
    const now = Date.parse("2026-12-06T12:00:00Z");
    const evs = run([12, 9, 12, 9, 12, 9, 12, 9, 12, 9, 12, 9, 12, 9]).filter((e): e is AlertEvent => e !== null);
    assert.equal(evs.length, 7);
    const results = [];
    for (const ev of evs) results.push(await app.dispatch(chat, ev, now));
    assert.deepEqual(results, ["sent", "sent", "sent", "sent", "sent", "digest", "digest"]);
    const crit = run([3, 1.5])[0]!;
    assert.equal(await app.dispatch(chat, crit, now), "sent");
    let ledger = readFileSync(cfg.ledgerPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(ledger.length, 6);
    assert.equal(ledger[0].chatHash.length, 64);
    assert.ok(!JSON.stringify(ledger).includes(String(USER)));
    await app.sendDigests(now + 30 * 60 * 1000); // too early
    assert.equal(chat.digest.length, 2);
    await app.sendDigests(now + 61 * 60 * 1000);
    assert.equal(chat.digest.length, 0);
    assert.match(last().text, /Aspis digest<\/b> — 2 alerts held back/);
    ledger = readFileSync(cfg.ledgerPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(ledger.filter((l) => l.delivery === "digest").length, 2);
    for (const k of ["id", "ts", "chatHash", "wallet", "symbol", "side", "subaccount", "trigger", "light", "markPrice", "liqPrice", "distanceToLiqPct", "shield", "funding"])
      assert.ok(k in ledger[0], `ledger field ${k}`);
    rmSync(cfg.ledgerPath);
  });

  await test("localhost button is refused by Telegram -> resent with https button + plain link", async () => {
    const store = new Store(cfg.statePath);
    const app = makeBot(cfg, store);
    const ok = await app.send(USER, "hello", app.buttons(W, "https://solflare.com/x"));
    assert.equal(ok, true);
    assert.deepEqual(last().buttons, ["Open in Solflare -> https://solflare.com/x"]);
    assert.match(last().text, /Open in Aspis: http:\/\/localhost:3000\/w\//);
  });

  console.log(`commands (live API at ${cfg.apiBase})`);
  rejectLocalhostButtons = false;
  const store = new Store(cfg.statePath);
  const app = makeBot(cfg, store);

  await test("/start and /help", async () => {
    await say(app, USER, "/start");
    assert.match(last().text, /never asks for a private key/);
    assert.match(last().text, /Information, not financial advice/);
    await say(app, USER, "/help");
    assert.match(last().text, /\/rule/);
  });

  await test("/whoami replies with the chat id", async () => {
    await say(app, USER, "/whoami");
    assert.match(last().text, new RegExp(`<code>${USER}</code>`));
    assert.match(last().text, /ADMIN_CHAT_ID/);
  });

  await test("/watch validates input", async () => {
    await say(app, USER, "/watch");
    assert.match(last().text, /\/watch <wallet address>/);
    await say(app, USER, "/watch not-a-wallet");
    assert.match(last().text, /doesn't look like a Solana wallet/);
  });

  await test(`/watch ${W.slice(0, 4)}… returns a status and records a silent baseline`, async () => {
    await say(app, USER, `/watch ${W}`);
    const m = last();
    assert.match(m.text, /Watching this wallet/);
    // live wallet: side, size and funding direction change as the trader trades
    assert.match(m.text, /SOL<\/b> (long|short) · \$[\d.]+[KM]? · [\d.]+% to liquidation/);
    assert.match(m.text, /shield \$[\d.]+[KM]? vs burst \$[\d.]+[KM]? \([\d.]+×\) · (pays|earns) \$[\d.]+\/day/);
    assert.deepEqual(m.buttons.map((b) => b.split(" -> ")[0]), ["Open in Aspis", "Open in Solflare"]);
    if (SAMPLES) console.log("\n" + m.text + "\n");
    const sub = store.chat(USER).wallets[W];
    assert.equal(sub.baselined, true);
    assert.equal(Object.keys(sub.positions).length, 1);
  });

  await test("max 3 wallets per chat; empty wallet is still watched", async () => {
    await say(app, USER, `/watch ${W2}`);
    assert.match(last().text, /NVDA/);
    await say(app, USER, `/watch ${W4}`);
    assert.match(last().text, /No open Phoenix positions right now. Watching anyway./);
    await say(app, USER, `/watch ${W3}`);
    assert.match(last().text, /up to 3 wallets/);
    assert.equal(Object.keys(store.chat(USER).wallets).length, 3);
  });

  await test("/list and /unwatch (full or short form)", async () => {
    await say(app, USER, "/list");
    assert.match(last().text, /Watching 3\/3/);
    await say(app, USER, `/unwatch So11…1112`);
    assert.match(last().text, /Stopped watching/);
    assert.equal(Object.keys(store.chat(USER).wallets).length, 2);
    await say(app, USER, `/unwatch ${W4}`);
    assert.match(last().text, /not watching that wallet/);
  });

  await test("/rule set, show, invalid, off", async () => {
    await say(app, USER, "/rule");
    assert.match(last().text, /No rule yet/);
    await say(app, USER, "/rule 5 If I get within 5% of liquidation I close half.");
    assert.match(last().text, /Saved/);
    assert.equal(store.chat(USER).rule?.pct, 5);
    await say(app, USER, "/rule");
    assert.match(last().text, /If I get within 5% of liquidation I close half/);
    await say(app, USER, "/rule abc");
    assert.match(last().text, /percent/);
  });

  await test("/status sends fresh numbers per wallet", async () => {
    const before = sent.length;
    await say(app, USER, "/status");
    assert.equal(sent.length - before, 2);
  });

  await test("/simulate is admin-only and never ledgered", async () => {
    await say(app, USER, `/simulate ${W}`);
    assert.match(last().text, /Admin commands are disabled/);
    const adminApp = makeBot({ ...cfg, adminChatId: ADMIN }, store);
    store.chat(ADMIN).rule = { pct: 5, text: "If I get within 5% of liquidation I close half.", createdAt: "2026-12-06T09:00:00Z" };
    await say(adminApp, USER, `/simulate ${W}`);
    assert.match(last().text, /admin only/);
    await say(adminApp, ADMIN, `/simulate ${W}`);
    assert.match(last().text, /^<b>\[SIMULATED\]<\/b> 🔴/);
    assert.match(last().text, /Your rule \(written 2026-12-06\)/);
    if (SAMPLES) console.log("\n" + last().text + "\n");
    assert.equal(existsSync(cfg.ledgerPath), false);
  });

  await test("/stats is admin-only; usage counts are aggregates without ids", async () => {
    await say(app, USER, "/stats");
    assert.match(last().text, /Admin commands are disabled/);
    const adminApp = makeBot({ ...cfg, adminChatId: ADMIN }, store);
    await say(adminApp, ADMIN, "/stats");
    const t = last().text;
    assert.match(t, /Chats that started the bot: 2/);
    assert.match(t, /Chats watching ≥1 wallet: 1/);
    assert.match(t, /Watched wallets: 2/);
    assert.match(t, /Alerts sent: 0 all time, 0 in the last 24 h/);
    assert.match(t, /\/watch \d+/);
    const u = usageStats(store.state);
    const pub = JSON.stringify(u);
    assert.ok(!pub.includes(String(USER)) && !pub.includes(String(ADMIN)) && !pub.includes(W), "no ids or wallets in aggregates");
    store.recordAlerts(3);
    assert.equal(usageStats(store.state).alertsSentTotal, 3);
    assert.equal(usageStats(store.state).alertsSent24h, 3);
    assert.equal(usageStats(store.state, Date.now() + 25 * 3600_000).alertsSent24h, 0);
    store.state.usage!.alertsTotal = 0;
    store.state.usage!.alertTimes = [];
  });

  await test("restart keeps watched wallets and rules", async () => {
    store.save();
    const reloaded = new Store(cfg.statePath).load();
    const c = reloaded.state.chats[String(USER)];
    assert.deepEqual(Object.keys(c.wallets).sort(), [W, W2].sort());
    assert.equal(c.rule?.text, "If I get within 5% of liquidation I close half.");
    await say(app, USER, "/rule off");
    assert.equal(store.chat(USER).rule, null);
  });

  if (SAMPLES) {
    console.log("\n---------- sample alerts (synthetic position, real formatting) ----------");
    const rule: Rule = { pct: 5, text: "If I get within 5% of liquidation I close half.", createdAt: "2026-12-06T09:00:00Z" };
    const show = (title: string, ev: AlertEvent | null) => console.log(`\n### ${title}\n${ev ? alertText(ev) : "(no alert)"}`);
    show("distance crosses 5% (with Calm Me rule)", run([6, 4.6], rule)[0]);
    show("distance crosses 2% (critical)", run([2.4, 1.8])[0]);
    let st = baselineState(W, mkPos({ light: "green", d: 12 }), null, 0);
    show("light worsens green -> amber", evaluatePosition(W, st, mkPos({ light: "amber", d: 11 }), null, 1).event);
    st = baselineState(W, mkPos({ d: 30, f: 0.4 }), null, 0);
    show("funding flips against the position", evaluatePosition(W, st, mkPos({ d: 30, f: -1.36 }), null, 1).event);
    const gone = baselineState(W, mkPos(), null, Date.now());
    show("liquidated", liquidatedEvent(W, gone, { symbol: "SOL", subaccountIndex: 1, timestamp: Date.now() / 1000, size: "81.25", price: "55.38" }));
    const evs = run([6, 4.6, 6.1, 4.0]);
    console.log("\n### digest line\n" + digestLine(evs[0]!, Date.parse("2026-12-06T12:03:00Z")));
    const sim = simulatedEvent(W, { wallet: W, asOf: "", warnings: [], positions: [mkPos({ light: "green", d: 3.4 })] }, null);
    console.log(`
### simulated
${sim ? alertText(sim, { simulated: true }) : "(none)"}`);
  }

  rmSync(dir, { recursive: true, force: true });
  console.log(`\n${passed} checks passed`);
}

main().catch((err) => {
  console.error("\nFAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
