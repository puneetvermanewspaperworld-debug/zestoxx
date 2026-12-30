import { UPSTOX_BASE, OPTION_UNDERLYINGS, authHeaders, fetchQuotesBatch } from "./upstox";
import { getUniverse } from "./upstox-movers";
import { spendUpstoxCall } from "./upstox-budget";
import { pauseFor, pauseSeconds } from "./upstox-pause";
import { freshMemo } from "./fresh";
import { istDay } from "./technicals/pivots";
import { previousTradingDay } from "./market-calendar";
import type { FuturesMonth, FuturesResponse, FuturesUnderlying } from "./futures";

/**
 * The index futures figures, read from Upstox: the three monthly contracts' last price, change against the previous close and open interest (one
 * full-quote call for all three), the index's own price (one call), and the near month's open interest at the previous close, which is the last
 * value of the previous session's daily candle (one call, kept for 10 minutes: it cannot change during the day). Nothing is estimated: a figure the
 * feed does not give is `null`.
 */
const TTL_MS = 4_000;
const PREV_OI_TTL_MS = 10 * 60_000;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const positive = (v: unknown): number | null => {
  const n = num(v);
  return n != null && n > 0 ? n : null;
};

interface FullQuote {
  instrument_token?: string;
  last_price?: number;
  net_change?: number;
  oi?: number;
  last_trade_time?: number | string;
}

async function fullQuotes(token: string, keys: string[]): Promise<Map<string, FullQuote>> {
  const paused = await pauseSeconds("ltp");
  if (paused > 0) throw new Error(`upstox full quote paused for ${paused}s after a 429`);
  spendUpstoxCall("ltp", Date.now(), "futures");
  const res = await fetch(`${UPSTOX_BASE}/v2/market-quote/quotes?instrument_key=${encodeURIComponent(keys.join(","))}`, { headers: authHeaders(token), cache: "no-store" });
  if (res.status === 429) {
    const retry = Math.min(600, Math.max(30, Number(res.headers.get("retry-after")) || 60));
    await pauseFor("ltp", retry);
    throw new Error(`upstox full quote 429, paused for ${retry}s`);
  }
  if (!res.ok) throw new Error(`upstox full quote ${res.status}`);
  const json = (await res.json()) as { data?: Record<string, FullQuote> };
  const out = new Map<string, FullQuote>();
  for (const q of Object.values(json.data ?? {})) if (q.instrument_token) out.set(q.instrument_token, q);
  return out;
}

/** The near month's open interest at the close of `prevDay` (the last column of that day's daily candle), or null when the feed has no such candle. */
export async function previousOi(token: string, key: string, sessionDay: string): Promise<{ oi: number | null; date: string | null }> {
  const prevDay = previousTradingDay(sessionDay);
  const from = new Date(Date.parse(`${sessionDay}T00:00:00Z`) - 14 * 86_400_000).toISOString().slice(0, 10);
  const paused = await pauseSeconds("candles-daily");
  if (paused > 0) throw new Error(`upstox daily candles paused for ${paused}s after a 429`);
  spendUpstoxCall("candles-daily", Date.now(), "futures");
  const res = await fetch(`${UPSTOX_BASE}/v3/historical-candle/${encodeURIComponent(key)}/days/1/${sessionDay}/${from}`, { headers: authHeaders(token), cache: "no-store" });
  if (res.status === 429) {
    const retry = Math.min(600, Math.max(30, Number(res.headers.get("retry-after")) || 60));
    await pauseFor("candles-daily", retry);
    throw new Error(`upstox daily candles 429, paused for ${retry}s`);
  }
  if (!res.ok) throw new Error(`upstox daily candles ${res.status}`);
  const rows = ((await res.json()) as { data?: { candles?: unknown[][] } }).data?.candles ?? [];
  // only the candle of the trading day just before the session counts: an older one would be a different "previous close"
  const row = rows.find((r) => typeof r?.[0] === "string" && (r[0] as string).slice(0, 10) === prevDay);
  return { oi: row ? positive(row[6]) : null, date: row ? prevDay : null };
}

export async function futuresFor(token: string, underlying: FuturesUnderlying, now: number = Date.now()): Promise<FuturesResponse> {
  const u = await getUniverse();
  const today = istDay(now);
  const series = u.futures.filter((f) => f.symbol === underlying && f.expiry >= today).sort((a, b) => a.expiry.localeCompare(b.expiry)).slice(0, 3);
  const spotKey = OPTION_UNDERLYINGS[underlying];
  if (series.length === 0 || !spotKey) return { source: "unavailable", reason: "no futures listed" };

  const [quotes, spotQuotes] = await Promise.all([fullQuotes(token, series.map((f) => f.key)), fetchQuotesBatch(token, [spotKey], "futures")]);
  const months: FuturesMonth[] = series.map((f) => {
    const q = quotes.get(f.key);
    const t = q?.last_trade_time == null ? null : Number(q.last_trade_time);
    return { expiry: f.expiry, price: positive(q?.last_price), change: num(q?.net_change), oi: num(q?.oi), lastTradeAt: t != null && Number.isFinite(t) && t > 0 ? t : null };
  });
  if (months.every((m) => m.price == null)) return { source: "unavailable", reason: "no prices" };

  const near = months[0];
  let prev: { oi: number | null; date: string | null } = { oi: null, date: null };
  if (near.lastTradeAt != null) {
    const sessionDay = istDay(near.lastTradeAt);
    try {
      prev = (await freshMemo(`futures-prev-oi:${series[0].key}:${sessionDay}`, PREV_OI_TTL_MS, () => previousOi(token, series[0].key, sessionDay))).value;
    } catch (err) {
      // the card still shows the price and the premium; the open interest change is then "Unavailable"
      console.warn("[/api/futures] the previous open interest could not be read:", err instanceof Error ? err.message : "error");
    }
  }
  return { source: "live", underlying, spot: positive(spotQuotes.get(spotKey)?.ltp), months, prevOi: prev.oi, prevOiDate: prev.date, at: now };
}

/** One answer per underlying for a few seconds, however many visitors ask. */
export const futuresShared = (token: string, underlying: FuturesUnderlying) => freshMemo(`futures:${underlying}`, TTL_MS, () => futuresFor(token, underlying));
