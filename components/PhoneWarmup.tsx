"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { preloadActionScreens, whenIdle } from "./action/ActionHost";
import { useScreenMode } from "@/lib/useScreenMode";

/**
 * On a phone: a few seconds after the page is up, and when the browser is idle, fetch (and read in) the code a tap is likely to need next, so that the tap does not
 * wait for it: the order, alert, GTT and note screens, the chart (its library is the biggest piece, and a chart opened from a row is a `router.push`, which prefetches
 * nothing by itself) and the chart page's own code. Nothing is shown or changed; nothing is asked of the server but the code.
 */
export default function PhoneWarmup() {
  const mode = useScreenMode();
  const router = useRouter();
  const phone = mode !== "wide";
  useEffect(() => {
    if (!phone) return;
    const t = setTimeout(() => {
      preloadActionScreens();
      whenIdle(() => void import("@/components/chart/ChartWithTools"));
      whenIdle(() => router.prefetch("/app/trade/NIFTY50"));
    }, 3000);
    return () => clearTimeout(t);
  }, [phone, router]);
  return null;
}
