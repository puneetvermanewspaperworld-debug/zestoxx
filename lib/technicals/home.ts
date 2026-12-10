import { infoFor, isChartableId } from "@/lib/dynamic-symbols";

/** The three indices offered before anything is typed: the symbols the app charts on its own. */
export const QUICK: readonly { symbol: string; label: string }[] = [
  { symbol: "NIFTY50", label: "NIFTY 50" },
  { symbol: "BANKNIFTY", label: "BANK NIFTY" },
  { symbol: "SENSEX", label: "SENSEX" },
];

/** The address of a symbol's Technicals (an index id has a space in it: "IDX NIFTY IT"). */
export const technicalsPath = (symbol: string): string => `/app/technicals/${encodeURIComponent(symbol)}`;

/** What is shown for a symbol: its short name, without the "IDX " an index id carries. */
export const shortName = (symbol: string): string => symbol.replace(/^IDX /, "");

export interface Choice {
  symbol: string;
  name: string;
}

/**
 * The symbols of the watchlist that Technicals can read: those that can open a chart, except crypto, which has no exchange candles to work from. Each once,
 * in the watchlist's own order. Nothing is added to it.
 */
export function watchlistChoices(watchlist: readonly string[]): Choice[] {
  const seen = new Set<string>();
  const out: Choice[] = [];
  for (const id of watchlist) {
    if (seen.has(id) || !isChartableId(id)) continue;
    const info = infoFor(id);
    if (info.type === "crypto") continue;
    seen.add(id);
    out.push({ symbol: id, name: info.name });
  }
  return out;
}
