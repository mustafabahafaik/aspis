# Aspis — know your shield.

**Liquidation risk for Phoenix perps, in dollars.**

- Live app: https://aspis-two.vercel.app
- Live position example: https://aspis-two.vercel.app/w/J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH/ANT-0
- Watch room: https://aspis-two.vercel.app/live
- Telegram bot: https://t.me/aspis_guard_bot
- Demo video: (link)

Paste any Solana wallet. Nothing to connect, nothing to sign.

## Screenshots

| | |
|---|---|
| ![Landing page](docs/screenshots/landing.jpg) | ![Position view: live chart, shield wall and a simulated alert](docs/screenshots/position-view.png) |
| **Landing** | **Position view**: 1-minute candles, the shield wall (resting asks between price and liquidation) and an on-screen alert. The wave here is simulated (`?demo=1`) and labeled "Simulated". Liquidation is 47 % away, so its line is off-screen and pinned as a label in the top-left corner. |
| ![Reduce 25% preview with a successful mainnet simulation](docs/screenshots/reduce-sheet.png) | ![Watch room with the live agents panel](docs/screenshots/watch-room.png) |
| **Reduce 25 % preview**: expected fill from the live book, Phoenix taker fee, $0 Aspis fee, new liquidation price from Phoenix's SDK, and the real transaction simulated on Solana mainnet. | **Watch room**: the worker's four agents with their live state, and the event log. |

All four were taken from the live deployment at 1440 px on 7 Dec 2026.

## The problem

Exchanges show a liquidation price, not how close liquidation really is. On an order book like Phoenix's, the liquidity standing between the price and your liquidation price decides how fast you get there. Retail traders opening perps from Solflare get no warning before it happens.

## What Aspis does

- **Shield.** For each position, Aspis walks Phoenix's live order book from the top of the book to the liquidation price. It adds up the resting bids (for a long) or asks (for a short): that is the dollars of selling or buying it would take to get you liquidated. It compares that with the biggest one-minute candle against you in the last 24 hours, e.g. "Shield $846K · 7.2× today's biggest one-minute buy".
- **Live Position view.**
  - A TradingView Lightweight Charts chart of 1-minute candles with your entry, mark and liquidation lines, and the shield wall drawn as the actual resting orders.
  - A live shield meter: buying or selling against you in the last 60 s, from Phoenix's WebSocket.
  - On-screen alerts with the same distance thresholds as the Telegram bot, plus a wave alert when the last 60 s reaches half of the day's biggest one-minute burst or a fifth of your shield.
- **Telegram alerts** ([@aspis_guard_bot](https://t.me/aspis_guard_bot)).
  - `/watch` up to 3 wallets per chat.
  - Alerts fire when distance to liquidation crosses 10 / 5 / 3 / 2 / 1 %, when the risk light worsens, when funding turns against you, or when Phoenix shows a liquidation.
  - At most 5 alerts a day. Anything under 2 % from liquidation, or a liquidation, always comes through; the rest goes into an hourly digest.
  - **Calm Me** rule: write your own plan while calm (`/rule 5 close half, no averaging down`) and Aspis quotes it back when a position gets that close.
- **Reduce 25 % / 50 % preview.** The preview builds the real reduce-only market order with Phoenix's SDK (`@ellipsis-labs/rise`) and runs it through `simulateTransaction` on Solana mainnet before you sign. It shows:
  - the expected fill from the live book;
  - Phoenix's taker fee times your account's fee multiplier;
  - the new liquidation price from the SDK's margin engine.

  Aspis adds no fee of any kind to reduce orders. Signing happens in your wallet, or in Solflare's in-app browser on a phone.
- **Public alert ledger** ([/ledger](https://aspis-two.vercel.app/ledger)). Every alert the bot sent, and every time a watched position first crossed 5 / 3 / 2 %, with what happened next. Each event gets:
  - the price after 15 minutes and after 1 hour;
  - the closest it came to liquidation;
  - whether the position was liquidated, closed or still open.

  The outcomes are computed automatically and never edited by hand.
- **Agent console.** Opening a wallet streams the real pipeline trace step by step: the Phoenix calls, how many book levels were walked, candles scanned and funding checked, with timings.
- **Watch room** ([/live](https://aspis-two.vercel.app/live)). The live agents panel shows the worker's four loops from their actual state: watcher, liquidation scanner, ledger and Telegram bot. Each card has its current task, progress, last run, recent operations and counters. An event log sits underneath.

## Why Solana and Phoenix

- **Positions are public on-chain**, so Aspis reads anyone's risk without a wallet connection or a signature.
- **Phoenix's public REST and WebSocket APIs** provide trader state, order books, candles, fills, funding and liquidation history.
- **Liquidation price comes from Phoenix's own margin data** (`/v1/trader/state`), not from Aspis's own formula.
- **The Phoenix SDK margin engine** gives the liquidation price after a reduce. Aspis shows it only when the SDK reproduces Phoenix's current liquidation price for that position; otherwise it shows no number.
- **Mainnet simulation before signing**: the exact transaction is simulated against Solana mainnet, and simulated again if the preview is more than 20 s old when you sign.
- **Solflare in-app browser deep link** (`solflare.com/ul/v1/browse/…`): on a phone, "Sign in your wallet" reopens the reduce preview inside Solflare, where the wallet can sign. "Open in Solflare" on each card opens Phoenix there.

## Everything is real

Where each number comes from:

| Number | Source |
|---|---|
| Liquidation price | Phoenix's margin data for the subaccount (`/v1/trader/state`). Phoenix returns −1 when no price can liquidate the position; Aspis then says so. |
| Funding $/day | `current_funding_rate` from `/v1/markets/stats/latest`, which is **percent per hour**. This was checked against live data on 5 Dec 2026, three ways: <ul><li>the 8-hour and annualized rates equal current × 8 and × 8760 in every market;</li><li>`/v1/funding/overview/SOL` settles hourly at the same rate;</li><li>a live 81.25 SOL long ($4,642) owed exactly $4,642 × 0.0012257 % = $0.0569 for one hour, negative for the long, which confirms the unit and the sign.</li></ul> |
| Shield and exit cost | A walk of Phoenix's live order book (`/v1/view/orderbook`). Done for each wallet's 6 largest positions, because Phoenix rate-limits bursts. |
| Biggest one-minute burst | The last 1,440 one-minute candles (24 h) for the market. |
| Liquidations | The worker reads recent fills on SOL, BTC, ETH, NVDA and TSLA every 30 s and keeps those whose `instructionType` is a liquidation. |
| Ledger outcomes | Phoenix 1-minute candles at +15 min and +1 h. A position counts as liquidated when Phoenix's `liquidation-history` for the wallet lists it, or when it vanished from the watcher's snapshots while a liquidation fill printed on that market. Resolved outcomes are never recomputed or edited. |
| Agents panel | The worker's own state, served at `/agents.json`: what each loop is doing, its progress, its last run and its last operations. |

What is an **estimate**:
- The shield is a snapshot of the visible book. Market makers pull and refill quotes, so the real path to liquidation can be faster or slower.
- If the book ends before your liquidation price, Aspis shows the whole visible side as a lower bound and says so.
- The burst comparison uses the past 24 hours, not the future.

What is **simulated**:
- `?demo=1` on a Position view (or "Simulate a buy/sell wave" under the chart) injects a fake wave. Every alert, marker and meter reading it causes is labeled "Simulated".
- The bot's admin-only `/simulate` sends a `[SIMULATED]` alert from a wallet's real data. It is never written to the ledger.

## Numbers so far

Pulled live from the worker on **7 Dec 2026 at 21:46 UTC**, through the app's proxies of `/stats.json`, `/ledger.json`, `/activity.json` and `/agents.json`:

- **124** liquidation transactions detected on Phoenix today (UTC day, SOL/BTC/ETH/NVDA/TSLA).
- **26** ledger events: 9 Telegram alerts actually sent and 17 radar crossings.
  - All 26 have both their 15-minute and 1-hour outcomes resolved: 16 still open after an hour, 8 closed, 1 liquidated, 1 unknown (wallet not tracked).
  - All 26 events were Danger (red) alerts. 7 of the 26 moved further toward liquidation within an hour; 1 of 25 was liquidated within an hour.
- **9** wallets watched, **27** open positions in the latest poll (every 2 minutes).
- **6** Telegram alerts sent today (UTC); 9 in total since the ledger started on 5 Dec 2026.

These are small numbers from three days of running. The ledger page says "too early to say" until a rate has at least 5 events behind it.

## How it compares

- **Existing tools** show a liquidation price, or calendar and gap risk: when markets close, and when funding or news might move the price.
- **Aspis** measures something else: the live order-book liquidity between the current price and your liquidation price, in dollars, next to how much flow the market has actually printed in one minute.
- **It alerts on that number,** and keeps a public, timestamped record of every alert and what the price did next.

## Architecture

```mermaid
flowchart LR
  subgraph Phoenix["Phoenix (perp-api.phoenix.trade)"]
    REST["REST: trader state, order book, candles,<br/>fills, funding, liquidation history"]
    WS["WebSocket: candles, trades, market"]
  end

  subgraph Vercel["Vercel · Next.js (web/)"]
    Pages["Pages: /, /start, /w/[wallet],<br/>/w/[wallet]/[positionId], /ledger, /live"]
    API["API routes: positions, positions/stream, preview,<br/>candles, fills, spotlight,<br/>ledger / activity / agents / stats (proxies)"]
  end

  subgraph Railway["Railway worker (worker/) · volume /data"]
    Watcher["Watcher: wallet positions, every 2 min"]
    Scanner["Liquidation scanner: fills, every 30 s"]
    Ledger["Ledger resolver: outcomes, every 5 min"]
    Bot["Telegram bot (long polling)"]
    HTTP["HTTP: /health /ledger.json /stats.json<br/>/activity.json /agents.json"]
  end

  Browser["Browser / Solflare in-app browser"]
  RPC["Solana mainnet RPC"]
  TG["Telegram"]

  Browser --> Pages
  Browser --> API
  Browser <-->|live candles and trades| WS
  API --> REST
  API -->|simulateTransaction| RPC
  API -->|proxies| HTTP
  Watcher --> REST
  Scanner --> REST
  Ledger --> REST
  Bot -->|/api/positions| API
  Bot -->|liquidation history| REST
  Bot <--> TG
```

## Run locally

Requires Node 20 or newer.

```bash
# web app (http://localhost:3000)
cd web
npm install
npm run dev

# worker: watcher + liquidation scanner + ledger + HTTP on :8080, without the bot
cd worker
npm install
BOT_DISABLED=1 npm start      # PowerShell: $env:BOT_DISABLED='1'; npm start
```

`NEXT_PUBLIC_USE_MOCK=1` serves `web/mocks/positions.json` instead of live data. Deployment is described in [DEPLOY.md](DEPLOY.md), and the bot commands and ledger internals in [docs/OPERATIONS.md](docs/OPERATIONS.md).

### Environment variables

Web (`web/.env.local`, or Vercel):

| Name | Purpose |
|---|---|
| `NEXT_PUBLIC_USE_MOCK` | `1` = serve mock positions instead of live Phoenix data (`0` in production) |
| `LEDGER_SOURCE` | Where `/api/ledger` reads the ledger: the worker's `/ledger.json` or a local path |
| `STATS_SOURCE` | The worker's `/stats.json` (landing usage line) |
| `ACTIVITY_SOURCE` | The worker's `/activity.json` (Watch room) |
| `AGENTS_SOURCE` | Optional: the worker's `/agents.json`, if it isn't on `ACTIVITY_SOURCE`'s origin |
| `SOLANA_RPC_URL` | RPC for the reduce simulation (default: public mainnet) |
| `PHOENIX_API_URL` | Phoenix REST base (default `https://perp-api.phoenix.trade`) |
| `NEXT_PUBLIC_PHOENIX_WS` | Phoenix WebSocket for live candles and trades (default `wss://perp-api.phoenix.trade/v1/ws`) |
| `NEXT_PUBLIC_SITE_URL` | Canonical site URL for metadata and Open Graph images |
| `NEXT_PUBLIC_API_BASE` | Only if the API is served from another origin than the pages |

Worker (`worker/.env`, or Railway):

| Name | Purpose |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Bot token from @BotFather |
| `ADMIN_CHAT_ID` | Chat allowed to run `/simulate` |
| `ASPIS_API_BASE` | The web app the bot reads numbers from (`/api/positions`) |
| `PUBLIC_WEB_URL` | Base URL for "Open in Aspis" links in alerts |
| `DATA_DIR` | Data root: watchlist, raw recordings, ledger, bot state (Railway: `/data`) |
| `PORT` | HTTP port (default 8080) |
| `BOT_DISABLED`, `WATCHER_DISABLED`, `LEDGER_DISABLED` | `1` switches that part off |
| `SYMBOLS`, `POS_EVERY_MS`, `FILLS_EVERY_MS`, `LEDGER_EVERY_MS` | Scanner markets and loop intervals |
| `PHOENIX_REST`, `PHOENIX_WS` | Phoenix endpoint overrides |
| `LEDGER_ANCHOR`, `LEDGER_KEYPAIR`, `SOLANA_DEVNET_RPC` | Optional devnet memo anchoring of ledger batches (not enabled on the live deployment) |
| `BOT_STATE_PATH`, `BOT_LEDGER_PATH` | Overrides for the bot's state and alert log files |
| `BOOK_EVERY_MS`, `STATS_EVERY_MS` | Local recorder throttles |

### Repo layout

```
web/                 Next.js app (Vercel)
  app/               pages and API routes (api/positions, api/positions/stream, api/preview, ...)
  components/        position card, Position view, ledger, Watch room, agent console
  lib/               engine (book walk, funding), Phoenix client, reduce preview, alerts
  mocks/             mock positions for NEXT_PUBLIC_USE_MOCK=1
worker/              Railway worker (one Node process)
  src/main.ts        supervisor + HTTP server
  src/watcher.ts     positions watcher and liquidation scanner
  src/agents.ts      agent state for /agents.json
  src/ledger/        outcome resolver, public ledger, optional devnet anchoring
  src/bot/           Telegram bot: rules, budget, commands, store
  src/recorder.ts    local Phoenix WebSocket recorder
  seed/              initial watchlist and ledger for an empty volume
docs/                screenshots, submission copy, operations notes
DEPLOY.md            Vercel + Railway step by step
```

## About

Built 5–8 Dec 2026 for the Solana Foundation *Perps & Prediction Markets* hackathon.

**What's next**
- Native Solflare notifications, so alerts reach traders in their wallet without Telegram.
- Cross-margin what-if scenarios: what happens to every position in a subaccount if one market moves.
- An idea: community alerts gated by World ID, so one verified person counts once when flagging thin books.

[MIT License](LICENSE). Information, not financial advice. Aspis is read-only and never holds your funds or keys.
