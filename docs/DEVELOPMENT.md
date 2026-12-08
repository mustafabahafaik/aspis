# Aspis development

Running Aspis on your own machine. For the overview see the [README](../README.md); for hosting see [DEPLOY.md](../DEPLOY.md); for the bot and ledger runbook see [OPERATIONS.md](OPERATIONS.md).

Requires Node 20 or newer.

## Web app

```bash
cd web
npm install
npm run dev        # http://localhost:3000
npm run build      # production build
npm run lint
npx tsc --noEmit   # typecheck
```

`NEXT_PUBLIC_USE_MOCK=1` in `web/.env.local` serves `web/mocks/positions.json` instead of live Phoenix data. Every variable is listed in [DEPLOY.md](../DEPLOY.md#environment-variable-reference).

## Worker

```bash
cd worker
npm install
BOT_DISABLED=1 npm start      # watcher + liquidation scanner + ledger + HTTP on :8080, without the bot
                              # PowerShell: $env:BOT_DISABLED='1'; npm start
npm run typecheck
```

Keep `BOT_DISABLED=1` while the deployed bot is running: Telegram allows one poller per token, and a second one causes `409 Conflict` (see [DEPLOY.md](../DEPLOY.md), section D).

## Scripts (worker)

| Script | What it does |
|---|---|
| `npm start` | All four loops in one process (watcher, liquidation scanner, ledger resolver, Telegram bot) plus the HTTP server |
| `npm run watch` | Watcher and liquidation scanner on their own |
| `npm run ledger` | Ledger resolver loop (`-- --once` for a single pass) |
| `npm run bot` | Telegram bot on its own |
| `npm run record` | Recorder (below) |
| `npm run probe` | Probe (below) |
| `npm run bot:selftest` | Bot checks: trigger rules, budget and digest, commands (needs the web app at `ASPIS_API_BASE`), persistence |
| `npm run ledger:selftest` | Ledger checks: radar hysteresis, outcome math, liquidated / closed / open, relabeling |
| `npm run ledger:seed` | Copies the local ledger to `worker/seed/ledger.json` for a fresh volume |

## Recorder

```bash
cd worker
npm run record
```

Connects to Phoenix's public WebSocket and appends every message, raw, to `data/raw/<UTC-date>/<channel>.ndjson` (git-ignored). Order-book snapshots are throttled (`BOOK_EVERY_MS`, default 2000) and market stats are polled over REST (`STATS_EVERY_MS`, default 60000). It writes too much for a small server, so it runs locally only.

## Probe

```bash
cd worker
npm run probe              # top takers from the recorded trades
npm run probe -- <wallet>  # one wallet
```

Finds real Phoenix traders in the recorder's trade log and reads their positions, including Phoenix's own liquidation price, from the public API. Raw responses go to `data/probe/<wallet>.json`.

## Repo layout

```
web/                 Next.js app (Vercel)
  app/               pages and API routes (api/positions, api/positions/stream, api/preview, ...)
  components/        position card, Position view, ledger, Watch room, pipeline trace
  lib/               engine (book walk, funding), Phoenix client, reduce preview, alerts
  mocks/             mock positions for NEXT_PUBLIC_USE_MOCK=1
worker/              Railway worker (one Node process)
  src/main.ts        supervisor + HTTP server
  src/watcher.ts     positions watcher and liquidation scanner
  src/agents.ts      loop state for /agents.json
  src/ledger/        outcome resolver, public ledger, optional devnet anchoring
  src/bot/           Telegram bot: rules, budget, commands, store
  src/recorder.ts    local Phoenix WebSocket recorder
  src/probe-traders.ts  trader probe
  seed/              initial watchlist and ledger for an empty volume
docs/                methodology, development, operations, submission copy, screenshots
DEPLOY.md            Vercel + Railway step by step, environment variables
```
