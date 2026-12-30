# pivot-date-fix: findings

## What was wrong
The Pivot levels card (Technicals page, reached from the OI/options screens) said "Levels for today's session, from 28 Dec" at 10:17 to 10:23 IST on 30 Dec 2026.

While the market is open the card used `previousPeriod(bars)`: "the day before the NEWEST candle in the feed". That is only the right day when the newest candle is today's. The feed's daily candle for today is not there yet in the morning (it arrives after the close), so the newest candle was 29 Dec and "the day before it" was 28 Dec.

The same fact explained the price: the pivot number line drew `price` = the close of the newest candle = the 29 Dec close, 25,274.85, while spot was 25,423.

The Trade chart's pivots were right because `chooseSource` in `lib/chart/pivot-points.ts` already worked from today's Indian date and the app's trading-day calendar.

## The fix
- `lib/technicals/pivots.ts`: new `periodBefore(bars, date)` = the newest whole day strictly before an Indian date (today, while the market is open), and `periodOfDay`.
- `lib/technicals/analyze.ts`: with the market open the levels come from `periodBefore(bars, today)`. The day they SHOULD come from is worked out with the NSE calendar (`previousTradingDay(today)` while open, the date of `lastCloseTime(now)` otherwise), never weekday arithmetic. If the candles do not hold that day, `gap` is set and the card says so ("The candles do not hold 29 Dec 2026 yet, so these levels come from 28 Dec 2026, the newest day in them"), instead of presenting an older day as the right one.
- With the market open and the newest candle not today's, `priceStale` is set and the card does not draw the old close as "Price" (it says why).
- The card now names the method: "Method: Classic" (the Trade chart can also draw Fibonacci or Camarilla: same pivot P, different R/S numbers, so the two screens differ unless the chart is set to Classic).

## Figures checked (29 Dec 2026, public figures from the brief)
Classic pivot P = (H + L + C) / 3
- NIFTY H 25,428.95 L 25,141.80 C 25,274.85 gives P 25,281.87 (matches)
- BANKNIFTY H 63,522.90 L 62,541.50 C 62,849.75 gives P 62,971.38 (matches)
Both are unit tests. P is the same in Classic and Fibonacci; R1..R3 and S1..S3 differ.

## PCR wording
The tile showed `pcr.toFixed(2)` and the words used the unrounded value: `pcr >= 1` gave "more puts than calls", anything lower "more calls than puts". A ratio of 0.996 therefore showed "1.00" next to "more calls than puts". The words now follow the number on the tile (`pcrWords` in `lib/options.ts`): 1.00 reads "about equal puts and calls"; above 1.00 "more puts than calls"; below, "more calls than puts". The threshold itself (put OI divided by call OI, 1.00) was right; only the contradiction with the rounded display was fixed.
