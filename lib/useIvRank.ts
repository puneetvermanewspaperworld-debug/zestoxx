"use client";

import { useEffect, useState } from "react";
import type { IvRankResponse } from "./iv-rank-response";

export type IvPercentile = Extract<IvRankResponse, { status: "ok" }>;

/** The whole answer of /api/iv-rank (ok, not enough days yet, or unavailable), or null before it has come, or when it is not asked for. */
export function useIvRankAnswer(underlying: string | null, enabled: boolean): IvRankResponse | null {
  const [got, setGot] = useState<{ underlying: string; value: IvRankResponse } | null>(null);
  useEffect(() => {
    if (!enabled || !underlying) return;
    let cancelled = false;
    fetch(`/api/iv-rank?${new URLSearchParams({ underlying })}`)
      .then((r) => (r.ok ? (r.json() as Promise<IvRankResponse>) : ({ status: "unavailable" } as IvRankResponse)))
      .then((d) => !cancelled && setGot({ underlying, value: d }))
      .catch(() => !cancelled && setGot({ underlying, value: { status: "unavailable" } }));
    return () => {
      cancelled = true;
    };
  }, [underlying, enabled]);
  return enabled && got && got.underlying === underlying ? got.value : null;
}

/**
 * The IV percentile of an underlying, for the option chain's bottom bar: the stored answer when /api/iv-rank says "ok", otherwise null (before 20
 * days of history, with no database, or for a chain that is simulated), so the bar shows it only when it is real. Asked once per underlying.
 */
export function useIvPercentile(underlying: string | null, enabled: boolean): IvPercentile | null {
  const answer = useIvRankAnswer(underlying, enabled);
  return answer && answer.status === "ok" ? answer : null;
}
