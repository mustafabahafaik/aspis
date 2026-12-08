# Deploying Aspis

Two pieces, two hosts:

| Piece | Host | What runs there |
|---|---|---|
| `web/` (Next.js) | **Vercel** | The website and its API (`/api/positions`, `/api/ledger`) |
| `worker/` | **Railway** | One Node process: watcher + ledger resolver + Telegram bot, plus a small HTTP server (`/health`, `/ledger.json`, `/stats.json`) |

The recorder (`npm run record`) stays on your own computer; it writes too much data for a small server.

You will go back and forth once, because each side needs the other's URL:
**Vercel first → Railway (with the Vercel URL) → back to Vercel (with the Railway URL).**

Before you start:

- Push the latest code to GitHub (`main` branch of your `aspis` repository).
- Have your Telegram bot token and admin chat id ready (they are in `worker/.env` on your computer; open the file in an editor, don't paste it anywhere public).
- **Read section D now.** The local bot must be stopped before the Railway bot starts.

---

## A. Vercel (the website)

1. Go to https://vercel.com and sign in with GitHub.
2. Click **Add New…** (top right) → **Project**.
3. Under **Import Git Repository**, find `aspis` and click **Import**. If it isn't listed, click **Adjust GitHub App Permissions** and give Vercel access to the repository.
4. On the **Configure Project** screen:
   1. **Framework Preset**: should say *Next.js* (detected automatically).
   2. **Root Directory**: click **Edit**, choose **`web`**, click **Continue**.
   3. Open **Environment Variables** and add:

      | Key | Value |
      |---|---|
      | `NEXT_PUBLIC_USE_MOCK` | `0` |

      Leave `LEDGER_SOURCE` out for now; you add it in step C. (`PHOENIX_API_URL` is optional and defaults to `https://perp-api.phoenix.trade`.)
5. Click **Deploy** and wait for "Congratulations!" (about 1–2 minutes).
6. Click **Continue to Dashboard**. Under **Domains** you see your URL, e.g. `https://aspis-xyz.vercel.app`. **Copy it**; this is your *Vercel URL*.
7. Quick check: open the Vercel URL, click one of the example wallets, and you should see live positions. The `/ledger` page will say the ledger isn't available yet. That's expected until step C.

---

## B. Railway (the worker)

> First stop the bot on your computer (section D). Two bots with the same token conflict.

1. Go to https://railway.com and sign in with GitHub.
2. Click **New Project** → **Deploy from GitHub repo** → pick `aspis`. If it isn't listed, click **Configure GitHub App** and give Railway access to the repository.
   Railway creates a service and may start a first build right away. It's fine if that one fails; you configure it next.
3. Click the new service (the box on the canvas) → **Settings** tab:
   1. **Source → Root Directory**: set to **`worker`**.
   2. **Config-as-code → Railway Config File**: set to **`/worker/railway.json`** (full path from the repo root). This file sets the start command (`npm start`), the health check on `/health`, restart-on-failure, and a watch path (`/worker/**`): pushes that don't touch `worker/` don't redeploy the worker, so its counters aren't reset.
   3. **Deploy → Start Command** should now show `npm start`. If it is empty, type `npm start`.
4. Add a volume, so data survives redeploys:
   1. Right-click the service on the canvas (or press `Ctrl+K` / `⌘K` and type "volume") → **Attach Volume** (or **Create Volume** and select this service).
   2. **Mount path**: **`/data`**.
5. **Variables** tab → **New Variable** (or **Raw Editor** to paste several at once). Add:

   | Name | Value |
   |---|---|
   | `TELEGRAM_BOT_TOKEN` | your bot token from @BotFather |
   | `ADMIN_CHAT_ID` | your chat id (send `/whoami` to the bot if you don't have it) |
   | `ASPIS_API_BASE` | your **Vercel URL**, e.g. `https://aspis-xyz.vercel.app` (no trailing slash) |
   | `PUBLIC_WEB_URL` | your **Vercel URL** again |
   | `DATA_DIR` | `/data` |

   Don't set `PORT`; Railway sets it.
6. Click **Deploy** (or **Apply changes** → **Deploy** at the top of the canvas). Open the **Deployments** tab and click the running deployment to watch the logs. A healthy start looks like:

   ```
   [main] data /data
   [main] seeded /data/watchlist.txt from worker/seed/watchlist.txt
   [main] seeded /data/ledger/ledger.json from worker/seed/ledger.json
   [watcher] watchlist: /data/watchlist.txt
   [ledger] … events (telegram …, radar …)
   [main] http on :8080 (/health, /ledger.json, /stats.json)
   [bot] @YourBot is up (long polling).
   ```

   The two "seeded" lines appear only on the very first boot (empty volume).
7. **Settings → Networking → Public Networking → Generate Domain**. If it asks for a port, enter the port from the `[main] http on :…` log line (usually `8080`). You get a URL like `https://aspis-worker-production.up.railway.app`. **Copy it**; this is your *Railway URL*.
8. Check it in the browser:
   - `<Railway URL>/health` → `{"ok":true, … "botRunning":true …}`. `lastPositionsPollAt` fills in within about 30 seconds.
   - `<Railway URL>/ledger.json` → JSON with `events`. Wallets look like `73aU…ewZo` and there are no `chatHash` fields.

---

## C. Connect the website to the ledger

1. Back in Vercel → your project → **Settings** → **Environment Variables**.
2. Add:

   | Key | Value |
   |---|---|
   | `LEDGER_SOURCE` | `<Railway URL>/ledger.json`, e.g. `https://aspis-worker-production.up.railway.app/ledger.json` |
   | `STATS_SOURCE` | `<Railway URL>/stats.json` (powers the "Watching N wallets for M Telegram users" footer; hidden if unset) |
   | `ACTIVITY_SOURCE` | `<Railway URL>/activity.json` (the Watch room at /live; it shows "offline" if unset). The Agents panel reads `<same origin>/agents.json` from it |
   | `AGENTS_SOURCE` | optional: only if the worker's `/agents.json` lives somewhere other than ACTIVITY_SOURCE's origin |
   | `SOLANA_RPC_URL` | optional, default `https://api.mainnet-beta.solana.com`. Used to simulate reduce orders; a dedicated RPC (Helius, Triton, QuickNode) is more reliable from Vercel |

3. Go to **Deployments**, click the **⋯** menu on the latest deployment → **Redeploy** → **Redeploy**. Environment variables only apply to new deployments.
4. Open `<Vercel URL>/ledger`. You should see the events and stats.

---

## D. Stop the local bot first (avoid "409 Conflict")

Telegram lets only **one** program at a time receive a bot's messages. If the bot is still running on your computer when Railway starts it, one of them gets `409 Conflict` errors. (The Railway worker keeps retrying every 30 s or more, so it takes over once the local one stops.)

1. Find the terminal window where you ran `npm run bot`.
2. Click into it and press **Ctrl+C**. Wait for `[bot] SIGINT: saving state and stopping`.
3. Don't start `npm run bot` (or `npm start` without `BOT_DISABLED=1`) on your computer again while Railway runs the bot.

The local **recorder**, **watcher** and **ledger** can keep running; they don't touch Telegram. Note that the Railway bot starts with an empty subscription list: chats need to `/watch` their wallets again.

To run the worker locally without the bot: `BOT_DISABLED=1 npm start` (PowerShell: `$env:BOT_DISABLED='1'; npm start`).

---

## E. Smoke test checklist

- [ ] `<Vercel URL>` loads; pasting a wallet (or clicking an example) shows live positions with shield, exit cost and funding.
- [ ] `<Vercel URL>/api/positions?wallet=73aU1AAWtCQ1gR8uSCqqfjFPDkkFS7FbiC9SvACmewZo` returns JSON (not an error).
- [ ] `<Railway URL>/health` shows `ok: true`, `botRunning: true`, and a recent `lastPositionsPollAt` (≤ 2 min old) and `lastLedgerRunAt` (≤ 5 min old).
- [ ] `<Railway URL>/ledger.json` shows events with shortened wallets and no `chatHash`.
- [ ] `<Vercel URL>/ledger` shows the same events, the filter chips work, and there is no "temporarily unavailable" banner.
- [ ] In Telegram: `/start` answers; `/watch 73aU1AAWtCQ1gR8uSCqqfjFPDkkFS7FbiC9SvACmewZo` replies with a status; its **Open in Aspis** button opens the *Vercel* URL (not localhost).
- [ ] From the admin chat: `/simulate 73aU1AAWtCQ1gR8uSCqqfjFPDkkFS7FbiC9SvACmewZo` sends a `[SIMULATED]` alert.
- [ ] Railway logs show no repeating `409` or `crashed` lines after a few minutes.

## Updating later

Push to `main`. Vercel and Railway both redeploy automatically. Railway keeps `/data` (watchlist, ledger, bot state) across deploys. To change the watched wallets, edit `/data/watchlist.txt` on the volume, or change `worker/seed/watchlist.txt` before the first deploy (the seed is used only when the volume has no watchlist).
To carry newly recorded local events into a *fresh* volume, run `npm run ledger:seed` in `worker/` and commit `worker/seed/ledger.json` before deploying.

## Troubleshooting

- **Railway build or start fails with "Cannot find module"**: check that Root Directory is `worker`, then redeploy.
- **Health check fails**: open the deployment logs. `/health` answers as soon as the process starts, so a failure usually means the process exited (look for the first error line).
- **`/ledger` says "temporarily unavailable"**: `LEDGER_SOURCE` is missing or wrong in Vercel, or you didn't redeploy after setting it. Open the `LEDGER_SOURCE` URL directly to check it.
- **Bot buttons open localhost**: `PUBLIC_WEB_URL` isn't set on Railway. Set it and redeploy.
- **`[main] bot disabled: Telegram rejected TELEGRAM_BOT_TOKEN (401)`**: the token is wrong. Fix the variable and redeploy.

## Environment variable reference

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
