"use client";

import { useEffect } from "react";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { checkAgainstCandles } from "@/lib/alerts/store";
import type { FrameId } from "@/lib/technicals/frames";
import type { TBar } from "@/lib/technicals/indicators";

/**
 * Checks this symbol's indicator and breakout alerts against the closed candles the Technicals page already loaded, and says once when one fires.
 * It asks for nothing: `closed` is what the page worked out for the time frame on screen. An alert made for another time frame is not looked at.
 * Nothing is checked while the tab is hidden; coming back to it checks again.
 */
export function useCandleAlerts(symbol: string, frame: FrameId, closed: readonly TBar[] | null): void {
  const { notify } = useZestoxx();
  useEffect(() => {
    if (!closed || closed.length === 0) return;
    const look = () => {
      if (document.visibilityState !== "visible") return;
      for (const text of checkAgainstCandles(symbol, frame, closed)) notify(text);
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [symbol, frame, closed, notify]);
}
