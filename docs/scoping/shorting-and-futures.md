# Scoping: option writing, futures, and share short selling in paper trading

Written 30 Dec 2026. **Docs only: no code changed, no database touched.** I am not a lawyer or a financial advisor: the rules below are summarised from the sources listed at the end, they change often (two of them changed in the last 14 months), and none of this is advice. Wherever a source disagreed with another or I could not reach the primary circular, the item is marked **[verify]**.

## 1. Short answer

- All three are possible. They share one hard piece: **a position that can be negative, with money set aside against it** (margin) that has to be re-judged every day. Today the paper engine has neither (no negative holdings, no leverage: `lib/order-check.ts`, `fundsError`).
- The smallest useful first step is **selling (writing) index options and buying them back**, with the margin figure **taken from Upstox's own margin calculator at the time of the order** and kept fixed, settled at expiry. About **20 coding hours and 3 gate runs**.
- Futures come second (they add daily mark-to-market, which is the first genuinely new rule). Share short selling comes last: it is intraday-only in practice, needs the forced close at about 15:20, and the rules about delivery short-selling are the least clear **[verify]**.
- The margin will always be **approximate**. Say so on every screen that shows it (section 6).

## 2. What exists today (facts from the code)

| Thing | Where | Today |
|---|---|---|
| Holdings | `Holding` (schema), the portfolio blob, `components/ZestoxxProvider.tsx` | `qty` is a Float but every rule assumes `qty >= 0`: a sale of more than held is refused ("short selling isn't supported yet": `lib/order-check.ts`, `lib/stops.ts` `oversellError`, `OptionScreen`, `OrderScreen`, `lib/sell-shortcut.ts`) |
| Cash | the blob | `cash` only: a buy debits quantity x price, a sell credits it. No margin, no leverage, no interest |
| Option contracts | `lib/contract.ts`, `OptionScreen`, `tradeContract` | Buy and sell-what-you-hold, in lots, at the live premium; marks every 30 s (10 s with an open order) from `/api/option-marks` |
| Stop-loss / target / GTT | `lib/stops.ts`, `lib/gtt.ts`, the provider | Sales of what is held (share or contract); the 2 s watcher |
| Upstox margin | `fetchShortMargin` in `lib/upstox.ts`, `/api/margin`, `lib/useShortMargin.ts` | Shows **Upstox's own figure** for a sale that would be a short ("Job 4"); never used to block or move any money |
| Futures data | Job C (`docs/futures-card/findings.md`, branch `futures-card`) | The master has the three monthly futures for NIFTY and BANKNIFTY (lots 65 and 30); the full quote gives price, previous close (`net_change`), OI; view only |
| Charges estimate | `lib/journal-charges.ts` | An estimate of brokerage and taxes for the journal; not used by the engine |
| Persistence | `Holding`, `Order` tables; the guest blob (`/api/portfolio`) | The server trusts the client's cash and holdings (known, in `docs/security/review.md`); a rule enforced only in the browser is a convenience, not a guarantee |

## 3. What each feature needs

### 3a. Option writing (selling a call or put you do not hold)

**Upstox data.** Premium (live: already have), the instrument key (have), **margin required for the sale: `/v2/charges/margin` via `fetchShortMargin`** (already built, budget family "margin"). Expiry settlement price: the index's close on expiry day (daily candle, already read for other screens). Nothing else is needed for index options.

**Rules (sources in section 8).**
- *Premium and margin.* The writer receives the premium and must keep margin (SPAN + exposure, which the exchange publishes and brokers recompute) with the broker for as long as the position is open. Margin is "blocked" when the order is placed and "released" when the position is closed or expires. Since the peak-margin rules (Dec 2020 to Sep 2021) the broker must collect the margin **before** the trade and is penalised for shortfalls caught in intraday snapshots (Groww, Moneylife, Zerodha).
- *Expiry-day extra margin.* An additional **2% extreme loss margin** on short index options on expiry day, from 20 Nov 2024 (NSE circular, Zerodha explainer). Calendar-spread margin benefit removed on expiry day for index derivatives from 10 Feb 2025 (NCL/CMPT/66047) and for single-stock derivatives from **4 or 5 May 2026 [verify: ICICI says 4 May, Zerodha/Fyers/Groww say 5 May]**.
- *Settlement.* Index options are cash-settled and European (exercise only at expiry) **[verify against the current NSE contract specification]**. **Stock** options and futures are **physically settled** (mandatory for all stock derivatives from the Oct 2019 expiry): a writer of an in-the-money stock option owes shares (or must receive them). Brokers square off such positions before expiry (Upstox: after 12:00 on expiry day unless the client consented to physical settlement, and up to three OTM strikes that could turn ITM). **Phase 1 should therefore be index options only.**
- *Forced closing and shortfall.* If the account falls below the margin required, the broker issues a margin call and, if funds are not added, squares the position off (Upstox help). Penalties for shortfall are passed on to the client by Upstox since 1 May 2021; exact percentages are broker-specific (Zerodha publishes a tier table, lowest 0.5% of the shortfall) and I could not find Upstox's **[verify]**. The paper version needs its own rule, written down and shown to the user (section 7, decision 3).

**Code touchpoints.** `lib/order-check.ts` (a sale beyond holdings becomes legal for contracts that allow writing), `lib/stops.ts` (`oversellError`, reservations: a buy-to-close is the mirror of a sale), `components/action/OptionScreen.tsx` (the Sell screen: today refuses; would show the Upstox margin line as the amount blocked, with a confirm), `ZestoxxProvider.tsx` (`tradeContract`, `placeExit`, the 2 s watcher: stops on a short are *buy* triggers, "above" for a stop-loss), Portfolio rows (negative qty, margin column, P&L sign), `lib/journal-charges.ts` (charges on sell-first trades), exits (the new Stop-loss / Target / GTT on option positions are sales of what is held: they need a buy-to-close twin), expiry settlement (a new job at app open: any contract past expiry is settled at the index close, cash moved, margin released).

**DB changes (SQL for you to apply; none applied here).** `Holding`: `qty` already Float, allow negative; add `marginBlocked Float?` and `openedAtMs Float?`. `Order`: add `intent String?` ("open_short" / "close_short") and `marginAtOrder Float?`. The blob needs the same fields. A `Settlement` table is optional (one row per contract expiry settled, for the journal). All additive and nullable, so a deploy before the migration keeps working if the code treats missing columns as "no margin".

### 3b. Futures (index and stock)

**Upstox data.** All proven in Job C: master (FUT rows, lot size, expiry), full quote (`last_price`, `net_change`, `oi`), spot, previous-day OI from the daily candle. **Margin: `/v2/charges/margin` also works for futures** (same endpoint, instrument key) **[verify with one live call before building]**. Settlement price at expiry (index futures cash-settled at the index close; stock futures physically settled).

**Rules.** Futures are **marked to market every day**: the day's gain or loss is paid or received in cash at the day's end (daily settlement) and the margin is re-computed **[verify the exact settlement price definition: the Oct 2026 SEBI circular reviews the closing auction and changes the derivatives settlement methodology; I could not read it in full]**. Margin is blocked at order and released at square-off or expiry; calendar-spread benefit exists but is removed on expiry day (above). Stock futures are physically settled (above).

**What is new compared with 3a.** (1) a **daily MTM cash flow** with its own rule for the first day (entry price, not the previous close) and for a day the app was never opened (replay from the daily candles: possible, but then "daily" settlement becomes "settled on your next visit"); (2) lots and expiry rolls (three expiries); (3) **no premium**: a futures position has no up-front debit, only margin, so the cash model has to separate *cash* from *margin blocked* for the first time; (4) a futures screen to trade from (none exists: the Job C card is view-only). Touchpoints: everything in 3a plus a new `FuturesScreen`, an MTM job, journal handling of daily cash flows, `lib/contract.ts` ids for futures (a new id kind), the option-marks route generalised to futures keys.

**DB.** 3a's plus `Holding.lastSettlePrice Float?` (the price the day's MTM was last taken at) and a `CashFlow` log (date, symbol, amount, kind) so the daily MTM is auditable. Additive.

### 3c. Share short selling

**What is allowed.** Intraday short selling in the cash market (sell first, buy back the same day) is permitted for retail through brokers' MIS products, margin-based (Angel One, Groww). **Delivery short selling** is described two ways by the sources (one says it is banned and you need SLB, another says it is allowed only against borrowed shares, naked is prohibited) **[verify with SEBI/NSE]**: for the paper engine the safe rule is **intraday only, closed automatically before the close**, because a position left open would become a short delivery, which the exchange handles by a buying-in auction (valuation debit, a penalty of about 0.05% of it plus GST per Zerodha, close-out at the higher of the highest price from trade day to auction day or 20% above the auction-day close per Craytheon **[verify]**).

**Upstox data.** Price and margin (`fetchShortMargin` already exists for shares: Job 4). Auto square-off time is broker policy (commonly around 15:15 to 15:25 **[verify Upstox's time]**).

**Code touchpoints.** As 3a for shares: `OrderScreen` (the Sell on a symbol not held), `order-check`, GTT/stop reservations, a **forced close job** at a fixed time while the app is open and, if the app was closed, at the next visit at the **last traded price of that day** (daily candle close) with a clear "closed automatically" order in the log. `SYMBOL_MAP` shares only (no ETFs/indices; indices are view-only: Job E).

**DB.** As 3a. Plus `Order.reason = "auto square-off"` (the column exists).

## 4. The cross-cutting engine (built once, used by all three)

1. **Signed positions.** `qty < 0` means short; `avgPrice` is the average sell price. Every consumer of `qty` has to be audited (Portfolio, analytics, journal, charts' average line, watchlist badges, privacy masks). This is the widest part of the change: a grep for `holdings[` finds the places; the gate's e2e suite is the net.
2. **A margin ledger.** `cash` (free), `marginBlocked` (sum over positions), `equity = cash + marginBlocked + unrealised P&L`. Orders check `free cash >= margin needed`, not price x qty.
3. **Daily MTM** (futures; and for a short option a daily re-mark of unrealised P&L only: option premium is not settled daily).
4. **Expiry settlement** at the app's open and, while open, at 15:30 on expiry day.
5. **Forced closing and shortfall rule** (decision 3), checked by the same 2 s watcher while the app is open, and by catch-up at the next visit using the candles (for shares and futures: the candle feed is keyed by instrument key; for options it is not read today, which is a limit of the Job D contract exits too).
6. **Charges.** The journal's estimate would have to be applied to sell-first trades consistently.

## 5. Where the paper approximation breaks

- **Margin is point-in-time.** Upstox's calculator gives the SPAN + exposure for *that* order at *that* minute. Real margin moves all day (volatility, expiry-day ELM, spread benefits). The paper version freezes the figure at entry, so a real account could be margin-called when the paper one is not, or the reverse.
- **No intraday peak-margin snapshots**, no shortfall penalties unless we invent a rule, and **no broker-specific squaring-off times**.
- **A closed app cannot act.** Forced closing, daily MTM and expiry settlement all happen at the *next visit*, from candles. A short that blew through its margin on Tuesday is closed on Thursday at Tuesday's price. The screens must say "checked only while Zestoxx is open".
- **Client-authoritative state**: cash and positions are sent from the browser (security review). A user can edit their own paper money; that is acceptable for a paper product but a leaderboard would need the engine server-side (a different, much larger project).
- **Lot-size and contract changes** by the exchange are not modelled.

## 6. Phased plan

| Phase | What | Coding hours | Gate runs | Smallest useful? |
|---|---|---|---|---|
| 0 | Decisions below; one live check of `/v2/charges/margin` for a future and an index option | 1 | 0 | |
| 1 | **Index option writing**: signed contract positions, Upstox margin blocked at entry (fixed), buy-to-close, exits (buy-side stop/target/GTT), expiry settlement at the index close, Portfolio/journal/privacy, migration SQL, tests, screenshots | 18 to 22 | 3 (one per fix round) | **Yes** |
| 2 | Index futures: futures screen, margin from Upstox, daily MTM with the `CashFlow` log, lots/expiry, roll | 14 to 18 | 2 | |
| 3 | Share intraday short selling: forced close, the order screen, charges | 8 to 10 | 2 | |
| 4 | Stock options and stock futures (physical settlement: refuse to hold into the last day, or settle in shares) | 12 to 16 | 2 | only if wanted |

A gate run is about 1.3 to 1.6 hours of wall-clock on this machine, unattended.

## 7. Decisions needed from you

1. Index options only for the first release (my recommendation), or stock options too (physical-settlement rules)?
2. Margin source: Upstox's calculator at entry, fixed (recommended), or an own rule such as "premium + 15% of the contract value" (simpler, visibly fake)?
3. Shortfall rule: auto-close the whole position when equity falls below 100% of the blocked margin, below 50%, or only warn? (Real brokers vary; I could not find Upstox's number.)
4. Is it acceptable that checks happen only while the app is open, with catch-up at the next visit?
5. Show real-looking charges on sell-first trades (the journal estimate), or leave charges out of the paper engine as today?
6. Wording: the app must never present paper margin as what a broker would require. Suggested line on every short screen: "Paper margin: an estimate from Upstox's calculator at the time of the order. A broker's real requirement changes during the day. Educational only, not advice."

## 8. Sources (all fetched through search on 30 Dec 2026; summaries, not the circular text)

- Peak margin phases and penalties: [Groww](https://groww.in/blog/peak-margin), [Moneylife](https://moneylife.in/article/explainer-how-sebis-new-peak-margin-norms-impact-traders-from-1st-september/64993.html), [Zerodha](https://zerodha.com/z-connect/?p=276012). Broker blogs, not SEBI's text **[verify]**.
- Additional 2% ELM on short index options on expiry day (from 20 Nov 2024) and calendar-spread benefit removal: [NSE Clearing NCL/CMPT/66047](https://nsearchives.nseindia.com/content/circulars/CMPT66047.pdf), [Zerodha explainer](https://zerodha.com/z-connect/business-updates/sebis-new-rules-for-index-derivatives-heres-whats-changing); single-stock extension from May 2026 (SEBI circular of 5 Feb 2026): [Zerodha](https://zerodha.com/z-connect/updates/removal-of-calendar-spread-margin-benefit-for-single-stock-derivatives-on-expiry-day-from-may-5-2026), [ICICI Direct](https://www.icicidirect.com/ilearn/futures-and-options/articles/removal-of-calendar-spread-margin-benefit-for-single-stock-derivatives-on-expiry).
- Physical settlement of stock derivatives (SEBI circular 11 Apr 2018, mandatory from Oct 2019 expiry): [Upstox](https://upstox.com/announcements/margins/physical-settlement-of-stock-derivatives/), [NSE](https://nsearchives.nseindia.com/content/circulars/INSP47293.pdf). SEBI Oct 2026 circular on the closing auction and settlement methodology: [SEBI](https://www.sebi.gov.in/sebi_data/attachdocs/oct-2026/1792079571420.pdf) (only partly read).
- Margin shortfall, squaring off, expiry-day squaring off at Upstox: [Upstox help: margin shortfall](https://help.upstox.com/support/solutions/articles/254114-what-should-i-do-to-avoid-margin-shortfall-penalties-), [margin call](https://help.upstox.com/support/solutions/articles/250965-what-will-happen-if-i-don-t-cover-the-margin-call-), [physical settlement](https://help.upstox.com/support/solutions/articles/251859-physical-settlement-on-all-stock-derivatives). Zerodha's penalty table: [Zerodha](https://support.zerodha.com/category/trading-and-markets/margins/margin-reporting-and-margin-penalty/articles/margin-shortfall-instances).
- Short delivery and auctions: [Zerodha](https://zerodha.com/z-connect/blog/view/consequences-of-short-delivery-nse-bse), [Fyers](https://support.fyers.in/portal/en/kb/articles/what-penalties-does-a-seller-face-for-short-delivery-of-shares), [NSE](https://www.nseindia.com/static/products-services/equity-market-shortages-handling); delivery short selling and SLB: [IIFL](https://indiainfoline.com/knowledge-center/online-share-trading/can-i-short-sell-in-delivery-trading) (the two sources disagree: **[verify]**).
- Not found: the daily MTM rule text, the index-option exercise style, the current Upstox auto square-off time. These need the NSE Clearing circulars / contract specifications.
