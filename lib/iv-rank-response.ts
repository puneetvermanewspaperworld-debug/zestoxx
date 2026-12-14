import { ivStatsFor, type IvHistoryReader } from "./iv-rank";

/**
 * What /api/iv-rank answers for an underlying: the IV percentile of its at-the-money IV over the stored days (see lib/iv-rank.ts), or the reason there
 * is none. "ok" only once at least 20 days are stored (after the days close to expiry are left out); until then the screen shows nothing.
 */
export type IvRankResponse =
  | { status: "ok"; percentile: number; rank: number; days: number; date: string; current: number; low: number; high: number }
  | { status: "not-enough-data"; days: number; needed: number }
  | { status: "unavailable" };

/** the symbols the history is stored under: the chain calls the Nifty 50 NIFTY50 where the exchange's option underlying is NIFTY */
export const ivSymbolOf = (underlying: string): string => (underlying === "NIFTY50" ? "NIFTY" : underlying);

export async function ivRankResponse(store: IvHistoryReader, underlying: string | null): Promise<IvRankResponse> {
  if (!underlying || !/^[A-Z0-9&-]{1,20}$/.test(underlying)) return { status: "unavailable" };
  try {
    const s = await ivStatsFor(store, ivSymbolOf(underlying));
    if (s.status !== "ok") return { status: "not-enough-data", days: s.days, needed: s.needed };
    return { status: "ok", percentile: s.percentile, rank: s.rank, days: s.days, date: s.date, current: s.current, low: s.low, high: s.high };
  } catch {
    return { status: "unavailable" };
  }
}
