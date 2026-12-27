# What the Upstox API gives for margin (checked 27 Dec 2026, with our own Analytics Token)

**Yes, it answers.** `POST https://api.upstox.com/v2/charges/margin` with `{"instruments":[{"instrument_key","quantity","transaction_type","product"}]}` returns a margin calculation for the instruments, using only the token we already have for market data. It only calculates: it places no order and reads no account (the funds-and-margin endpoint, which is account data, was not called).

What one call returned on the day it was checked (a live call, not part of any test):

| Question | Upstox answer |
| --- | --- |
| 1 RELIANCE share, BUY, delivery (`D`) | `equity_margin` = the price x 1 (same as our price x quantity) |
| 1 lot (65) of a NIFTY call, BUY | `net_buy_premium` = the premium x quantity (same as our long-option figure), no span or exposure margin |
| the same lot, SELL | `span_margin`, `exposure_margin`, `required_margin` (their sum) and `final_margin` (lower than `required_margin` by exactly the premium that selling credits) |

So a purchase blocks premium x quantity at the broker as well, and a short option has a real, broker-calculated figure.

## What Zestoxx does with it

- Share and long-option tickets: price x quantity, from our own live price, as before (the funds check is unchanged); the ticket now also shows the cash left after the order.
- A sale of an option contract that is not held would be a short. Paper trading cannot open one, so it is still refused, but the ticket shows **Upstox's `required_margin` for that sale, labelled as Upstox's, and says nothing is blocked here**. It is fetched through `/api/margin` (its own call budget and 429 pause). If Upstox gives no figure, or the contract has no live key, the ticket says "Margin for this is not available in paper trading." Nothing is ever estimated.
- A sale of shares not held, and futures: the line is "Margin for this is not available in paper trading." (Futures cannot be ordered in paper trading at all, so there is no futures ticket to attach a figure to.)

## Not checked

- The meaning of `final_margin` beyond what the numbers show (it equalled `required_margin` less the sale premium); the ticket shows `required_margin` only.
- Futures margins (not called), and margin for shares sold short.
- How the figure compares with a given broker's own number: it is Upstox's calculator, not anyone else's, and it changes with the exchange's rates.
