import { notFound } from "next/navigation";
import TechnicalsView from "@/components/views/TechnicalsView";
import { isChartableId } from "@/lib/dynamic-symbols";

export const metadata = { title: "Technicals" };

export default async function TechnicalsPage({ params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  // (an index id has spaces in it: "IDX NIFTY IT" arrives as "IDX%20NIFTY%20IT")
  let upper: string | undefined;
  try {
    upper = symbol ? decodeURIComponent(symbol).toUpperCase() : undefined;
  } catch {
    upper = undefined;
  }
  // any symbol that can open a chart can open its technicals: the twelve built in, any NSE equity or ETF, any index
  if (!upper || !isChartableId(upper)) notFound();
  return <TechnicalsView symbol={upper} />;
}
