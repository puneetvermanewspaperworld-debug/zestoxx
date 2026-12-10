import type { TBar } from "./indicators";
import type { Frame } from "./frames";
import { istDay } from "./pivots";
import { latestSessionDate } from "../market-calendar";

/**
 * How current the bars are, in words, and whether the latest bar is still forming. Data that is not current is never labelled live: with the market shut it
 * is "Last session" (a weekend, a holiday, after the close), and with the market open but no new bar for a while it is "Delayed".
 */
export interface MarketNow {
  open: boolean;
  /** "Market Open", "Market Closed", "Closed — Diwali" ... as the app's own calendar words it */
  label: string;
}

export type FreshState = "live" | "delayed" | "last-session" | "none";

export interface Freshness {
  state: FreshState;
  label: string;
  detail: string;
  /** true when the latest bar is the one in progress: it is not a close, and no close-based reading uses it */
  forming: boolean;
}

/** Slack on top of two bar lengths before a market-open feed is called delayed: the feed's own lag in handing over a finished bar. */
const LAG_MS = 120_000;

export const fmtDay = (date: string): string => {
  const [y, m, d] = date.split("-").map(Number);
  return `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`;
};

export const fmtClock = (ms: number): string => {
  const d = new Date(ms + 19_800_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};

export function freshness(bars: readonly TBar[], frame: Frame, now: number, market: MarketNow): Freshness {
  if (bars.length === 0) return { state: "none", label: "No data", detail: "There are no candles for this symbol and time frame.", forming: false };
  const last = bars[bars.length - 1];
  const lastDay = istDay(last.t);
  const today = istDay(now);
  const barMs = frame.barSeconds ? frame.barSeconds * 1000 : 0;

  if (!market.open) {
    // after the bell the day's own daily bar comes a little later than the close (lib/chart/sessionBar.ts): until it is in, say so
    const session = latestSessionDate(new Date(now));
    const waiting = !frame.barSeconds && lastDay < session ? ` The bar for ${fmtDay(session)} is not in yet.` : "";
    return {
      state: "last-session",
      label: "Last session",
      detail: `${market.label}. These are the candles up to ${frame.barSeconds ? `${fmtClock(last.t + barMs)} on ` : ""}${fmtDay(lastDay)}, not live prices.${waiting}`,
      forming: false,
    };
  }
  if (barMs > 0) {
    const forming = now >= last.t && now < last.t + barMs;
    if (now - (last.t + barMs) > 2 * barMs + LAG_MS) {
      return { state: "delayed", label: "Delayed", detail: `The latest bar is from ${lastDay === today ? "" : `${fmtDay(lastDay)}, `}${fmtClock(last.t)}: newer candles have not arrived.`, forming: false };
    }
    return { state: "live", label: "Live", detail: forming ? `The bar from ${fmtClock(last.t)} is still forming.` : `Latest bar: ${fmtClock(last.t)}.`, forming };
  }
  // a daily bar: the one for today is the one in progress
  if (lastDay === today) return { state: "live", label: "Live", detail: "Today's bar is still forming.", forming: true };
  return { state: "delayed", label: "Delayed", detail: `The latest daily bar is from ${fmtDay(lastDay)}: today's has not arrived.`, forming: false };
}
