# Speed fixes: what was measured, before and after

Measured on this machine against a production build (`next build` + `next start`) with the real Upstox and CoinGecko feeds, in Chrome at 390 x 844. "Phone profile" is Chrome's network and CPU throttling set to 100 ms round trip, 4 Mbit/s down, 1.5 Mbit/s up, and a 4x slower CPU. A fresh server for every Watchlist run (cold instrument master and caches). Scripts: `scripts/perf-watchlist.ts`, `scripts/perf-buildup.ts`. The market was closed (Sunday 6 Dec 2026), so prices are the last session's and the minute bars are Friday 4 Dec's. A Vercel instance sits in a data centre, not here, so absolute times there will differ; the shape of the change will not.

## 1. Watchlist: India VIX late

Why it was late. The four other rows are priced by `/api/market-data` (one cached Upstox call for the indices, one CoinGecko call). India VIX was the only starter row priced by `/api/watchlist`, which first has to download, un-gzip and parse the whole NSE instrument master (2.2 MB gzipped) to turn "India VIX" into an instrument key, and only then asks Upstox for the price. Cold, that route took 614 ms on the server (about 450 ms of it the master); the index quote itself is about 100-150 ms. The request also started after the Watchlist view mounted, and the app fetched crypto and exchange prices one after the other.

A second finding, which changes what "first price" meant. The four rows showed a number at once, before any feed had answered: the app's seeded simulation ("₹23,760.37" for Nifty 50, which is not a market price), random-walking every 2 s until the real quote replaced it. Only VIX honestly showed "--". So the four rows looked fast because they were showing invented prices.

Time (ms after navigation) until each row shows its real price, median of 3 cold runs:

| | Nifty 50 / Bank Nifty / Sensex | BTC | India VIX | invented price shown first |
|---|---|---|---|---|
| before, fast connection | 356 | 304 | **901** | at 222 ms, four rows |
| after, fast connection | 300 | 305 | **300** | never |
| before, phone profile | 1906 | 1758 | **2356** | at 1641 ms, four rows |
| after, phone profile | 1824 | 1789 | **1824** | never |
| after, phone profile, returning visitor | last seen quote at 1543-1656, live at 1645-1746 | same | same | never |

India VIX now lands in the same frame as Nifty 50, Bank Nifty and Sensex (its key rides in the same Upstox call), 600 ms earlier on a fast connection and 530 ms earlier on the phone profile. The other rows' real prices are not meaningfully earlier (they were already priced by the same calls); what changed for them is that nothing invented shows before. On the phone profile the page itself (downloading and running the app, about 1.5 s) is most of the time; the feeds add 100-300 ms on top.

## 2. Buildup: changing the time window

Where the time went (server, cold instance, `next start` here):

- 51 Upstox candle calls (the session probe, then 50 contracts, 25 strikes x 2 sides) paced 160 ms apart: **8.3 s**. That is the floor at the pacing rate and it did not change. Pacing, 3 in flight and the stop on a 429 are untouched.
- Warm instance (bars in the instance's memory): 11 ms.
- On Vercel an instance's memory is not shared: a request that lands on another instance, or after the 60 s live expiry, paid the 8.3 s again, and every window length was its own URL (`back=5`, `back=10`, ...) cached by the CDN for only 10 s.
- The browser: a 350 ms debounce, then a request, then a redraw: 410-450 ms per window change on a fast connection, 550-760 ms on the phone profile, after the server had answered. No cost in the drawing itself (a window change redraws 50 bars and three tables in a few ms).

What changed: `/api/buildup-bars` answers once per index and expiry with the whole session's per-minute bars for the 25 strikes, and the page works out every window itself (`windowFromBars`, shared with the server and unit-tested to equal what the old route computed). One URL, so the CDN caches it for every visitor and every instance: 45 s fresh plus 120 s served-while-refreshing for a live session, 6 hours for a finished one, 15 s if Upstox pushed back partway. The page starts reading the bars shortly after the chain, while it sits on "Since prev close", so the first window is usually there before it is chosen.

Time from a tap on a window chip until the chart shows that window (bars drawn, no "Loading…"), same tap sequence, fresh server:

| tap | before, fast | after, fast | before, phone | after, phone |
|---|---|---|---|---|
| 30m (first) | 8707 | 6952 | 8886 | 8221 |
| 5m | 437 | 34 | 762 | 94 |
| 1h | 450 | 33 | 684 | 73 |
| 100m | 417 | 36 | 611 | 69 |
| 10m | 409 | 49 | 665 | 76 |
| Since prev close | 28 | 38 | 196 | 59 |
| 1m | 424 | 31 | 565 | 128 |
| 30m again | 443 | 31 | 548 | 87 |

The first window is still bounded by the paced Upstox reads (about 8 s on a cold server); the figure above is lower only because the background read had already started. That cost now falls on the first visitor of a minute rather than on every window change, and "Loading…" shows there and nowhere else. The page also keeps the previous bars dimmed during it, as before.

Payload: the bars response is 424 KB as JSON, about 125-153 KB compressed (brotli / gzip; Vercel's edge compresses, `next start` here does not). It is fetched once and re-read each minute during a live session only while a window is chosen. The windows themselves need two points per contract and the volume between them, but a custom window may start at any minute, so the minute resolution is kept.

Not measurable here: cross-instance cache hits on Vercel (this needs the deployed app; the preview is behind Vercel's login). The response headers that produce them are in `app/api/buildup-bars/route.ts`.
