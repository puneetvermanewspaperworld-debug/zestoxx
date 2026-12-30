"use client";

import { useEffect, useState } from "react";
import type { FuturesResponse, FuturesUnderlying } from "./futures";
import { pollWhileVisible } from "./visible-poll";

/**
 * The index futures figures for the futures card: /api/futures, asked again every `pollMs` while the page is in view. `null` until the first answer
 * for this underlying; a failed or unavailable answer is `{ source: "unavailable" }`, which the card shows as "Unavailable" (never a made-up figure).
 */
export type FuturesRead = FuturesResponse & { /** the moment this page got the answer (ms since the epoch): the card judges how old the figures are from it */ receivedAt: number };

export function useFutures(underlying: FuturesUnderlying, { enabled = true, pollMs = 10_000 }: { enabled?: boolean; pollMs?: number } = {}): FuturesRead | null {
  const [state, setState] = useState<{ u: FuturesUnderlying; data: FuturesRead } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = async () => {
      let data: FuturesResponse = { source: "unavailable" };
      try {
        const res = await fetch(`/api/futures?u=${underlying}`);
        if (res.ok) {
          const j = (await res.json()) as FuturesResponse;
          if (j && (j.source === "live" || j.source === "unavailable")) data = j;
        }
      } catch {
        // stays unavailable
      }
      if (!cancelled) setState({ u: underlying, data: { ...data, receivedAt: Date.now() } });
    };
    void load();
    const stop = pollWhileVisible(() => void load(), pollMs);
    return () => {
      cancelled = true;
      stop();
    };
  }, [underlying, enabled, pollMs]);
  return state?.u === underlying ? state.data : null;
}
