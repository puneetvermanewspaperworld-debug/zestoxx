"use client";

import { useEffect, useState } from "react";
import type { IvRankResponse } from "./iv-rank-response";

export type IvPercentile = Extract<IvRankResponse, { status: "ok" }>;

/**
 * The IV percentile of an underlying, for the option chain's bottom bar: the stored answer when /api/iv-rank says "ok", otherwise null (before 20
 * days of history, with no database, or for a chain that is simulated), so the bar shows it only when it is real. Asked once per underlying.
 */
export function useIvPercentile(underlying: string | null, enabled: boolean): IvPercentile | null {
  const [got, setGot] = useState<{ underlying: string; value: IvPercentile | null } | null>(null);
  useEffect(() => {
    if (!enabled || !underlying) return;
    let cancelled = false;
    fetch(`/api/iv-rank?${new URLSearchParams({ underlying })}`)
      .then((r) => (r.ok ? (r.json() as Promise<IvRankResponse>) : null))
      .then((d) => !cancelled && setGot({ underlying, value: d && d.status === "ok" ? d : null }))
      .catch(() => !cancelled && setGot({ underlying, value: null }));
    return () => {
      cancelled = true;
    };
  }, [underlying, enabled]);
  return enabled && got && got.underlying === underlying ? got.value : null;
}
