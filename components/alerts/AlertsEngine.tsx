"use client";

import { useEffect, useRef } from "react";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { checkPrice } from "@/lib/alerts/evaluate";
import { fire, getAlerts } from "@/lib/alerts/store";

/** how often the price alerts are looked at, while the tab is in view: the same beat as the app's own check of resting orders */
export const CHECK_EVERY_MS = 2000;

/**
 * Checks the price alerts of this device (lib/alerts) against the prices the app already holds, and says so once when one fires. It makes no request of
 * its own: `live` and the previous close are what the app's own price feed has already put in memory. It looks only while the tab is visible, and a real
 * price is a quote from the feed (`hasFeedQuote`): a symbol with none never fires. Candle alerts are not here: they are checked by the Technicals page
 * (components/alerts/useCandleAlerts.ts), because only that page has the candles.
 */
export default function AlertsEngine() {
  const { live, prevCloseFor, hasFeedQuote, notify } = useZestoxx();
  const now = useRef({ live, prevCloseFor, hasFeedQuote, notify });
  useEffect(() => {
    now.current = { live, prevCloseFor, hasFeedQuote, notify };
  });

  useEffect(() => {
    const look = () => {
      if (document.visibilityState !== "visible") return;
      const cur = now.current;
      for (const a of getAlerts()) {
        if (a.status !== "active" || (a.spec.kind !== "level" && a.spec.kind !== "move")) continue;
        const real = cur.hasFeedQuote(a.symbol);
        const price = real ? (cur.live[a.symbol] ?? null) : null;
        const prevClose = real ? cur.prevCloseFor(a.symbol) : null;
        const hit = checkPrice(a, { price, prevClose }, Date.now());
        if (hit && fire(a.id, hit)) cur.notify(hit.text);
      }
    };
    const timer = setInterval(look, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", look);
    look();
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);

  return null;
}
