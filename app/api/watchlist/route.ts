import { NextResponse } from "next/server";
import { upstoxToken } from "@/lib/upstox";
import { cacheControlFor, freshMemo } from "@/lib/fresh";
import { priceCacheControl } from "@/lib/price-cache";
import { popularRows, quoteRowsAt } from "@/lib/upstox-watchlist";
import { MAX_SYMBOLS_PER_LIST, POPULAR_BY_ID, isWatchSymbol, type WatchlistResponse } from "@/lib/watchlists";

/**
 * Priced rows for a watchlist.
 *
 *   GET /api/watchlist?list=gainers        a popular list (static, ETF, movers or 52-week)
 *   GET /api/watchlist?symbols=TCS,INFY    any NSE symbols (a custom watchlist)
 *
 * Answers `{source:"live", asOf, rows, note?}` or `{source:"unavailable"}` (HTTP 200 — the UI shows an honest empty state instead of invented prices).
 * `asOf` is when the prices were read from Upstox (the oldest of them), not when this response was built, and each row of a symbol list carries its own `at`.
 *
 * Two kinds of answer, because Upstox's rate limit is shared across everyone on the token:
 *   - a list of symbols (custom lists, and the popular lists that name their symbols): priced from the shared read in lib/price-cache.ts, one call for
 *     everything anyone is looking at, nothing older than 3 s, CDN-shared for what is left of that (3 s at most, no stale-while-revalidate). When the
 *     call budget is nearly used, the rows held are given with the time they were really read (and not shared); with none held, no row.
 *   - a ranked popular list (gainers, losers, ETFs, 52-week extremes): worked out from the whole instrument list, at most once per 15 s per list per server
 *     instance, CDN-shareable for what is left of that time. Its prices are up to 15 s old, which `asOf` says.
 */
const TTL = 15_000;

const unavailable = (): NextResponse =>
  NextResponse.json({ source: "unavailable" } satisfies WatchlistResponse, {
    headers: { "Cache-Control": "no-store" },
  });

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const listId = params.get("list");
  const symbolsParam = params.get("symbols");

  let namedSymbols: string[] | null = null;
  let cacheKey = "";
  let compute: (() => ReturnType<typeof popularRows>) | null = null;

  if (listId) {
    const list = POPULAR_BY_ID[listId];
    if (!list) return NextResponse.json({ error: "unknown list" }, { status: 400 });
    if (list.kind.type === "static") namedSymbols = list.kind.symbols;
    else {
      cacheKey = `wl:list:${listId}`;
      compute = () => popularRows(list);
    }
  } else if (symbolsParam !== null) {
    const symbols = [...new Set(symbolsParam.split(",").filter(Boolean))];
    if (symbols.length > MAX_SYMBOLS_PER_LIST || !symbols.every(isWatchSymbol)) {
      return NextResponse.json({ error: "bad symbols" }, { status: 400 });
    }
    if (symbols.length === 0) return NextResponse.json({ source: "live", asOf: new Date().toISOString(), rows: [] });
    namedSymbols = symbols;
  } else {
    return NextResponse.json({ error: "list or symbols required" }, { status: 400 });
  }

  const token = upstoxToken();
  if (!token) {
    console.warn("[/api/watchlist] UPSTOX_ANALYTICS_TOKEN is not set — serving unavailable");
    return unavailable();
  }

  if (namedSymbols) {
    try {
      const { rows, at, maxAgeMs, stale } = await quoteRowsAt(token, namedSymbols);
      return NextResponse.json({ source: "live", asOf: new Date(at).toISOString(), rows } satisfies WatchlistResponse, {
        headers: { "Cache-Control": stale ? "no-store" : priceCacheControl(at, maxAgeMs) },
      });
    } catch (err) {
      console.error(`[/api/watchlist] ${namedSymbols.length} symbols failed:`, err);
      return unavailable();
    }
  }

  try {
    // When the Upstox call budget is nearly used, the rows held are served with the time they were really fetched (`asOf`), never newer; with none held: unavailable.
    const { value: { rows, note }, at } = await freshMemo(cacheKey, TTL, compute!, { staleOnBudget: true });
    return NextResponse.json(
      { source: "live", asOf: new Date(at).toISOString(), rows, note } satisfies WatchlistResponse,
      { headers: { "Cache-Control": cacheControlFor(at, TTL) } }
    );
  } catch (err) {
    console.error(`[/api/watchlist] ${cacheKey} failed:`, err);
    return unavailable();
  }
}
