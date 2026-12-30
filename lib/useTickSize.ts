"use client";

import { useEffect, useState } from "react";

/**
 * The exchange's tick size for a share or ETF (from /api/tick-size), kept for the page's life: one read per symbol. Null until it is read, and when it
 * could not be (the caller then uses its default). A failed read is not kept, so the next screen that asks tries again.
 */
const known = new Map<string, number>();
const asking = new Map<string, Promise<void>>();

function load(symbol: string): Promise<void> {
  let p = asking.get(symbol);
  if (!p) {
    p = fetch(`/api/tick-size?symbol=${encodeURIComponent(symbol)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { tick?: number | null } | null) => {
        if (j && typeof j.tick === "number" && j.tick > 0) known.set(symbol, j.tick);
      })
      .catch(() => undefined)
      .finally(() => asking.delete(symbol));
    asking.set(symbol, p);
  }
  return p;
}

export function useTickSize(symbol: string): number | null {
  const [, again] = useState(0);
  useEffect(() => {
    if (!symbol || known.has(symbol)) return; // (no symbol: nothing to ask, as for an option contract)
    let live = true;
    void load(symbol).then(() => {
      if (live && known.has(symbol)) again((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [symbol]);
  return known.get(symbol) ?? null;
}
