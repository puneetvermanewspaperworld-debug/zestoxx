import { CONTRACT_RANGES, type RangeId, type Selection } from "./intervals";

/**
 * The chart of an option contract (the "View chart" of a strike in the option chain): which feed it uses, and what is shown when there are no
 * candles. Pure: no network, no chart. A contract's candles are the exchange's own, as the candle feed gives them for its instrument key (one-minute
 * to hourly, and daily), starting the day it was listed; an expired contract has no key in the option chain any more, and so no chart. Nothing is made up.
 */

/** An instrument key of a derivative contract (NSE F&O, BSE F&O, MCX): the same shape the option-candle and option-quote routes accept. */
export const CONTRACT_KEY = /^(NSE_FO|BSE_FO|MCX_FO)\|\d{1,10}$/;
export const isContractKey = (v: unknown): v is string => typeof v === "string" && CONTRACT_KEY.test(v);

/** The view a contract's chart opens on: today's session in five-minute candles. */
export const CONTRACT_DEFAULT: Selection = { interval: "5m", range: "1D" };

export const contractRanges = (): RangeId[] => CONTRACT_RANGES;

export const OI_NOTE = "Open interest is the exchange's own, as the feed gives it for each candle.";
export const NO_OI = "Requires open interest";
export const NO_CANDLES = "No candles are available for this contract right now. The exchange may not have traded it yet, or the candle feed did not answer.";
export const CONTRACT_CHART_NOTE = "Candles start the day the contract was listed. A contract that trades rarely has gaps: a quiet minute has no candle, and none is drawn for it.";

export type ContractView = "loading" | "chart" | "fallback";

/**
 * What the contract's chart screen shows, from what the feed answered for the opening view (5-minute candles, today). Candles: the full chart. Still loading with
 * nothing yet: a quiet placeholder. The feed answered with nothing, or failed: the small line chart of the day's closes with a plain message (it says itself when
 * there is no trade to draw). Once the full chart is on screen it stays, whatever view is picked after (a view with no candles shows its own message).
 */
export function contractView(feed: { status: "idle" | "loading" | "ready" | "error"; barCount: number }, onOpeningView: boolean): ContractView {
  if (feed.barCount > 0) return "chart";
  if (feed.status === "loading" || feed.status === "idle") return "loading";
  return onOpeningView ? "fallback" : "chart";
}
