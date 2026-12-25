import { NextResponse } from "next/server";
import { getUniverse } from "@/lib/upstox-movers";
import { isNseSymbol } from "@/lib/watchlists";

/**
 * The smallest step a share or ETF's price moves in, as the exchange's instrument list gives it (Upstox's public NSE list carries a tick size for every
 * instrument: 5 paise for most, 10 paise for the larger prices, 1 paisa for the ETFs, a rupee or more for the highest priced). Pick-a-price on the chart
 * rounds to it. No price feed and no token are used: only the list, which is kept for a day.
 *
 * GET /api/tick-size?symbol=RELIANCE  ->  { tick: 0.1 }   (in rupees)
 *                                         { tick: null }  the symbol is not on the list, or the list could not be read: the chart then falls back to 5 paise
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const symbol = new URL(request.url).searchParams.get("symbol") ?? "";
  if (!isNseSymbol(symbol)) return NextResponse.json({ tick: null }, { status: 400 });
  try {
    const tick = (await getUniverse()).bySymbol.get(symbol)?.tick ?? null;
    return NextResponse.json({ tick }, { headers: { "Cache-Control": tick == null ? "no-store" : "public, s-maxage=3600, stale-while-revalidate=86400" } });
  } catch (err) {
    console.error(`[/api/tick-size] ${symbol} failed:`, err);
    return NextResponse.json({ tick: null }, { headers: { "Cache-Control": "no-store" } });
  }
}
