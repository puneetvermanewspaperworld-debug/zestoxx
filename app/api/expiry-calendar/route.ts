import { NextResponse } from "next/server";
import { UNDERLYINGS, UNDERLYING_IDS } from "@/lib/fno/lots";
import { OPTION_UNDERLYINGS, fetchOptionExpiries, istToday, upstoxToken } from "@/lib/upstox";

/**
 * The upcoming option expiries of every underlying the F&O analyzer knows, from the exchange's contract list (through Upstox), for the
 * expiry calendar page. Dates are the feed's own, never computed. An underlying the feed has nothing for comes back as `expiries: null`,
 * so the page can say so row by row; with no token every row is null.
 *
 *   GET /api/expiry-calendar  ->  { today, source: "live" | "unavailable", rows: [{ id, name, kind, lot, expiries: string[] | null }] }
 */
export async function GET() {
  const today = istToday();
  const token = upstoxToken();
  const base = (id: string) => ({ id, name: UNDERLYINGS[id].name, kind: UNDERLYINGS[id].kind });
  if (!token) {
    console.warn("[/api/expiry-calendar] UPSTOX_ANALYTICS_TOKEN is not set — serving unavailable");
    return NextResponse.json({ today, source: "unavailable", rows: UNDERLYING_IDS.map((id) => ({ ...base(id), lot: null, expiries: null })) });
  }
  const rows = await Promise.all(
    UNDERLYING_IDS.map(async (id) => {
      const key = OPTION_UNDERLYINGS[id];
      if (!key) return { ...base(id), lot: null, expiries: null };
      try {
        const { expiries, lotSizes } = await fetchOptionExpiries(token, key);
        if (expiries.length === 0) return { ...base(id), lot: null, expiries: null };
        return { ...base(id), lot: lotSizes[expiries[0]] ?? null, expiries };
      } catch (err) {
        console.error(`[/api/expiry-calendar] ${id} failed:`, err);
        return { ...base(id), lot: null, expiries: null };
      }
    })
  );
  const source = rows.some((r) => r.expiries) ? "live" : "unavailable";
  return NextResponse.json({ today, source, rows }, { headers: { "Cache-Control": "public, s-maxage=600" } });
}
