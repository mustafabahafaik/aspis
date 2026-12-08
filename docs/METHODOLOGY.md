# Aspis methodology

How every number on a position card is computed. The code is in [`web/lib/engine.ts`](../web/lib/engine.ts), [`web/lib/positions.ts`](../web/lib/positions.ts) and [`web/lib/preview.ts`](../web/lib/preview.ts). For the overview see the [README](../README.md).

## Data sources

| Number | Source |
|---|---|
| Positions, liquidation price, risk tier | Phoenix's margin data for the subaccount (`/v1/trader/state`). Phoenix returns −1 when no price can liquidate the position; Aspis then says so. |
| Order book | `/v1/view/orderbook` for the market. |
| One-minute candles | `/v1/candles/{symbol}?timeframe=1m&limit=1440` (the last 24 h). |
| Funding | `current_funding_rate` from `/v1/markets/stats/latest`. |
| Liquidation fills | `/v1/trades/{symbol}/fills`, kept when `instructionType` is a liquidation. The worker reads SOL, BTC, ETH, NVDA and TSLA every 30 s. |
| Liquidation history | `/v1/users/{wallet}/liquidation-history`, used by the ledger and the bot. |
| Live chart and flow | Phoenix WebSocket (candles, trades). |
| Reduce simulation | `simulateTransaction` on Solana mainnet (`SOLANA_RPC_URL`, default public mainnet). |

## Shield

For a long, Aspis walks the bids from the top of the book down to the liquidation price and adds up their dollar notional (price × size). For a short it walks the asks up to the liquidation price. The sum is the shield: the dollars of market selling (or buying) that would have to hit the book to move the price there.

## Dense reach and the lower bound

Phoenix books often end in a few stray orders far from the price (a lone bid at $1, say). Aspis takes the book's reach as the distance from mid at which **99 % of the side's visible dollar notional** has accumulated (`denseReachPct`, reported as `bookCoversPct`).

If the liquidation price is further away than that reach, the visible book ends first. Then `bookExhausted` and `shieldIsLowerBound` are true, and the shield and the burst ratio are shown with "≥", plus a note such as "Visible book ends 2.0% away; liquidation is 47% away". Market makers would have to add liquidity before the price got there, so the real amount is at least the number shown.

## Burst comparison

The biggest one-minute burst is the largest one-minute candle against the position in the last 1,440 one-minute candles (24 h): red candles for a long, green for a short. Its size is the candle's quote volume, or base volume × close when quote volume is missing. The ratio is shield ÷ burst, rounded to one decimal.

## Exit cost

Aspis walks the same side of the book for the full position size and compares the average fill with the mid price. Exit cost is that slippage in % and in dollars. It does not include Phoenix's trading fee. If the visible book cannot fill the whole position, the card says so.

## Funding per day

`current_funding_rate` is **percent per hour**. Funding per day = rate ÷ 100 × |notional| × 24. A positive rate means longs pay shorts, so a long's funding is negative (it pays) and a short's is positive.

The unit was checked against live data on 5 Dec 2026 in three ways:

- the 8-hour and annualized rates equal current × 8 and × 8760 in every market;
- `/v1/funding/overview/SOL` settles hourly at the same rate;
- a live 81.25 SOL long ($4,642) owed exactly $4,642 × 0.0012257 % = $0.0569 for one hour, negative for the long.

## Traffic light

| Light | Rule |
|---|---|
| Danger (red) | Phoenix's risk tier is not "safe", or the distance to liquidation is under 3 % |
| Watch (amber) | Distance under 10 %, or shield under 3× the burst while the book reaches the liquidation price |
| Safe (green) | Everything else |

A liquidation price beyond the visible book only matters when it is close, so a thin book alone does not turn a far-away position amber.

## Which positions get the detailed shield

Phoenix rate-limits bursts, so each wallet gets the full book walk (shield, burst, exit cost) for **6 positions**: the ones closest to liquidation by distance %. Positions without a liquidation price go last; ties go to the larger position.

## Live Position view

- Distance alerts use the bot's thresholds (10 / 5 / 3 / 2 / 1 %).
- A wave alert fires when the last 60 s of flow against the position reaches half of the day's biggest one-minute burst or a fifth of the shield, whichever is smaller.
- `?demo=1` (or "Simulate a sell wave" under the chart) injects a fake wave. Every alert, marker and meter reading it causes is labeled "Simulated".

## Reduce 25 % / 50 % preview

- **Order**: a reduce-only market order (`OrderFlags.ReduceOnly`), built with `@ellipsis-labs/rise` 0.13.0 (`buildMarketOrderPacket` and `placeMarketOrder`).
- **Price limit**: the worst price the book walk reaches for that size, plus 1 % for a buy or minus 1 % for a sell.
- **Fee**: the market's taker fee from Phoenix times the account's fee multiplier. Aspis adds no fee.
- **New liquidation price**: from the SDK's margin engine (`createMarginCalculator`, `simulateMargin`) at the expected fill. It is shown only when the SDK reproduces Phoenix's current liquidation price within 0.25 % and the result does not move liquidation closer; otherwise no number is shown.
- **Simulation**: the exact transaction (compute-unit limit 400,000, priority fee 25,000 micro-lamports) runs through `simulateTransaction` on mainnet. The sheet shows "Would succeed" with the compute units used, or "Would fail" with the reason from the program logs. If the preview is more than 20 s old when you sign, it is simulated again.
- A successful simulation does not guarantee the fill price: the book can change before the transaction lands.

## What is an estimate

- The shield is a snapshot of the visible book. Quotes are pulled and refilled, so the real path to liquidation can be faster or slower.
- The burst comparison uses the past 24 hours, not the future.
- The liquidation price assumes the account's other positions stay where they are.

## Ledger outcomes

See [OPERATIONS.md](OPERATIONS.md#ledger) for how events are recorded and how liquidated / closed / open is decided.
