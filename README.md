# Aspis

Know your shield. A read-only liquidation guardian for Phoenix perps on Solana: paste any wallet and see, in dollars, how much selling (or buying) stands between each position and its liquidation price.

[Live app](https://aspis-two.vercel.app) | [Public alert ledger](https://aspis-two.vercel.app/ledger) | [Telegram bot](https://t.me/aspis_guard_bot) | [Demo video](https://youtu.be/ReWQs5U7baE) | [Technical walkthrough](https://youtu.be/zAQ_H-zEXms)

![Position view: live chart, shield wall and shield meter](docs/screenshots/position-view.png)

## Try it in 30 seconds

1. Open https://aspis-two.vercel.app/start
2. Paste a wallet with open Phoenix positions (example: `J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH`).
3. Each position shows a light (Safe / Watch / Danger), its Shield, exit cost and funding per day. Tap a position for the live chart, then "Reduce 25%" to see the new liquidation price and a mainnet simulation. Nothing is signed unless you sign it in your own wallet.

## For judges: verify in 2 minutes

| What to check | Where | What you should see |
|---|---|---|
| Live positions | [/w/J7cQ…NbrH](https://aspis-two.vercel.app/w/J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH) | Numbers matching Phoenix's app |
| Shield math | [/api/positions?wallet=J7cQ…](https://aspis-two.vercel.app/api/positions?wallet=J7cQBzPGC68ePJj2NCS6uQdg5t9yLmQp4zvNmsCZNbrH) | `bookCoversPct`, `shieldIsLowerBound`, `biggestBurstUsd` |
| Worker alive | [/live](https://aspis-two.vercel.app/live), [/api/agents](https://aspis-two.vercel.app/api/agents) | Four loops with their latest operations |
| Every alert and its outcome | [/ledger](https://aspis-two.vercel.app/ledger), [/api/ledger](https://aspis-two.vercel.app/api/ledger) | Price after 15 min and 1 h; closed, open or liquidated |
| Reduce simulated on mainnet | Any position → "Reduce 25%" | "Would succeed" with compute units, or the failure reason |
| Telegram | [@aspis_guard_bot](https://t.me/aspis_guard_bot): `/start`, `/watch <wallet>` | Wallet status |

## The problem

A liquidation price is one number on a screen. Whether you reach it depends on how much resting liquidity sits between the mid price and that number, compared with how hard the market has hit the book today. Aspis measures that from Phoenix's public order book and puts it next to the cost of exiting and the funding you pay each day.

## What Aspis shows

- **Shield**: dollars of resting orders between mid and liquidation.
- **Burst comparison**: shield ÷ the day's biggest one-minute candle against you.
- **Exit cost** of closing now.
- **Funding per day** in dollars.
- **Traffic light**: Safe / Watch / Danger.
- **Reduce 25/50 % preview**: SDK margin engine plus mainnet `simulateTransaction`.
- **Telegram alerts** at 10/5/3/2/1 % from liquidation.
- **Public ledger** of alerts and outcomes.
- **Live Position view** with chart and on-screen alerts.
- **Watch room**: the four worker loops at work.

## How liquidation works on Phoenix

Phoenix liquidates on margin at the mark price, not on the last trade. The liquidation price comes from `/v1/trader/state` and assumes your other positions stay where they are; in cross margin they move it too. Shield measures how much the book resists a move to that price; it is not a guaranteed trigger. When the visible book ends before the liquidation price, Aspis shows "≥" and says how far the book reaches.

## Reduce order safety

- Reduce-only market order via `@ellipsis-labs/rise` 0.13.0 `placeMarketOrder`, price-limited 1 % past the book walk's worst price.
- New liquidation price from the SDK margin engine.
- Dry-run with `simulateTransaction` on mainnet before signing; success doesn't guarantee the fill price.
- No Aspis fee.

## The ledger so far

As of 8 Dec 2026, 12:02 UTC: 50 alerts (30 from Telegram, 20 from the radar), from 2 wallets and 1 Telegram chat; the chat is ours. Outcomes: 0 confirmed liquidated, 11 closed, 38 still open, 1 unknown (no watcher snapshots to tell). This is too few to claim accuracy; the ledger is public so anyone can check every call.

Example: on 5 Dec at 22:35 UTC the radar flagged a SOL long 1.93 % from liquidation. The position was gone about 24 minutes later while a SOL liquidation printed near $56.07. Phoenix's liquidation history doesn't list it for that wallet, so the ledger records it as closed, not liquidated. Aspis only counts what Phoenix confirms.

## Why Solana

- Phoenix's book, fills and margin state are public, with no API key.
- `simulateTransaction` dry-runs the reduce against mainnet before signing.
- Sub-cent transaction fees: a partial reduce costs the trading fee plus spread (exit cost).
- Solflare's deep link opens the reduce in its in-app browser, so it works on a phone.

## Why this is good for Phoenix and Solflare

- Every reduce is a normal Phoenix taker order; Aspis adds no fee.
- Traders who deleverage early keep trading; fewer get force-closed into thin books (at 12:02 UTC the visible book ended within ~2 % on ETH, HYPE, ZEC, ANT).
- Signing happens in Solflare; Aspis never touches keys.

## How it's built

```
Phoenix REST + WebSocket
  ├─▶ Railway worker: watcher · liq. scanner · ledger · Telegram bot
  │     └─▶ /ledger.json /stats.json /activity.json ──┐
  └─▶ Next.js on Vercel: cached API · SSE · charts ◀──┘
        ├─▶ reduce preview ─ simulateTransaction ─▶ Solana mainnet
        └─▶ browser or Solflare
```

- Shared cache: book 5 s, trader state 10 s, stats 30 s, 24 h candles 2 min; stale on 429.
- Detailed shield for each wallet's 6 positions closest to liquidation.
- More: [methodology](docs/METHODOLOGY.md) · [development](docs/DEVELOPMENT.md) · [deploy](DEPLOY.md) · [operations](docs/OPERATIONS.md).

## Limits

- Read-only.
- The liquidation scanner covers only SOL, BTC, ETH, NVDA, TSLA: counts are lower bounds.
- Phoenix's API is rate-limited: data is cached.
- The shield is a lower bound when the book runs out.
- The ledger is still small.

## Screenshots

![Reduce preview](docs/screenshots/reduce-sheet.png)
Reduce preview with mainnet simulation.

![Watch room](docs/screenshots/watch-room.png)
Watch room: four worker loops and event log.

![Landing page](docs/screenshots/landing.jpg)
Landing page.

[MIT License](LICENSE). Information, not financial advice.
