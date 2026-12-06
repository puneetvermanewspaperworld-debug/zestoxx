import { NextResponse } from "next/server";
import { OPTION_UNDERLYINGS, upstoxToken } from "@/lib/upstox";
import { buildupBars } from "@/lib/upstox-buildup";
import { SESSION_CLOSE, type BuildupBarsResponse } from "@/lib/buildup-window";

/**
 * A whole session's per-minute option bars for the strikes around the money, so the Buildup page can work out any time window itself.
 *
 *   GET /api/buildup-bars?underlying=NIFTY&expiry=2026-11-03
 *
 * Answers `{source:"live", date, liveSession, firstMin, lastMin, asOf, partial, strikes:[{strike, call, put}]}` (each side's bars packed as parallel
 * arrays, see PackedBars) or `{source:"unavailable", reason}` (HTTP 200). One URL per index and expiry, whatever window is chosen, so the response is
 * cached by the CDN and shared by every instance and every visitor:
 *
 *   - a session still in progress: fresh for 45 s, then the old answer is served for up to 2 more minutes while a new one is read in the background;
 *   - a finished session (it never changes): fresh for 6 hours;
 *   - a partial answer (Upstox pushed back mid-way): 15 s, so the missing strikes are tried again soon;
 *   - anything else: not cached.
 *
 * See lib/upstox-buildup.ts for why reading the bars is deliberately gentle with Upstox. That has not changed: same pacing, same stop on a 429.
 */
/** a first read of a session is 51 paced candle calls (about 8 s), which is longer than the default limit */
export const maxDuration = 60;

const unavailable = (reason: string): NextResponse =>
  NextResponse.json({ source: "unavailable", reason } satisfies BuildupBarsResponse, { headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  const underlying = p.get("underlying") ?? "NIFTY";
  if (!OPTION_UNDERLYINGS[underlying]) return NextResponse.json({ error: "unknown underlying" }, { status: 400 });
  const expiry = p.get("expiry");
  if (expiry !== null && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return NextResponse.json({ error: "bad expiry" }, { status: 400 });

  const token = upstoxToken();
  if (!token) {
    console.warn("[/api/buildup-bars] UPSTOX_ANALYTICS_TOKEN is not set — serving unavailable");
    return unavailable("live data isn't configured");
  }

  try {
    const data = await buildupBars(token, underlying, expiry);
    if (data.source !== "live") return unavailable(data.reason);
    const finished = !data.liveSession || data.lastMin >= SESSION_CLOSE;
    const cache = data.partial
      ? "public, s-maxage=15"
      : finished
        ? "public, s-maxage=21600, stale-while-revalidate=3600"
        : "public, s-maxage=45, stale-while-revalidate=120";
    return NextResponse.json(data, { headers: { "Cache-Control": cache } });
  } catch (err) {
    console.error(`[/api/buildup-bars] ${underlying} failed:`, err);
    return unavailable("couldn't read minute data right now");
  }
}
