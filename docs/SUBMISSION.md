# Aspis: submission copy

Consistent with the [README](../README.md). Numbers are from the live endpoints (`/api/ledger`, the public copy of the worker's `/ledger.json`, and `/api/positions`) as of 8 Dec 2026, 12:02 UTC.

## Videos

- Pitch video: https://youtu.be/ReWQs5U7baE
- Technical video: https://youtu.be/zAQ_H-zEXms

## Tagline (280 characters max)

Aspis: know your shield. Paste any Solana wallet and see, in dollars, how much selling or buying on Phoenix's live order book stands between each perp position and liquidation. Live chart, Telegram alerts, mainnet-simulated reduce, public ledger of outcomes.

## Project description (120 words)

Aspis is a read-only liquidation guardian for Phoenix perps on Solana. Paste any wallet and see, in dollars, how much selling or buying stands between each position and its liquidation price. A liquidation price is one number on a screen; whether you reach it depends on the resting liquidity between the mid price and that number, compared with how hard the market has hit the book today. For each position Aspis shows that shield, its ratio to the day's biggest one-minute candle against you, the exit cost, funding per day and a Safe, Watch or Danger light. It also offers a Reduce 25 or 50 % preview simulated on mainnet, Telegram alerts, a live chart and a public alert ledger.

## Description (300 words)

A liquidation price is one number on a screen. Whether you reach it depends on how much resting liquidity sits between the mid price and that number, compared with how hard the market has hit the book today.

Aspis measures that from Phoenix's public order book. Paste any Solana wallet; nothing to connect or sign. Aspis reads each position's liquidation price from Phoenix's margin data and walks the live book out to that price. The resting bids or asks it passes are the shield: the dollars of selling or buying needed to get there. When the visible book ends first, the shield is shown as a lower bound ("≥"), with how far the book reaches. It compares the shield with the last 24 hours' biggest one-minute candle against the position, and adds exit cost and funding per day.

The live Position view draws the liquidation line and the shield wall on a one-minute chart, with a 60-second flow meter and on-screen alerts. A Telegram bot alerts when distance to liquidation crosses 10, 5, 3, 2 and 1 %, at most 5 times a day; critical alerts always come through.

Reduce 25 or 50 % builds a reduce-only market order with Phoenix's SDK. It shows the expected fill, Phoenix's fee and the new liquidation price from the SDK margin engine, and dry-runs the exact transaction with simulateTransaction on mainnet before you sign in your wallet or Solflare. Aspis adds no fee.

The public ledger records every alert and what the price did after 15 minutes and an hour. As of 8 Dec 2026, 12:02 UTC: 50 alerts, 0 confirmed liquidations, 11 closed, 38 still open, 1 unknown. Aspis counts a liquidation only when Phoenix's liquidation history confirms it. The Watch room shows the four worker loops live.

Information, not financial advice.
