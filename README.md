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
