import { NextResponse } from "next/server";
import { COINGECKO_IDS } from "@/lib/symbols";
import { upstoxToken, fetchUpstoxHistory, type Quote } from "@/lib/upstox";
import { fixedQuotesAt, priceCacheControl } from "@/lib/price-cache";
import { BudgetUsedError, cacheControlShort, freshMemo } from "@/lib/fresh";

/** The most that a crypto price may be, whoever asks (an older cached answer is not served; the next visitor waits for a new one). */
const CRYPTO_MAX_AGE_MS = 15_000;
/** The daily candles (equities, about 400 days) and the 30-day crypto candles: they move once a day, so they are read at most this often per instance. */
const HISTORY_MAX_AGE_MS = 5 * 60_000;

/**
 * Market-data proxy. Keeps vendor credentials server-side and the browser on one origin.
 *
 * - Crypto (BTC/ETH/SOL): CoinGecko, key-less, public.
 * - NSE/BSE equities & indices: Upstox, using the static Analytics Token in
 *   `UPSTOX_ANALYTICS_TOKEN` as a Bearer header (see lib/upstox.ts). If the token is
 *   absent or Upstox errors, these endpoints return `{}` and the client shows no price
 *   ("--") for them: nothing is simulated.
 *
 * The two quote endpoints never serve a price older than their maximum age (3 s equities, 15 s crypto), at the server or at the CDN: the CDN may
 * share an answer for 3 s at most, and never for longer than what is left of that age, with no stale-while-revalidate. The equity prices come from the
 * shared read in lib/price-cache.ts (one call for everything the app is pricing), and each carries `at`, the time it was read. The two candle endpoints are
 * held for 5 minutes at most by the same rule (an entry older than that is not served: the first request after a quiet spell waits for a new read), and
 * shared by the CDN for 3 s. When the Upstox call budget is nearly used (lib/upstox-budget.ts) no price is made up: the answer is empty and the page shows '--'.
 *
 * The two "quote" endpoints return `{ price, prevClose }` per symbol — `prevClose` is
 * the reference for "Chg %" (Upstox's `cp` for equities; the 24h-ago price for crypto).
 *
 * GET /api/market-data?asset=crypto        -> { [symId]: { price, prevClose } }
 * GET /api/market-data?asset=crypto-ohlc   -> { [symId]: [[t,o,h,l,c], ...] }        (30d)
 * GET /api/market-data?asset=equity        -> { [symId]: { price, prevClose, at } }
 * GET /api/market-data?asset=equity-ohlc   -> { [symId]: [[t,o,h,l,c,v], ...] }      (~400d)
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const asset = searchParams.get("asset") ?? "crypto";

  if (asset === "crypto") {
    try {
      const ids = Object.values(COINGECKO_IDS).join(",");
      const { value: data, at } = await freshMemo("coingecko:simple-price", CRYPTO_MAX_AGE_MS, async () => {
        const res = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true`, { cache: "no-store" });
        if (!res.ok) throw new Error(`coingecko ${res.status}`);
        return await res.json();
      });
      const out: Record<string, Quote> = {};
      for (const [symId, cgId] of Object.entries(COINGECKO_IDS)) {
        const price = data[cgId]?.usd;
        if (typeof price !== "number" || price <= 0) continue;
        // usd_24h_change is (price - price_24h_ago) / price_24h_ago * 100, so the
        // "previous close" reference is the price 24h ago. (A 24/7 market has no
        // session close; this is the crypto-standard equivalent.)
        const chg24h = data[cgId]?.usd_24h_change;
        const prevClose =
          typeof chg24h === "number" ? price / (1 + chg24h / 100) : 0;
        out[symId] = { price, prevClose: prevClose > 0 ? prevClose : 0 };
      }
      return NextResponse.json(out, { headers: { "Cache-Control": Object.keys(out).length ? cacheControlShort(at, CRYPTO_MAX_AGE_MS) : "no-store" } });
    } catch {
      return NextResponse.json({ error: "fetch failed" }, { status: 502 });
    }
  }

  if (asset === "crypto-ohlc") {
    try {
      const { value: out, at } = await freshMemo("coingecko:ohlc", HISTORY_MAX_AGE_MS, async () => {
        const entries = Object.entries(COINGECKO_IDS);
        const results = await Promise.all(
          entries.map(([, cgId]) =>
            fetch(`https://api.coingecko.com/api/v3/coins/${cgId}/ohlc?vs_currency=usd&days=30`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
          )
        );
        const got: Record<string, number[][]> = {};
        entries.forEach(([symId], i) => {
          if (Array.isArray(results[i])) got[symId] = results[i];
        });
        return got;
      });
      return NextResponse.json(out, { headers: { "Cache-Control": cacheControlShort(at, HISTORY_MAX_AGE_MS) } });
    } catch {
      return NextResponse.json({ error: "fetch failed" }, { status: 502 });
    }
  }

  if (asset === "equity" || asset === "equity-ohlc") {
    const token = upstoxToken();
    if (!token) {
      // No token configured — no live equities, and the client shows no price for them.
      return NextResponse.json({});
    }
    try {
      if (asset === "equity") {
        const { value, at, maxAgeMs } = await fixedQuotesAt(token);
        return NextResponse.json(value, { headers: { "Cache-Control": Object.keys(value).length ? priceCacheControl(at, maxAgeMs) : "no-store" } });
      }
      const { value, at } = await freshMemo("upstox:equity-ohlc", HISTORY_MAX_AGE_MS, async () => {
        const got = await fetchUpstoxHistory(token);
        if (Object.keys(got).length === 0) throw new Error("no history"); // an empty answer is not held
        return got;
      });
      return NextResponse.json(value, { headers: { "Cache-Control": cacheControlShort(at, HISTORY_MAX_AGE_MS) } });
    } catch (err) {
      if (err instanceof BudgetUsedError) console.warn(`[/api/market-data] ${asset}: ${err.message}, answering with no prices`);
      else console.error(`[/api/market-data] upstox ${asset} failed:`, err);
      return NextResponse.json({}, { headers: { "Cache-Control": "no-store" } });
    }
  }

  return NextResponse.json({ error: "unknown asset" }, { status: 400 });
}
