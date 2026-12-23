"use client";

import React from "react";
import UnderlyingSearch, { type QuoteOf } from "@/components/chain/UnderlyingSearch";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { typeOf } from "@/lib/symbols";
import { useVisitUnderlying } from "@/lib/visit-underlying";

/** The four indices that have weekly or monthly options, as quick choices; every other F&O stock or index is one search away. */
export const QUICK_UNDERLYINGS = [
  { id: "NIFTY50", label: "NIFTY 50" },
  { id: "BANKNIFTY", label: "BANK NIFTY" },
  { id: "FINNIFTY", label: "FINNIFTY" },
  { id: "MIDCPNIFTY", label: "MIDCPNIFTY" },
] as const;

/**
 * The one way to choose the underlying on Buildup, the Option chain and the F&O analyzer: a search box over every NSE stock and index that has options
 * (the exchange's instrument list), with the four indices as quick chips under it. The choice is the visit's (lib/visit-underlying.ts): the same on all
 * three pages, the Nifty 50 when nothing has been picked, and never one remembered from an earlier visit.
 */
export default function UnderlyingPicker({ chips = true, onPick }: { chips?: boolean; onPick?: (id: string) => void }) {
  const { live, chgFor, hasFeedQuote } = useZestoxx();
  const [selected, setSelected] = useVisitUnderlying();
  const quoteOf = (symbol: string): QuoteOf => {
    const real = hasFeedQuote(symbol) && live[symbol] > 0;
    return { price: real ? live[symbol] : null, pct: real ? chgFor(symbol) : null };
  };
  const pick = (id: string) => {
    setSelected(id);
    onPick?.(id);
  };
  return (
    <div data-testid="underlying-picker" className="space-y-2">
      <UnderlyingSearch selected={selected} quoteOf={quoteOf} typeOf={typeOf} onPick={pick} inline />
      {chips && (
        <div role="group" aria-label="Quick underlyings" className="flex flex-wrap gap-1.5">
          {QUICK_UNDERLYINGS.map((q) => (
            <button
              key={q.id}
              type="button"
              data-compact
              data-testid={`und-chip-${q.id}`}
              aria-pressed={selected === q.id}
              onClick={() => pick(q.id)}
              className={"min-h-[32px] rounded-full border px-2.5 text-[12px] font-medium " + (selected === q.id ? "border-primary-300 bg-primary-50 text-primary-700" : "border-slate-200 bg-surface text-slate-600")}
            >
              {q.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
