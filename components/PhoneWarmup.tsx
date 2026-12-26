"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { preloadActionScreens, whenIdle } from "./action/ActionHost";
import { useScreenMode } from "@/lib/useScreenMode";

/** the screens a tap leads on from to an order screen or a chart; the heavy analysis pages are left to finish their own work */
const FROM = ["/app/watchlist", "/app/orders", "/app/portfolio", "/app/explore", "/app/account"];
let done = false;

/**
 * On a phone, on the bottom bar's screens: a few seconds after the page is up, and when the browser is idle, fetch (and read in) the code a tap is likely to need next, so that the tap does not
 * wait for it: the order, alert, GTT and note screens, the chart (its library is the biggest piece, and a chart opened from a row is a `router.push`, which prefetches
 * nothing by itself) and the chart page's own code. Nothing is shown or changed; nothing is asked of the server but the code.
 */
export default function PhoneWarmup() {
  const mode = useScreenMode();
  const router = useRouter();
  const phone = mode !== "wide";
  const from = FROM.includes(usePathname());
  useEffect(() => {
    if (!phone || !from || done) return;
    const t = setTimeout(() => {
      done = true;
      preloadActionScreens();
      whenIdle(() => void import("@/components/chart/ChartWithTools"));
      whenIdle(() => router.prefetch("/app/trade/NIFTY50"));
    }, 3000);
    return () => clearTimeout(t);
  }, [phone, from, router]);
  return null;
}
