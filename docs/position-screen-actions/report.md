# Position screens: View chart, Stop-loss / Target / GTT on option positions, tabs in the address, tab swipe

Branch `position-screen-actions` (cut from main `99455ba`). Screenshots: `docs/position-screen-actions/after/` (360 and 390 wide; light, dark, colour-blind): the option position screen on Stop-loss with a pair, on Exit with the GTT row open, the GTT screen on a contract, the contract chart with its new button, and Portfolio on Positions.

## 1. "Chart" is now "View chart"

Every link to a chart on a position or ticket screen says "View chart": the option position screen, the share position screen, and the title of the contract chart screen while it loads. The other places that say "Chart" are tabs of the chart or Trade page itself, not links to it, so they are left alone. The contract chart area is checked by a test: the canvas is on screen, taller than 200 px, and has painted candles (not one colour).

## 2. Stop-loss, Target and GTT on an option position

- The option position screen now has `Exit | Add | Stop-loss | Target` (the strip a share's position screen has), an optional pair (a target with a stop-loss, or the reverse; when one sells the other is cancelled), the "set aside" line, the line of exits already placed, and a **GTT** row under More options.
- A contract has no share price, so the trigger is the **premium**. The quantity is in **lots**; the order is saved as lots x lot size, so it is always whole lots. The checks are the share ones (`stopError`, `targetError`: trigger on the right side of the premium, not too close, not more than held less what is already set aside).
- The engine accepted only share symbols for stop-loss, target and GTT. It now also accepts an option contract's id (`isContractId` in `lib/contract.ts`). The 2-second trigger watcher was already generic on the order's symbol and the premium of a held contract is already read (every 30 s). While an order waits on a contract the premium is read every **10 s** instead, and a contract with an order is read even after the holding is gone, so a waiting order is not left with a stale price.
- **Simulated, checked only while Zestoxx is open.** For shares the app also reads the candles since the order was placed when it is opened again. That catch-up is **not** done for contracts (the candle feed is keyed by share symbol), so a move made while the app was shut is not caught up. The screens say so in plain words (result screen, the GTT screen, the Stop-loss form).
- GTT on a contract is a **sale** only (it sells what is held); buying on a trigger is not offered for contracts. Its lots come from the option chain's lot size. Editing or deleting one from the Orders list works as for shares.
- Not offered for contracts (decided, to keep the first version small and honest): a stop-loss **limit** price and a **trailing** stop-loss (both exist for shares), and price **alerts** (a contract has no price feed to watch).
- Also reachable from the contract chart screen: a **Stop-loss · Target** button in the bottom bar (disabled, with the "you don't hold this contract" reason, until a lot is held) opens the position screen on Stop-loss.
- Portfolio rows of a contract now show its exits under the row, as a share's do (they were hidden for contracts because there were none).
- Address: `act=option&...&side=sell&p=1&m=stoploss|target` opens the screen on that mode; `act=gtt&s=<contract id>` opens the GTT screen on a contract. An alert or a share ticket on a contract id still opens nothing.

## 3. The Portfolio and Orders tab survives refresh, Back and a shared link

Cause: both pages read `?tab=` once into local state and never wrote it back, so a reload of `/app/portfolio` after tapping Positions (address unchanged) opened Holdings. Now `lib/useUrlTab.ts` keeps the tab in the address (`replaceState`, no new history entry, other parameters kept) and follows the address when it changes (a link from another screen, Back). Tests: reload, shared link, unknown name falls back to the first tab, Back from a position screen returns to the same tab, Alerts still leads to its own page.

Note: Next.js's `useSearchParams` did **not** update after a plain `replaceState` in this version, so the page holds the tab itself and writes the address; a test first showed the tab not changing when I relied on the address alone.

## 4. Swipe between tabs

The Watchlist page's swipe (`useSwipePager`, `usePagerHeight`, the thresholds, the edge guard, the reduced-motion rule) moved unchanged into `components/phone/useSwipePager.ts`; the Watchlist page imports it (its own spec, `watchlist-page-swipe.spec.ts`, is the safety net) and `components/phone/SwipeArea.tsx` wraps it for Portfolio and Orders. A swipe sideways anywhere under the tab strip goes to the next or the previous tab; the area follows the finger; a mostly vertical drag is the page's scroll; a touch starting within 24 px of the screen's edge, on a field, or on something that scrolls sideways is not a swipe; taps still work; with reduced motion nothing follows the finger and the tab just changes. Tested at 360 and 390 wide.

**Tab names.** You named "Orderbook, Positions, Mutual Fund". The app's real tabs are **Portfolio: Holdings, Positions** and **Orders: Open, Executed, GTT, Baskets, SIPs (+ Alerts, which opens its own page)**. There is no Mutual Fund tab and no "Orderbook" tab (Open and Executed are the order book). The swipe goes through the tabs that exist, in the order they are shown. If you wanted something else, tell me.

## Open questions

- Should a contract's stop-loss get a limit price and a trailing option too? (Left out of the first version.)
- Should the contract GTT also allow a buy on a trigger? (Left out: a buy needs cash and margin rules for contracts.)
