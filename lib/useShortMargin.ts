"use client";

import { useEffect, useState } from "react";
import type { UpstoxMargin } from "./margin";

/**
 * Upstox's margin for selling `qty` of one option contract, asked once for each key and quantity (it does not poll: the figure is a one-off answer for the
 * ticket, and it is asked only when the ticket is for a sale of something not held). `margin` is null until it is known and when Upstox gave none;
 * `settled` is true once the question has been answered either way, so the screen says "not available" only when it really is.
 */
export function useShortMargin(key: string | undefined, qty: number | null, enabled: boolean): { margin: UpstoxMargin | null; settled: boolean } {
  const [state, setState] = useState<{ ask: string; margin: UpstoxMargin | null } | null>(null);
  const ask = enabled && key && qty != null && qty >= 1 ? `${key}|${qty}` : null;

  useEffect(() => {
    if (!ask || !key || qty == null) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      let margin: UpstoxMargin | null = null;
      try {
        const res = await fetch(`/api/margin?key=${encodeURIComponent(key)}&qty=${qty}`);
        const data = res.ok ? await res.json() : null;
        if (data?.source === "live" && typeof data.required === "number" && data.required > 0) margin = { required: data.required, span: data.span ?? null, exposure: data.exposure ?? null };
      } catch {
        // treated as unavailable
      }
      if (!cancelled) setState({ ask, margin });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ask, key, qty]);

  const settled = ask != null && state?.ask === ask;
  return { margin: settled ? state.margin : null, settled };
}
