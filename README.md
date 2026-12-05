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
