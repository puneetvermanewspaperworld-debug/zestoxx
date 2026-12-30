import { classifyBuildup, type Buildup } from "./options";

/**
 * The futures card on the Buildup screen: what the index's futures say next to the spot. Everything here is plain arithmetic on figures the exchange feed
 * gives; a figure that is missing, zero or old is `null` and the card says "Unavailable". Nothing is estimated and nothing is made up.
 */

/** The indices the card is shown for (the ones whose three monthly futures the feed lists). */
export const FUTURES_UNDERLYINGS = ["NIFTY", "BANKNIFTY"] as const;
export type FuturesUnderlying = (typeof FUTURES_UNDERLYINGS)[number];
export const hasFuturesCard = (id: string): id is FuturesUnderlying => (FUTURES_UNDERLYINGS as readonly string[]).includes(id);

/** One month's contract as the server read it. Every figure may be missing. */
export interface FuturesMonth {
  expiry: string;
  /** last traded price */
  price: number | null;
  /** price minus the previous close, from the feed */
  change: number | null;
  /** open interest, in contracts' units (quantity) */
  oi: number | null;
  /** the exchange's time of the last trade, ms since the epoch */
  lastTradeAt: number | null;
}

export interface FuturesResponse {
  source: "live" | "unavailable";
  underlying?: FuturesUnderlying;
  /** the index's last price */
  spot?: number | null;
  /** the three months, nearest first */
  months?: FuturesMonth[];
  /** the near month's open interest at the previous session's close (daily candle), and the day that candle is for */
  prevOi?: number | null;
  prevOiDate?: string | null;
  /** when the server read the figures, ms since the epoch */
  at?: number;
  reason?: string;
}

/** The four buildup states from price and open interest against the previous close; no state when either is zero or missing. */
export function futuresBuildup(priceChange: number | null, oiChange: number | null): Buildup | null {
  if (priceChange == null || oiChange == null || !Number.isFinite(priceChange) || !Number.isFinite(oiChange)) return null;
  return classifyBuildup(priceChange, oiChange);
}

export interface Premium {
  /** futures price minus spot; negative is a discount */
  points: number;
  pct: number;
  discount: boolean;
}

export function premium(futuresPrice: number | null, spot: number | null): Premium | null {
  if (futuresPrice == null || spot == null || !(futuresPrice > 0) || !(spot > 0)) return null;
  const points = futuresPrice - spot;
  return { points, pct: (points / spot) * 100, discount: points < 0 };
}

/**
 * Rollover: the share of the open interest of all three months that already sits in the next two, (next + far) / (near + next + far) x 100. Null
 * unless all three figures are there and the total is above zero.
 */
export function rolloverPct(oi: (number | null)[]): number | null {
  if (oi.length !== 3 || oi.some((x) => x == null || !Number.isFinite(x) || (x as number) < 0)) return null;
  const [near, next, far] = oi as number[];
  const total = near + next + far;
  return total > 0 ? ((next + far) / total) * 100 : null;
}

/** Open interest change against the previous close, in the same unit as the open interest, and as a percentage of the previous figure. */
export function oiChange(oi: number | null, prevOi: number | null): { change: number; pct: number } | null {
  if (oi == null || prevOi == null || !(prevOi > 0) || !Number.isFinite(oi)) return null;
  return { change: oi - prevOi, pct: ((oi - prevOi) / prevOi) * 100 };
}

/** How old a last trade may be, while the market is open, before the card calls the figure unavailable. */
export const STALE_AFTER_MS = 10 * 60_000;

/**
 * Whether a figure read at `lastTradeAt` is too old to show. Market open: the last trade is more than STALE_AFTER_MS ago. Market closed: it is not from
 * the latest finished session (`sessionDay` is that session's date, "YYYY-MM-DD", and `dayOf` turns a time into its Indian date).
 */
export function isStale(lastTradeAt: number | null, now: number, open: boolean, sessionDay: string, dayOf: (ms: number) => string): boolean {
  if (lastTradeAt == null || !(lastTradeAt > 0)) return true;
  return open ? now - lastTradeAt > STALE_AFTER_MS : dayOf(lastTradeAt) !== sessionDay;
}

/** "Jan" for "2027-01-25". */
export const monthName = (expiry: string): string => new Date(`${expiry}T00:00:00Z`).toLocaleString("en-US", { month: "short", timeZone: "UTC" });

/** A short sentence per state, in plain words (the same meanings the Buildup page uses for options). */
export const FUTURES_BUILDUP_TEXT: Record<Buildup, string> = {
  "long-buildup": "Price is up and open interest is up.",
  "short-covering": "Price is up and open interest is down.",
  "short-buildup": "Price is down and open interest is up.",
  "long-unwinding": "Price is down and open interest is down.",
};

export const ROLLOVER_FORMULA = "Rollover % = (next month's OI + far month's OI) ÷ (near + next + far OI) × 100, from today's open interest.";
export const AVERAGE_ROLLOVER_NOTE = "A 3-month average needs each month's end-of-day open interest saved over time. Zestoxx does not store that yet.";
export const FUTURES_DISCLAIMER = "Educational data, not a recommendation.";
