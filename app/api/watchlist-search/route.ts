import { NextResponse } from "next/server";
import { SEARCH_LIMIT, SEARCH_LIMIT_MAX, searchPage } from "@/lib/upstox-watchlist";

/**
 * Symbol/name search across every NSE equity, ETF and index (marking the ones with futures and options), for adding to a watchlist.
 *
 *   GET /api/watchlist-search?q=reli  ->  { results: [{ symbol, name, kind, fno }], more: boolean }   (25 results; `more` says there are others)
 *   GET /api/watchlist-search?q=reli&limit=100  ->  up to 100 (what "Show more" asks for)
 *   GET /api/watchlist-search?q=reli&options=1  ->  only the underlyings that have options and that the option chain can show
 *
 * Reads only the public instrument master, so it works without an Upstox token.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const q = (params.get("q") ?? "").slice(0, 40);
  const optionsOnly = params.get("options") === "1";
  const asked = Number(params.get("limit"));
  const limit = Number.isInteger(asked) && asked > 0 ? Math.min(asked, SEARCH_LIMIT_MAX) : SEARCH_LIMIT;
  try {
    return NextResponse.json(await searchPage(q, limit, optionsOnly), { headers: { "Cache-Control": "public, s-maxage=60" } });
  } catch (err) {
    console.error("[/api/watchlist-search] failed:", err);
    return NextResponse.json({ results: [], more: false });
  }
}
