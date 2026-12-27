import { NextResponse } from "next/server";
import { BudgetUsedError } from "@/lib/fresh";
import { fetchShortMargin, isDerivativeKey, upstoxToken } from "@/lib/upstox";

/**
 * Upstox's margin for selling one option contract: the figure the broker's own calculator gives, never an estimate of ours.
 *
 * GET /api/margin?key=NSE_FO|53750&qty=75  ->  { source: "live", required, span, exposure } or { source: "unavailable" }
 *
 * "unavailable" is a 200 (no token, a pause after a 429, the call budget nearly used, an answer without a figure): the ticket then says
 * "Margin for this is not available in paper trading." Nothing here places an order or reads an account.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const key = params.get("key") ?? "";
  const qtyText = params.get("qty") ?? "";
  const qty = /^\d{1,7}$/.test(qtyText) ? Number(qtyText) : 0;
  if (!isDerivativeKey(key) || qty < 1) return NextResponse.json({ error: "bad instrument key or quantity" }, { status: 400 });

  const token = upstoxToken();
  if (!token) {
    console.warn("[/api/margin] UPSTOX_ANALYTICS_TOKEN is not set — serving unavailable");
    return NextResponse.json({ source: "unavailable" });
  }
  try {
    const m = await fetchShortMargin(token, key, qty);
    return NextResponse.json({ source: "live", required: m.required, span: m.span, exposure: m.exposure }, { headers: { "Cache-Control": "public, s-maxage=30" } });
  } catch (err) {
    if (!(err instanceof BudgetUsedError)) console.error(`[/api/margin] ${key} failed:`, err);
    return NextResponse.json({ source: "unavailable" });
  }
}
