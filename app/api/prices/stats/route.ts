import { NextResponse } from "next/server";
import { priceStats } from "@/lib/price-cache";
import { LIMIT_PER_30_MIN, LIMIT_PER_MINUTE, callCounts } from "@/lib/upstox-budget";

/**
 * The Upstox call counter for the price path, as this server instance sees it (several instances each count their own; the limits are Upstox's and shared).
 *
 *   GET /api/prices/stats -> { prices: { perMinute, per30Min }, ltpFamily: { perMinute, per30Min }, limits, activeKeys, maxAgeMs, scope }
 *
 *   prices      the calls the shared price read made (lib/price-cache.ts), per minute and per 30 minutes
 *   ltpFamily   every call to Upstox's last-price API on this instance (the prices above, the movers, the option marks): what the 500 and 2,000 limits count
 *   activeKeys  instruments asked for in the last 30 s, i.e. what the next refresh reads in one batched call (500 to a call)
 *   maxAgeMs    the hard maximum age of a price at present (3 s for each 500 instruments)
 *
 * Counts only: nothing about who asked for what.
 */
export const dynamic = "force-dynamic";

export function GET() {
  const s = priceStats();
  return NextResponse.json(
    {
      prices: s.calls,
      ltpFamily: callCounts("ltp"),
      limits: { perMinute: LIMIT_PER_MINUTE, per30Min: LIMIT_PER_30_MIN },
      activeKeys: s.activeKeys,
      maxAgeMs: s.maxAgeMs,
      scope: "this server instance only",
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
