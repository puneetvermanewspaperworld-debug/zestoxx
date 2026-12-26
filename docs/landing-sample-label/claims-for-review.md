# Landing page: claims and what each is based on (for the lawyer review)

Wording is NOT changed by this branch. Each line: the claim, and what the app actually does today (file named). "Not backed" means nothing in the app supports it.

| # | Claim on the landing page | What it rests on in the app |
|---|---|---|
| 1 | "Trade with an edge" (headline) | A slogan. Nothing in the app measures or shows a trading advantage; Zestoxx is paper trading (no real orders). |
| 2 | "Charts, options chains, institutional flow data and a composite signal none of the big platforms show you" | The four things exist (charts: `components/chart/`, chain: `components/chain/`, FII/DII: `lib/fiidii/`, Pulse: `lib/pulse.ts`). "None of the big platforms show you" is a comparison with other products. Not backed: the app does not check what other platforms show. |
| 3 | "all in one place, risk-free with paper trading" | Paper trades use virtual cash only (`STARTING_CASH` in `lib/guest.ts`). "Risk-free" is true of money only; fills are simulated and prices can be delayed. |
| 4 | Trade: "Candlestick charts with MA, EMA, Bollinger Bands, RSI, drawing tools and your own formulas" | MA, EMA, Bollinger (`lib/indicators.ts`, `components/CandleChart.tsx`), RSI, drawing tools (`lib/chart/drawings.ts`); a custom-formula input is mentioned in `components/chart/TradeChart.tsx` (not exercised in this check). |
| 5 | Pulse: "One composite score per symbol, blending momentum, RSI and news sentiment" | DIFFERENT from the app: `lib/pulse.ts` builds the score from day momentum (62.5%) and RSI(14) (37.5%) only. `PULSE_BASIS` says "News is not part of the score because no news source is connected", and `lib/news.ts` has `NEWS_SOURCE = { connected: false }`. |
| 6 | "Pulse blends momentum, RSI and news sentiment into a single score, so you're not tab-switching between a charting app, a news feed and an options screen" | Same as 5 (no news in the score, no news feed in the app). |
| 7 | Options: "Full options chain with strikes, OI, IV and expiries for indices and stocks" | Live from Upstox when it answers, otherwise a chain labelled "Simulated". Underlyings are the five indices and a short list of stocks in `lib/fno/lots.ts`, not every F&O stock. "Full" is wider than what is offered. |
| 8 | FII/DII: "Daily, weekly and monthly foreign and domestic institutional net flows" | `lib/fiidii/rollup.ts` has daily, weekly and monthly views of the days stored; a day with no figures is shown as missing, never estimated. |
| 9 | "FII/DII flow data sits right next to your charts — most retail platforms bury this two clicks deep, if they show it at all" | FII/DII has its own page (`app/app/fiidii`); it was not found on the chart screens. The comparison with other platforms is not backed. |
| 10 | Alerts: "Set price targets and get notified the moment a symbol crosses them" | Alerts are checked only while Zestoxx is open on the device (the app's own text: "Alerts work only while Zestoxx is open on this device", asserted in `lib/alerts/alerts.test.ts`). There is no push or background notification, so "notified the moment" overstates it. |
| 11 | Portfolio: "Practice with virtual capital before you ever risk real money" | Virtual capital: yes. |
| 12 | "Zero real risk — Every trade runs on virtual capital. Learn how markets actually move before you commit real money anywhere." | Virtual capital: yes. "Learn how markets actually move" implies a learning result; fills are simulated and prices may be delayed. |
| 13 | "Built for learning, not gimmicks" | A description of intent. |
| 14 | "Free, because it's practice. No brokerage, no account minimums, no real money" and "₹0 Account opening", "₹0 Every trade, always" | No fee is charged. The app also shows an estimate of charges on paper trades, which could be mistaken for a fee; "always" is a promise about the future. |
| 15 | "₹10L Starting virtual capital" | `STARTING_CASH = 1_000_000` (`lib/guest.ts`). |
| 16 | "No KYC, no waiting period — jump straight into the terminal" | True today (guest accounts by cookie, no sign-up). It will stop being true when sign-in is added. |
| 17 | Footer: "Prices come from Upstox (NSE) and CoinGecko (crypto) and may be delayed. Orders are paper trades." | Matches `lib/upstox*.ts` and `app/api/market-data`. |
| 18 | Footer: "Option chains that Upstox cannot supply are shown as examples and labelled 'Simulated'." | Matches the chain's `source` label. |
| 19 | Footer: "not a registered stockbroker, investment advisor, or exchange member … Nothing here is investment advice" | A statement of legal status. Not something the app can check; for the lawyer. |
| 20 | Menu and footer items "Signup, About, Products, Pricing, Support, Careers, Blog, Help center, Contact us, Status" | Only "Signup" does anything (it opens the app); the others are plain text with no page behind them. They suggest pages that do not exist. |
| 21 | The example card's other figures: "PULSE 72 Bullish", RELIANCE +1.2%, NIFTY50 -0.4%, BTC +3.8%, "FII Net -₹1,771 Cr", "DII Net +₹871 Cr", the line chart | Made-up. This branch puts them under the "Example, not real data" chip, but "72 Bullish" and the FII/DII figures could still be read as market data; wording left for you to decide. |
