import type { InstrumentKind } from "./watchlists";

/**
 * How a search query is matched to an instrument, and how the matches are ordered. Pure, so it is tested without a feed.
 *
 * A query matches when, in order of how good the match is:
 *   0  it is the symbol
 *   1  the symbol starts with it
 *   2  the symbol contains it
 *   3  the name, or an alias of it, starts with it
 *   4  the name, or an alias of it, contains it
 *   5  every word of it starts a word of the name, symbol or an alias, after the exchange's own shorthand is read ("midcap" is "mid", "nxt" is "next")
 * Matches of equal quality are ordered indices first, then stocks, then ETFs (an ETF's name often contains the index it tracks, and the index is what
 * was meant), then names with F&O, then shorter symbols.
 */

/** the other names people use for an instrument, by its id: the exchange's own symbol and name for it are not what they type */
export const ALIASES: Readonly<Record<string, readonly string[]>> = {
  NIFTY50: ["nifty fifty", "nifty 50 index", "nifty index"],
  BANKNIFTY: ["bank nifty", "nifty bank index"],
  SENSEX: ["bse sensex", "sensex 30", "sensex index", "bombay sensex"],
  "IDX MIDCPNIFTY": ["midcap select", "midcap nifty", "nifty midcap select"],
  "IDX NIFTYNXT50": ["nifty next 50", "next 50", "nifty junior", "next fifty"],
  "IDX FINNIFTY": ["fin nifty", "nifty financial services", "nifty financial"],
  "IDX NIFTY PVT BANK": ["nifty private bank", "private bank nifty"],
  "IDX NIFTY PSU BANK": ["nifty public sector bank", "psu bank nifty"],
  "IDX INDIA VIX": ["vix", "volatility index", "india volatility index"],
};

/** shorthand the exchange uses in names, read the way people say it */
const WORD_FORMS: Readonly<Record<string, string>> = { midcap: "mid", smallcap: "small", largecap: "large", nxt: "next", pvt: "private", fin: "financial", finsrv: "financial", srv: "services", svcs: "services", hlth: "health", infra: "infrastructure" };

/** lower case, "&" as "and", everything that is not a letter or digit as one space */
export const normalize = (s: string): string =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const wordsOf = (s: string): string[] => normalize(s).split(" ").filter(Boolean).map((w) => WORD_FORMS[w] ?? w);

export interface Candidate {
  symbol: string;
  name: string;
  kind: InstrumentKind;
  fno: boolean;
  /** the text the symbol is matched on: the symbol, without the "IDX " an index id carries */
  hay: string;
}

/** The quality of the match, 0 (best) to 5, or -1 for none. */
export function matchRank(query: string, c: Pick<Candidate, "symbol" | "name" | "hay">): number {
  const q = normalize(query);
  if (!q) return -1;
  const sym = normalize(c.hay);
  if (sym === q) return 0;
  if (sym.startsWith(q)) return 1;
  if (sym.includes(q)) return 2;
  const names = [normalize(c.name), ...(ALIASES[c.symbol] ?? []).map(normalize)];
  if (names.some((n) => n.startsWith(q))) return 3;
  if (names.some((n) => n.includes(q))) return 4;
  const qWords = wordsOf(query);
  const hayWords = [...names, sym].flatMap(wordsOf);
  return qWords.length > 0 && qWords.every((w) => hayWords.some((h) => h.startsWith(w))) ? 5 : -1;
}

const KIND_ORDER: Record<InstrumentKind, number> = { index: 0, equity: 1, etf: 2 };

/** Candidates that match, best first (see the top of this file for the order). */
export function rankMatches<T extends Candidate>(query: string, all: Iterable<T>): T[] {
  const scored: { c: T; rank: number }[] = [];
  for (const c of all) {
    const rank = matchRank(query, c);
    if (rank >= 0) scored.push({ c, rank });
  }
  scored.sort((a, b) => a.rank - b.rank || KIND_ORDER[a.c.kind] - KIND_ORDER[b.c.kind] || Number(b.c.fno) - Number(a.c.fno) || a.c.symbol.length - b.c.symbol.length);
  return scored.map((x) => x.c);
}
