import { fetchQuotesBatch, upstoxToken, type RawQuote } from "./upstox";
import { pricesFor } from "./price-cache";
import { equityMovers, getUniverse, memoized, type StockInfo, type Universe } from "./upstox-movers";
import { titleCase } from "./movers";
import { OPTION_UNDERLYINGS } from "./upstox";
import { rankMatches, type Candidate } from "./search-match";
import { spendUpstoxCall } from "./upstox-budget";
import { BudgetUsedError } from "./fresh";
import { pauseFor, pauseSeconds } from "./upstox-pause";
import type { PopularList, SearchResult, WatchRow } from "./watchlists";

/**
 * Prices for watchlists. Server-only. Everything resolves NSE trading symbols through the
 * public instrument master (see upstox-movers.ts) and prices them with bulk LTP calls, so
 * any NSE-listed symbol works — not just the handful the terminal charts.
 */

const ROWS = 30;
const NEAR_N = 25;
const WEEK_RANGE_TTL = 6 * 3_600_000; // daily candles only change once a day
const HISTORY_DAYS = 365;
// Kept low on purpose: a burst of ~200 parallel candle calls got an IP rate-limited by Upstox's
// edge (Cloudflare 1015, ~5 min Retry-After). A few in flight is plenty for a cached hourly job.
const HISTORY_CONCURRENCY = 4;

const displayName = (s: StockInfo): string => s.shortName ?? titleCase(s.name);

const row = (s: StockInfo, q: RawQuote): WatchRow => ({
  symbol: s.symbol,
  name: displayName(s),
  ltp: q.ltp,
  change: q.cp > 0 ? q.ltp - q.cp : 0,
  changePct: q.cp > 0 ? ((q.ltp - q.cp) / q.cp) * 100 : null,
  volume: q.volume,
});

/**
 * Rows for the given symbols, in the order asked, each with `at`, the time its price was read. Unknown or untraded symbols drop out. The prices come from
 * the shared read in price-cache.ts (none older than 3 s); `at` of the answer is the oldest of the rows. When the call budget is nearly used the rows
 * held are given (`stale`) with the time they were really read, and a symbol never read is left out.
 */
export async function quoteRowsAt(token: string, symbols: string[]): Promise<{ rows: WatchRow[]; at: number; maxAgeMs: number; stale: boolean }> {
  const u = await getUniverse();
  const infos = symbols.map((sym) => u.bySymbol.get(sym) ?? u.indices.get(sym)).filter((s): s is StockInfo => !!s);
  const priced = await pricesFor(token, infos.map((s) => s.key), { allowStale: true });
  const out: WatchRow[] = [];
  let at = Infinity;
  for (const s of infos) {
    const h = priced.quotes.get(s.key);
    if (h?.quote && h.quote.ltp > 0) {
      out.push({ ...row(s, h.quote), at: h.at });
      at = Math.min(at, h.at);
    }
  }
  return { rows: out, at: Number.isFinite(at) ? at : Date.now(), maxAgeMs: priced.maxAgeMs, stale: priced.stale };
}

/** `quoteRowsAt`, the rows only (a caller that has no place for a time; it is refused when the call budget is nearly used rather than given old prices). */
export async function quoteRows(token: string, symbols: string[]): Promise<WatchRow[]> {
  const r = await quoteRowsAt(token, symbols);
  if (r.stale) throw new BudgetUsedError("ltp");
  return r.rows;
}

/** How many results a search shows to begin with, and the most it will ever give (the "show more" button asks for the larger). */
export const SEARCH_LIMIT = 25;
export const SEARCH_LIMIT_MAX = 100;

/**
 * Symbol/name search over every NSE equity, ETF and index, and the BSE indices, from the public instrument master (cached, refreshed daily; no Upstox
 * token needed). Each result says what it is and whether it has futures and options. A query matches the symbol, the name and the other names people
 * know an instrument by (see lib/search-match.ts); indices come before ETFs among equal matches. `more` says there were matches beyond `limit`.
 */
export async function searchPage(query: string, limit = SEARCH_LIMIT, optionsOnly = false): Promise<{ results: SearchResult[]; more: boolean }> {
  if (!query.trim()) return { results: [], more: false };
  const u = await getUniverse();
  const all: (Candidate & SearchResult)[] = [];
  const add = (symbol: string, name: string, kind: SearchResult["kind"], hay: string) => {
    const fno = u.fnoSymbols.has(symbol);
    // for the option chain: only what has options and what the chain feed can serve (an index the chain route does not know is left out)
    if (optionsOnly && (!fno || (kind === "index" && !OPTION_UNDERLYINGS[symbol]))) return;
    all.push({ symbol, name, kind, fno, hay });
  };
  for (const s of u.allEq) add(s.symbol, displayName(s), s.isin?.startsWith("INF") ? "etf" : "equity", s.symbol);
  for (const s of u.indices.values()) add(s.symbol, s.name, "index", s.symbol.replace(/^IDX /, ""));
  const ranked = rankMatches(query, all);
  return { results: ranked.slice(0, limit).map(({ symbol, name, kind, fno }) => ({ symbol, name, kind, fno })), more: ranked.length > limit };
}

export async function searchSymbols(query: string, limit = SEARCH_LIMIT, optionsOnly = false): Promise<SearchResult[]> {
  return (await searchPage(query, limit, optionsOnly)).results;
}

/* ------------------------------------------------------------- 52 weeks ---- */

interface Range {
  hi: number;
  lo: number;
}

/**
 * 52-week high/low for the F&O stocks, from a year of daily candles (about 220 calls,
 * well under a second in practice). Memoised for an hour; only liquid F&O names are
 * covered, which the UI says.
 */
async function weekRanges(token: string, u: Universe): Promise<Map<string, Range>> {
  return memoized("wl-52w", WEEK_RANGE_TTL, async () => {
    const to = new Date();
    const from = new Date(to.getTime() - HISTORY_DAYS * 86_400_000);
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const paused = await pauseSeconds("candles-daily");
    if (paused > 0) throw new Error("candle endpoint is rate-limited, backing off");
    const out = new Map<string, Range>();
    const queue = [...u.fnoStocks];

    const worker = async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        try {
          spendUpstoxCall("candles-daily"); // refuses (BudgetUsedError) when this API's call budget is nearly used
          const res = await fetch(
            `https://api.upstox.com/v3/historical-candle/${encodeURIComponent(s.key)}/days/1/${day(to)}/${day(from)}`,
            { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, cache: "no-store" }
          );
          if (res.status === 429) {
            // Stop at once and remember the Retry-After rather than hammering a limited endpoint.
            await pauseFor("candles-daily", Math.min(600, Math.max(30, Number(res.headers.get("retry-after")) || 120)));
            queue.length = 0;
            return;
          }
          if (!res.ok) continue;
          const candles = ((await res.json()) as { data?: { candles?: (string | number)[][] } }).data?.candles ?? [];
          if (candles.length < 50) continue; // too short to call it a 52-week range
          let hi = -Infinity;
          let lo = Infinity;
          for (const c of candles) {
            hi = Math.max(hi, Number(c[2]));
            lo = Math.min(lo, Number(c[3]));
          }
          if (isFinite(hi) && isFinite(lo) && lo > 0) out.set(s.symbol, { hi, lo });
        } catch {
          // skip this symbol
        }
      }
    };
    await Promise.all(Array.from({ length: HISTORY_CONCURRENCY }, worker));
    if (out.size === 0) throw new Error("no 52-week data");
    return out;
  });
}

async function nearExtreme(token: string, side: "high" | "low"): Promise<WatchRow[]> {
  const u = await getUniverse();
  const [ranges, quotes] = await Promise.all([
    weekRanges(token, u),
    fetchQuotesBatch(token, u.fnoStocks.map((s) => s.key)),
  ]);
  const scored: { r: WatchRow; gap: number }[] = [];
  for (const s of u.fnoStocks) {
    const q = quotes.get(s.key);
    const range = ranges.get(s.symbol);
    if (!q || q.ltp <= 0 || !range) continue;
    // Today's price can itself set a new extreme the candles don't include yet.
    const hi = Math.max(range.hi, q.ltp);
    const lo = Math.min(range.lo, q.ltp);
    // Distance from the extreme as % of that extreme: 0 means "at it".
    const gap = side === "high" ? ((hi - q.ltp) / hi) * 100 : ((q.ltp - lo) / lo) * 100;
    scored.push({ r: { ...row(s, q), hi52: hi, lo52: lo }, gap });
  }
  return scored
    .sort((a, b) => a.gap - b.gap)
    .slice(0, NEAR_N)
    .map((x) => x.r);
}

/* ----------------------------------------------------------- popular lists -- */

const byValueDesc = (a: WatchRow, b: WatchRow) => b.ltp * b.volume - a.ltp * a.volume;

async function etfRows(token: string, pattern?: string): Promise<WatchRow[]> {
  const u = await getUniverse();
  const re = pattern ? new RegExp(pattern, "i") : null;
  const etfs = u.allEq.filter(
    (s) => s.isin?.startsWith("INF") && (!re || re.test(`${s.symbol} ${s.name} ${s.shortName ?? ""}`))
  );
  const quotes = await fetchQuotesBatch(token, etfs.map((s) => s.key));
  const rows: WatchRow[] = [];
  for (const s of etfs) {
    const q = quotes.get(s.key);
    if (q && q.ltp > 0 && q.volume > 0) rows.push(row(s, q));
  }
  return rows.sort(byValueDesc).slice(0, ROWS);
}

/** Priced rows for one popular list. */
export async function popularRows(list: PopularList): Promise<{ rows: WatchRow[]; note?: string }> {
  const token = upstoxToken();
  if (!token) throw new Error("UPSTOX_ANALYTICS_TOKEN is not set");
  const k = list.kind;
  switch (k.type) {
    case "static":
      return { rows: await quoteRows(token, k.symbols) };
    case "etf":
      return { rows: await etfRows(token, k.pattern), note: "Ranked by traded value today." };
    case "gainers":
    case "losers": {
      const m = await memoized("wl-movers-all", 15_000, () => equityMovers(token, "all"));
      const src = k.type === "gainers" ? m.gainers : m.losers;
      return {
        rows: src.map((s) => ({
          symbol: s.symbol,
          name: titleCase(s.name),
          ltp: s.ltp,
          change: s.change,
          changePct: s.changePct,
          volume: s.volume,
        })),
        note: "Stocks above ₹10 with at least ₹5 Cr traded today.",
      };
    }
    case "high52":
    case "low52":
      return {
        rows: await nearExtreme(token, k.type === "high52" ? "high" : "low"),
        note: "F&O stocks, nearest first. A stock at its extreme shows 0% away.",
      };
  }
}
