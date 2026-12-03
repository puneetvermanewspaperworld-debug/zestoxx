import { OPTION_UNDERLYINGS, fetchIndiaVixQuote, fetchLastTradeTimes, fetchOptionChain, fetchOptionExpiries, fetchQuotesBatch, underlyingKey, upstoxToken } from "./upstox";
import { chainStats } from "./options";
import { getUniverse } from "./upstox-movers";
import { mostTradedStocks, type AtmReading, type IvSource } from "./iv-history";

const NIFTY_KEY = OPTION_UNDERLYINGS.NIFTY;
const VIX_KEY = "NSE_INDEX|India VIX";

/** The exchange feed (Upstox) as the IV ingest's source, or null when there is no token. */
export function upstoxIvSource(): IvSource | null {
  const token = upstoxToken();
  if (!token) return null;

  return {
    async sessionClock() {
      return (await fetchLastTradeTimes(token, [NIFTY_KEY]))[NIFTY_KEY] ?? null;
    },

    async vix() {
      const [q, t] = await Promise.all([fetchIndiaVixQuote(token), fetchLastTradeTimes(token, [VIX_KEY])]);
      return q ? { value: q.ltp, trade: t[VIX_KEY] ?? null } : null;
    },

    async mostTraded(n) {
      const u = await getUniverse();
      const quotes = await fetchQuotesBatch(token, u.fnoStocks.map((s) => s.key));
      return mostTradedStocks(u.fnoStocks, quotes, n);
    },

    async atm(symbol): Promise<AtmReading | null> {
      // the fixed underlyings need no lookup; any other F&O stock is found in the instrument list
      const key = OPTION_UNDERLYINGS[symbol] ?? underlyingKey(symbol, (await getUniverse()).fnoStocks);
      if (!key) return null;
      const expiry = (await fetchOptionExpiries(token, key)).expiries[0];
      if (!expiry) return null;
      const chain = await fetchOptionChain(token, key, expiry);
      const stats = chainStats(chain.rows, chain.spot);
      const row = stats ? chain.rows.find((r) => r.strike === stats.atmStrike) : undefined;
      if (!stats || !row || !(chain.spot > 0)) return null;
      const keys = [key, row.call.key, row.put.key].filter((k): k is string => !!k);
      const times = await fetchLastTradeTimes(token, keys);
      return {
        expiry,
        atmStrike: row.strike,
        spot: chain.spot,
        callIv: row.call.iv,
        putIv: row.put.iv,
        underlyingTrade: times[key] ?? null,
        callTrade: (row.call.key && times[row.call.key]) || null,
        putTrade: (row.put.key && times[row.put.key]) || null,
      };
    },
  };
}
