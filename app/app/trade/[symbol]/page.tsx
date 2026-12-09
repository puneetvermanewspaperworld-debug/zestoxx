import { notFound } from "next/navigation";
import TradeView from "@/components/views/TradeView";
import { SYMBOLS } from "@/lib/symbols";
import { isChartableId } from "@/lib/dynamic-symbols";

export function generateStaticParams() {
  return SYMBOLS.map((s) => ({ symbol: s.id }));
}

export default async function TradeSymbolPage({
  params,
}: {
  params: Promise<{ symbol: string }>;
}) {
  const { symbol } = await params;
  // (an index id has spaces in it: "IDX NIFTY IT" arrives as "IDX%20NIFTY%20IT")
  let upper: string | undefined;
  try {
    upper = symbol ? decodeURIComponent(symbol).toUpperCase() : undefined;
  } catch {
    upper = undefined;
  }
  // the twelve built-in symbols are built ahead; any other NSE equity or ETF, and any index, is rendered on demand, its quote and candles fetched by the page
  if (!upper || !isChartableId(upper)) notFound();
  return <TradeView symbol={upper} />;
}
