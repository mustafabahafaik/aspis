# Aspis

**How deep is the shield between you and liquidation?**

Aspis is a position guardian for Phoenix perps traders on Solana (including Solflare Perps users).
Paste a wallet and Aspis shows, for each open position:

- **Shield**: how many dollars of market selling it would take to push the price to your liquidation price, walked across Phoenix's live order book, next to today's largest 1-minute sell wave.
- **Exit cost**: what it would cost to close the position right now (slippage on the live book) versus its 24h median.
- **Funding in dollars**: what the position pays or earns per day at the current hourly funding rate.

Alerts arrive on Telegram with a dollar impact and one action, capped at 5 per day.

> Status: hackathon build for the Solana Foundation *Perps and Prediction Markets* hackathon (Dec 2026). Work in progress.

## Repo layout

```
web/      Next.js app: mobile position card, public alert ledger
worker/   Phoenix recorder, book-walk engine, Telegram alerts
shared/   shared types and calculations
```

## Run the recorder

```bash
cd worker
npm install
npm run record
```

Raw Phoenix WebSocket messages are written to `data/raw/<UTC-date>/<channel>.ndjson` (git-ignored).

## Worker in one process (production)

```bash
cd worker
npm start                     # watcher + ledger resolver + Telegram bot + HTTP (/health, /ledger.json)
BOT_DISABLED=1 npm start      # same without the bot (also WATCHER_DISABLED=1, LEDGER_DISABLED=1)
```

Every component reads its data from `DATA_DIR` (default: the repo's `data/`): `watchlist.txt`, `raw/`, `ledger/`, `bot/`. On an empty data directory, `npm start` seeds `watchlist.txt` and `ledger/ledger.json` from `worker/seed/`. If one component crashes, it is logged and restarted with back-off while the others keep running. The separate scripts (`npm run watch`, `npm run ledger`, `npm run bot`, `npm run record`) still work on their own.

Deployment (Vercel + Railway): see [DEPLOY.md](DEPLOY.md).

## Telegram bot

Position alerts on Telegram. The bot takes every number from the web app's `/api/positions`, so the web app must be running.

```bash
cd worker
cp .env.example .env   # then set TELEGRAM_BOT_TOKEN (and ADMIN_CHAT_ID, optional)
npm install
npm run bot            # long polling; Ctrl+C to stop
npm run bot:selftest   # offline checks: trigger rules, budget/digest, commands, persistence
```

To enable admin commands, send `/whoami` to the bot, put the id in `worker/.env` as `ADMIN_CHAT_ID`, and restart.

| Command | What it does |
|---|---|
| `/start`, `/help` | Intro, how to use, disclaimer |
| `/watch <wallet>` | Watch a wallet (max 3 per chat) and get its status now |
| `/unwatch <wallet>` | Stop watching (full or `abcd…wxyz` form) |
| `/list` | Watched wallets with their last-seen state |
| `/status` | Fresh status for every watched wallet |
| `/rule <percent> <text>` | "Calm Me" rule: your own plan, quoted back when a position gets within that % of liquidation. `/rule` shows it, `/rule off` removes it |
| `/whoami` | This chat's id |
| `/simulate <wallet>` | Admin only: a `[SIMULATED]` red alert from the wallet's real data (never ledgered) |

Alerts fire when the risk light worsens, when distance to liquidation crosses 10/5/3/2/1 % (each level re-arms after recovering 1 point), when funding turns against the position, or when Phoenix's liquidation history shows the position was liquidated. At most 5 alerts per chat per UTC day; anything under 2% from liquidation (or a liquidation) always comes through, the rest is sent as one digest per hour.

The bot polls every watched wallet at most every 2 minutes, with at least 3 s between API calls, and backs off 30 s on 503/429. State lives in `data/bot/state.json`; every real alert is appended to `data/ledger/alerts.ndjson` with a sha256 of the chat id, never the id itself. Both are git-ignored.

## Ledger

A public track record at `/ledger`: every alert, and what the market did next. Nothing is edited by hand.

```bash
cd worker
npm run ledger           # resolver loop, every 5 minutes (Ctrl+C to stop; safe to restart)
npm run ledger -- --once # single pass
npm run ledger:selftest  # offline checks: radar hysteresis, outcome math, liquidated/closed/open
```

**Events** come from two sources:

- **Telegram**: alerts the bot actually sent (`data/ledger/alerts.ndjson`).
- **Radar**: for every wallet the watcher follows (`data/raw/<day>/positions.ndjson`), the first time a position's distance to liquidation drops below 5 %, 3 % and 2 %. A level re-arms after the distance recovers 1 point, and positions are baselined when first seen (same hysteresis as the bot). The light is approximated from Phoenix's risk tier and the distance.

**Outcomes**, once each event is 15 minutes / 1 hour old:

- price at +15 min and +1 h: Phoenix mark price, the close of the 1-minute candle ending at or just before the horizon (`GET /v1/candles/{symbol}?timeframe=1m&startTime=&endTime=`). If candles are missing, the recorder's own `market.ndjson` mark prices are used, and the event says so;
- adverse move %, signed (long: price down = positive);
- worst mark price in the window (1-minute mark lows for longs, highs for shorts) and the closest it came to the liquidation price recorded with the alert;
- **liquidated within 1 h**: Phoenix's `/v1/users/{wallet}/liquidation-history` lists this market, subaccount and side, or the position vanished from the watcher's snapshots while a liquidation fill printed on that market. **Closed**: it vanished without a liquidation. **Still open**: still there about 1 h later. For wallets the watcher doesn't follow, open/closed comes from a live check right after the 1 h mark, or is marked unknown.

Resolved outcomes are never recomputed. Phoenix requests are sequential, at least 2 s apart, with exponential back-off on 429. Output: `data/ledger/ledger.json`, written atomically.

**API**: `GET /api/ledger` serves it publicly. Wallets are shortened to `abcd…wxyz`; chat hashes and transaction signatures (which would reveal the full wallet) are dropped. The source is `LEDGER_SOURCE`: a path relative to `web/` (default `../data/ledger/ledger.json`) or an `https://` URL.

**On-chain proof (optional, devnet)**: if `worker/ledger-keypair.json` exists (git-ignored) and holds devnet SOL, then every 10 minutes the resolver hashes the canonical JSON of the events not yet anchored and writes `aspis-ledger v1 sha256:<hash>` with the Memo program on **Solana devnet**. The page then links each event to its transaction on the devnet Explorer. To verify a batch, take the events sharing one signature in `/api/ledger`, sort them by `ts` and then `id`, and serialize each one's `distanceToLiqPct, id, level, light, liqPrice, markPrice, side, source, symbol, ts, wallet` with sorted keys. Join them into a JSON array and take the sha256. The devnet RPC faucet is closed, so fund the key's address once at https://faucet.solana.com.
