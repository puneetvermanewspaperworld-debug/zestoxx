import { NextResponse } from "next/server";
import { BudgetUsedError, cacheControlShort } from "@/lib/fresh";
import { clientIp } from "@/lib/guest";
import { makeLimiter } from "@/lib/rateLimit";
import { hasFuturesCard, type FuturesResponse } from "@/lib/futures";
import { upstoxToken } from "@/lib/upstox";
import { futuresShared } from "@/lib/upstox-futures";

/**
 * The index futures figures for the Buildup screen's futures card.
 *
 *   GET /api/futures?u=NIFTY   ->  { source: "live", underlying, spot, months: [{ expiry, price, change, oi, lastTradeAt } x3], prevOi, prevOiDate, at }
 *                                  or { source: "unavailable", reason }  (HTTP 200, so the card says "Unavailable" and shows nothing made up)
 *
 * View only: nothing here places an order. One answer per index is shared for 4 s, and an address may ask 60 times a minute.
 */
export const dynamic = "force-dynamic";

export const FUTURES_PER_MINUTE = 60;
const limiter = makeLimiter(FUTURES_PER_MINUTE, 60_000);
const LOCAL = new Set(["unknown", "127.0.0.1", "::1", "::ffff:127.0.0.1"]);

const unavailable = (reason: string): NextResponse => NextResponse.json({ source: "unavailable", reason } satisfies FuturesResponse, { headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request) {
  const ip = clientIp(request);
  if (!LOCAL.has(ip)) {
    const r = limiter(ip);
    if (!r.ok) return NextResponse.json({ source: "unavailable", reason: "too many requests" }, { status: 429, headers: { "Retry-After": String(r.retryAfterS) } });
  }
  const u = (new URL(request.url).searchParams.get("u") ?? "NIFTY").toUpperCase();
  if (!hasFuturesCard(u)) return NextResponse.json({ error: "unknown underlying" }, { status: 400 });
  const token = upstoxToken();
  if (!token) {
    console.warn("[/api/futures] UPSTOX_ANALYTICS_TOKEN is not set — serving unavailable");
    return unavailable("live data isn't configured");
  }
  try {
    const { value, at } = await futuresShared(token, u);
    if (value.source !== "live") return unavailable(value.reason ?? "no data");
    return NextResponse.json(value, { headers: { "Cache-Control": cacheControlShort(at, 4_000) } });
  } catch (err) {
    if (!(err instanceof BudgetUsedError)) console.error(`[/api/futures] ${u} failed:`, err);
    return unavailable("couldn't read the futures right now");
  }
}
