/**
 * IV rank and IV percentile over the stored days (table IvDay, see lib/iv-history.ts). Not shown anywhere in the app yet.
 *
 *   IV rank       where today's IV sits between the lowest and the highest IV in the window: (current - low) / (high - low), in per cent.
 *                 When every day in the window has the same IV there is no range to place it in, and the rank is 0.
 *   IV percentile the share of the window's other days whose IV was lower than today's, in per cent (a day with the same IV does not count).
 *
 * The window is the most recent stored days (252 by default, about a trading year); the latest of them is "today". Days whose option expiry was fewer
 * than 5 days away are left out by default (see `minDte`): an option close to expiry has almost no time value left, so its IV jumps about and would
 * distort the high, the low and the percentile. Until at least 20 days are left the answer is "not enough data": a rank over a handful of days says
 * nothing. Days are the days that were really stored: a day with no figure is not in the window and nothing stands in for it.
 */

/** the fewest stored days a rank or a percentile is worked out from */
export const MIN_DAYS = 20;
/** about a trading year */
export const DEFAULT_WINDOW = 252;
/** days with fewer days than this between the day and its option expiry are left out; a day exactly this far from expiry is kept */
export const DEFAULT_MIN_DTE = 5;

export interface IvPoint {
  /** YYYY-MM-DD */
  date: string;
  iv: number;
  /** the option expiry the IV is of, when there is one (the VIX has none) */
  expiry?: string | null;
}

export type IvStats =
  | { status: "ok"; date: string; current: number; low: number; high: number; days: number; /** 0 to 100 */ rank: number; /** 0 to 100 */ percentile: number }
  | { status: "not-enough-data"; days: number; needed: number };

export interface IvStatsOptions {
  /** how many of the most recent stored days to look at; default 252 */
  window?: number;
  /**
   * leave out days whose option expiry was fewer than this many days after the day (default 5; 0 keeps every day). A day exactly `minDte` days from its
   * expiry is kept. Days with no expiry (the VIX) are always kept.
   */
  minDte?: number;
}

const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

/** IV rank and IV percentile of the latest point among the points given (in any order), or "not enough data". */
export function ivStats(points: IvPoint[], opts: IvStatsOptions = {}): IvStats {
  const window = Math.max(1, Math.floor(opts.window ?? DEFAULT_WINDOW));
  const minDte = opts.minDte ?? DEFAULT_MIN_DTE;
  const usable = points
    .filter((p) => Number.isFinite(p.iv) && p.iv > 0 && /^\d{4}-\d{2}-\d{2}$/.test(p.date))
    .filter((p) => minDte <= 0 || !p.expiry || dayNumber(p.expiry) - dayNumber(p.date) >= minDte);
  // one point per day (the last one given wins), oldest first
  const byDate = new Map<string, IvPoint>();
  for (const p of usable) byDate.set(p.date, p);
  const days = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(-window);
  if (days.length < MIN_DAYS) return { status: "not-enough-data", days: days.length, needed: MIN_DAYS };

  const latest = days[days.length - 1];
  const values = days.map((d) => d.iv);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const others = days.slice(0, -1);
  return {
    status: "ok",
    date: latest.date,
    current: latest.iv,
    low,
    high,
    days: days.length,
    rank: high > low ? ((latest.iv - low) / (high - low)) * 100 : 0,
    percentile: (others.filter((d) => d.iv < latest.iv).length / others.length) * 100,
  };
}

/** What the reader needs from the store. */
export interface IvHistoryReader {
  /** the stored days of a symbol, newest first, at most `limit` */
  history(symbol: string, limit: number): Promise<IvPoint[]>;
}

/** IV rank and percentile of a symbol from what is stored for it. */
export async function ivStatsFor(store: IvHistoryReader, symbol: string, opts: IvStatsOptions = {}): Promise<IvStats> {
  const window = Math.max(1, Math.floor(opts.window ?? DEFAULT_WINDOW));
  // twice the window: the days left out for being near their expiry are about one in five, and the window is counted after they are gone
  return ivStats(await store.history(symbol, (opts.minDte ?? DEFAULT_MIN_DTE) > 0 ? window * 2 : window), opts);
}
