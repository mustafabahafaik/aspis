# Aspis: submission copy

Consistent with the [README](../README.md). Numbers are from the live worker on 7 Dec 2026, 21:46 UTC.

## Tagline (280 characters max)

Aspis — know your shield. Paste any Solana wallet and see, in dollars, how much selling or buying on Phoenix's live order book stands between each perp position and liquidation. Live chart, Telegram alerts, mainnet-simulated reduce, public track record.

## Description (120 words)

Exchanges show a liquidation price, not how close liquidation really is. On Phoenix's order book, the liquidity between the price and your liquidation price decides how fast you get there. Aspis measures exactly that. Paste any Solana wallet: for each position, Aspis walks the live book to the liquidation price and compares that "shield" with the biggest one-minute burst of the last 24 hours. A live chart draws the shield wall and raises on-screen alerts. A Telegram bot alerts at 10/5/3/2/1 %, at most 5 a day. Reduce 25 % or 50 % with Phoenix's SDK margin engine and a real Solana mainnet simulation, with no Aspis fee. A public ledger records every alert and its 15-minute and 1-hour outcome.

## Description (300 words)

Exchanges show a liquidation price, not how close liquidation really is. On Phoenix's order book, the liquidity standing in between decides how fast the price gets there. Retail traders opening perps from Solflare get no warning.

Aspis measures that liquidity, in dollars. Paste any Solana wallet; nothing to connect or sign. Aspis reads each position's liquidation price from Phoenix's margin data, then walks Phoenix's live order book from the top of the book to that price. The resting bids or asks it passes are the "shield": the dollars of selling or buying it would take to liquidate you. Aspis compares it with the last 24 hours' biggest one-minute candle against the position, and turns funding into dollars per day.

The live Position view uses TradingView Lightweight Charts to show your liquidation line and the shield wall as the actual resting orders, and a meter of the flow against you over the last 60 seconds from Phoenix's WebSocket. On-screen alerts use the same thresholds as the Telegram bot. The bot alerts when distance to liquidation crosses 10, 5, 3, 2 and 1 %, at most 5 times a day (critical alerts always come through), and quotes back your own "Calm Me" plan.

Reduce 25 % or 50 % shows the expected fill and Phoenix's fee. It also shows the new liquidation price from Phoenix's SDK margin engine, and the result of running the exact transaction through simulateTransaction on Solana mainnet. Aspis takes no fee.

Everything is public. The ledger timestamps every alert and computes, from Phoenix candles, what the price did after 15 minutes and an hour. 26 events so far, all resolved, none edited. The Watch room shows the worker's agents live: watcher, liquidation scanner (124 liquidations detected today on five Phoenix markets), ledger and bot.

Information, not financial advice.
