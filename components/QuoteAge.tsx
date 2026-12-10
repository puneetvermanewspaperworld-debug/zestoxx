"use client";

import { useEffect, useState } from "react";
import { quoteAgeLabel } from "@/lib/quote-age";

/**
 * "as of 10:04:12": when the price beside it was really read, shown only once it is older than 10 s (the call budget is nearly used, the feed is not
 * answering, the tab was asleep). A current price shows nothing; a price with no time shows nothing either, there is nothing to say.
 */
export default function QuoteAge({ at, className = "", testId = "quote-asof" }: { at: number | undefined; className?: string; testId?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 2000);
    return () => clearInterval(t);
  }, []);
  const label = quoteAgeLabel(at, now);
  if (!label) return null;
  return (
    <span data-testid={testId} className={"rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 " + className}>
      {label}
    </span>
  );
}
