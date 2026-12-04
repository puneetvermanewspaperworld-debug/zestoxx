import { NextResponse } from "next/server";
import { ivRankResponse } from "@/lib/iv-rank-response";
import { prismaIvStore } from "@/lib/iv-store";

/**
 * The IV percentile of an underlying's at-the-money IV over the days the daily ingest has stored (table IvDay), for the option chain's bottom bar.
 *
 *   GET /api/iv-rank?underlying=NIFTY -> { status: "ok", percentile, rank, days, date, current }
 *                                     or { status: "not-enough-data", days, needed } or { status: "unavailable" }
 *
 * The history grows once a day, so an answer may be kept for ten minutes. A database that does not answer is "unavailable", never an error.
 */
export async function GET(request: Request) {
  const underlying = new URL(request.url).searchParams.get("underlying");
  const body = await ivRankResponse(prismaIvStore, underlying);
  return NextResponse.json(body, { headers: { "Cache-Control": body.status === "unavailable" ? "no-store" : "public, s-maxage=600" } });
}
