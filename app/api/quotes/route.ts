import { NextResponse } from "next/server";
import { upstoxToken } from "@/lib/upstox";
import { priceCacheControl } from "@/lib/price-cache";
import { dynamicQuotes } from "@/lib/upstox-quotes";
import { MAX_QUOTE_SYMBOLS } from "@/lib/dynamic-symbols";
import { isWatchSymbol } from "@/lib/watchlists";
import { clientIp } from "@/lib/guest";
import { makeLimiter } from "@/lib/rateLimit";

/**
 * Live quotes for the NSE equities and ETFs the app does not chart on its own: only the symbols that are on screen (or that an order, alert or
 * position needs watching), asked for together.
 *
 *   GET /api/quotes?symbols=TCS,ITC   ->  { source: "live", quotes: { ITC: { state: "live", ltp, prevClose, name, at }, XYZ: { state: "none", prevClose, name, at } } }
 *   at              when the price was read from Upstox (ms since the epoch); the page says so when it is older than 10 s
 *   state "none"    listed, but no recent trade: there is no price and none is made up
 *   state "unknown" not an NSE equity, ETF or index (or BSE index) on the instrument list
 *   { source: "unavailable" }   no token, or Upstox did not answer
 *
 * Limits, because the feed's rate limit is shared by everyone on the token: at most 25 symbols per request, and 300 requests a minute from one address (a
 * tab asks every 3 s, so that is a dozen tabs). The prices are not kept per request but per instrument, in the shared read of lib/price-cache.ts: one
 * call to Upstox reads what everyone has asked for lately, and no price older than 3 s is served whoever asks. The CDN shares an answer only for what is
 * left of that (3 s at most, no stale-while-revalidate), and an older one is not served: the next visitor waits for a new one. When the call budget is
 * nearly used, the prices held are given with the time they were really read, and not shared.
 */
export const dynamic = "force-dynamic";

export const QUOTES_PER_MINUTE = 300;
const limiter = makeLimiter(QUOTES_PER_MINUTE, 60_000);
const LOCAL = new Set(["unknown", "127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export async function GET(request: Request) {
  const ip = clientIp(request);
  if (!LOCAL.has(ip)) {
    const r = limiter(ip);
    if (!r.ok) return NextResponse.json({ source: "unavailable", reason: "too many requests" }, { status: 429, headers: { "Retry-After": String(r.retryAfterS) } });
  }
  const raw = new URL(request.url).searchParams.get("symbols") ?? "";
  const symbols = [...new Set(raw.split(",").filter(Boolean))].sort();
  if (symbols.length === 0 || symbols.length > MAX_QUOTE_SYMBOLS || !symbols.every(isWatchSymbol)) return NextResponse.json({ error: "bad symbols" }, { status: 400 });
  const token = upstoxToken();
  if (!token) return NextResponse.json({ source: "unavailable", reason: "no token" }, { headers: { "Cache-Control": "no-store" } });
  try {
    const { quotes, at, maxAgeMs, stale } = await dynamicQuotes(token, symbols);
    return NextResponse.json({ source: "live", quotes }, { headers: { "Cache-Control": stale ? "no-store" : priceCacheControl(at, maxAgeMs) } });
  } catch (err) {
    console.error(`[/api/quotes] ${symbols.join(",")} failed:`, err);
    return NextResponse.json({ source: "unavailable", reason: "feed error" }, { headers: { "Cache-Control": "no-store" } });
  }
}
