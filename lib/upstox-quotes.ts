import { UPSTOX_KEYS } from "./upstox";
import { pricesFor } from "./price-cache";
import { getUniverse } from "./upstox-movers";
import { titleCase } from "./movers";
import { SYMBOL_MAP } from "./symbols";
import { MAX_QUOTE_SYMBOLS, type DynamicQuote } from "./dynamic-symbols";
import { isIndexSymbol, isNseSymbol } from "./watchlists";

/**
 * Quotes and instrument keys for the NSE equities and ETFs the app does not chart on its own. Server-only. The instrument list is the exchange's
 * public one (cached, refreshed daily: see upstox-movers.ts); prices come from the shared read in price-cache.ts: one bulk LTP call for everything
 * anyone is looking at, none older than 3 s.
 */

/**
 * The Upstox instrument key for a symbol the candle and quote routes may serve: one of the app's own (from its fixed table), any NSE equity or
 * ETF from the instrument list, or any index on it ("IDX NIFTY IT": the NSE indices and the BSE ones). Null for crypto, a malformed id or a symbol
 * that is not listed. The list is only loaded for a symbol the fixed table does not have.
 */
export async function equityKey(symbol: string): Promise<string | null> {
  if (UPSTOX_KEYS[symbol]) return UPSTOX_KEYS[symbol];
  if (SYMBOL_MAP[symbol]) return null;
  if (isIndexSymbol(symbol)) return (await getUniverse()).indices.get(symbol)?.key ?? null;
  if (!isNseSymbol(symbol)) return null;
  const u = await getUniverse();
  return u.bySymbol.get(symbol)?.key ?? null;
}

/**
 * The state of each symbol asked for (at most MAX_QUOTE_SYMBOLS): "live" with its price and previous close; "none" when it is listed but has no
 * recent trade (the feed has no last price for it: its price is left out, never guessed); "unknown" when it is not an equity, ETF or index on the list.
 * Each price carries `at`, the time it was read. Throws when the feed itself cannot be reached. When the call budget is nearly used the prices held are
 * given with the time they were really read (`stale`), and a symbol never read is left out of the answer.
 */
export async function dynamicQuotes(
  token: string,
  symbols: string[]
): Promise<{ quotes: Record<string, DynamicQuote>; at: number; maxAgeMs: number; stale: boolean }> {
  const asked = [...new Set(symbols)].slice(0, MAX_QUOTE_SYMBOLS);
  const u = await getUniverse();
  const infos = asked.map((s) => ({ s, info: u.bySymbol.get(s) ?? u.indices.get(s) }));
  const priced = await pricesFor(token, infos.flatMap((x) => (x.info ? [x.info.key] : [])), { allowStale: true });
  const out: Record<string, DynamicQuote> = {};
  let at = Infinity;
  for (const { s, info } of infos) {
    if (!info) {
      out[s] = { state: "unknown", prevClose: 0 };
      continue;
    }
    const name = info.shortName ?? titleCase(info.name);
    const h = priced.quotes.get(info.key);
    if (!h) continue; // not read (the budget is nearly used and none is held): no entry, so the page shows '--' and invents nothing
    at = Math.min(at, h.at);
    const q = h.quote;
    out[s] =
      q && q.ltp > 0
        ? { state: "live", ltp: q.ltp, prevClose: q.cp > 0 ? q.cp : 0, name, at: h.at }
        : { state: "none", prevClose: q?.cp && q.cp > 0 ? q.cp : 0, name, at: h.at };
  }
  return { quotes: out, at: Number.isFinite(at) ? at : Date.now(), maxAgeMs: priced.maxAgeMs, stale: priced.stale };
}
