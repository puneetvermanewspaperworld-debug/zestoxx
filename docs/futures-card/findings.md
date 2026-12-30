# Futures card (Buildup screen)

Branch `futures-card`. View only. Nothing here places an order.

## Step 1: does the feed give what the card needs?

Checked live against Upstox on 30 Dec 2026 at 14:42 IST (market open), for NIFTY and BANKNIFTY. Yes, everything is there.

| Figure | Where it comes from | Seen on 30 Dec |
|---|---|---|
| The three monthly futures | The NSE instrument master (already read by `getUniverse`): `FUT` rows with `underlying_symbol` NIFTY / BANKNIFTY | NIFTY 25 Jan, 23 Feb, 30 Mar 2027 (lot 65); BANKNIFTY the same dates (lot 30) |
| Futures price | Full market quote `/v2/market-quote/quotes`, `last_price` | NIFTY Jan 25,260.00; Feb 25,395.00; Mar 25,549.70 |
| Previous close / change | Same call, `net_change` (previous close = price minus change). Cross-checked: NIFTY Jan 25,260.00 + 144.60 = 25,404.60, which is the 29 Dec daily candle's close | -144.60 |
| Open interest | Same call, `oi` (also `oi_day_high`, `oi_day_low`, `last_trade_time`) | NIFTY Jan 12,020,645; Feb 771,550; Mar 63,440 |
| Spot | `/v3/market-quote/ltp` for the index (`NSE_INDEX|Nifty 50`, `NSE_INDEX|Nifty Bank`) | NIFTY 25,112.35, previous close 25,274.85 (matches the published 29 Dec close) |
| **OI change since the previous close** | **Not a field of the quote.** The quote has only today's OI. The previous close's OI is the last column of the previous trading day's daily candle, `/v3/historical-candle/{key}/days/1/{to}/{from}` (columns: time, open, high, low, close, volume, OI). The change is today's OI minus that | NIFTY Jan 29 Dec OI 11,392,030, so +628,615 (+5.52%) |

Rules used for the previous OI: only the candle of the trading day just before the session counts (by the NSE calendar, `previousTradingDay`). If that day's candle is not in the answer (an older one would be a different "previous close") or its OI is zero, the change is "Unavailable" and the buildup state is "No state". The session day comes from the exchange's last-trade time, so before the open and after the close the card compares the latest session with the one before it.

## Step 2: the card

- Placed on the Buildup screen directly under the ATM IV / PCR / India VIX / Max pain tiles (`components/views/BuildupView.tsx`). Shown for the Nifty 50 and Bank Nifty only; for any other underlying the card is not drawn and no request is made.
- Collapsed: one line, "Nifty 50 Jan futures 25,260.00 premium +147.65 [Long Buildup]". Opened: futures price, spot, premium (the label reads "Discount" when negative), near-month OI, OI change since the previous close, the buildup state with its sentence, rollover, 3-month average rollover, the last-trade time, the formula and "Educational data, not a recommendation."
- Buildup states: price up + OI up Long Buildup; price up + OI down Short Covering; price down + OI up Short Buildup; price down + OI down Long Unwinding; a zero or missing price change or OI change gives "No state". The same classifier (`classifyBuildup`) and badge colours as the option buildup screens.
- Rollover % = (next month OI + far month OI) / (near + next + far OI) x 100, from the current open interest of the three months, with the formula printed. Unavailable if any month's OI is missing.
- "Unavailable" is shown for any figure that is missing, and for all of them when the last trade is older than 10 minutes while the market is open, or not from the latest session when it is shut. Nothing is estimated.
- Data time: the exchange's last-trade time of the near month, in IST.
- No order or trade button; the card has one button (the open/close toggle). Privacy mode: the card holds market data only, no balance, so there is nothing to mask.

## 3-month average rollover: what it would take

The card says "Not enough history". There is no stored history, and I did not add a table (no database change in this queue). To show a real average it would need: a table of one row per index per trading day (date, expiry, near/next/far OI at the close, written by the existing daily cron `/api/cron/daily` after 15:30 IST from the full quote, once the session is over), a migration for it (written but applied by you), and about 3 months of those rows before the average means anything. The rollover for a past expiry is conventionally read on the expiry day, so it also needs the expiry dates stored. A backfill is not possible from Upstox's candles: the daily candles of expired contracts are not kept in the feed, so the first usable average would be 3 months after the cron starts. Estimated work: about 3 coding hours plus one gate run.

## Server side

- `GET /api/futures?u=NIFTY|BANKNIFTY` (`app/api/futures/route.ts`): public market data, per-address limit of 60 requests a minute (the routes flagged in `docs/security/review.md` have none), one shared answer per index for 4 seconds, `Cache-Control` of at most 3 seconds at the CDN, answers `{source:"unavailable"}` with HTTP 200 when there is no token, the budget is nearly used, or Upstox does not answer.
- `lib/upstox-futures.ts`: one full-quote call for the three futures, one LTP call for the spot, one daily-candle call for the previous OI (kept for 10 minutes: it cannot change during the day). Calls are counted in the existing Upstox budget (`ltp` and `candles-daily` families, path "futures") and respect the 429 pause.
- Pure logic in `lib/futures.ts`; hook `lib/useFutures.ts` (polls every 10 s while the page is in view).

## Decisions

- The card sits on the Buildup screen (the screen with those four tiles). The Option chain page shows six tiles (it adds the highest call and put OI) and was left alone.
- Staleness threshold 10 minutes while open: the near month trades every few seconds, so 10 minutes means the feed is not giving live data.
- The previous OI uses the near-month daily candle only (one extra call); the other months' OI changes are not shown.

## Tests

`lib/futures.test.ts` (10), `lib/upstox-futures.test.ts` (5, mocked feed: the previous-day candle, Monday after a weekend, the day after Christmas, an older candle refused, zero OI, feed error), `e2e/futures-card.spec.ts` (41 at 360, 390 and 1280 wide). Screenshots in `docs/futures-card/after/` (360, 390, desktop; light, dark, colour-blind; closed and open).
