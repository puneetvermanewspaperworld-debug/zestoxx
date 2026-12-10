"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useZestoxx } from "@/components/ZestoxxProvider";
import SymbolSearch from "@/components/technicals/SymbolSearch";
import { QUICK, shortName, technicalsPath, watchlistChoices } from "@/lib/technicals/home";
import { useRecents } from "@/components/technicals/useRecents";
import { rememberSearch, saveRecents } from "@/lib/technicals/recents";

/**
 * Technicals, before a symbol is chosen: a search box for any NSE stock, ETF or index, and under it (until something is typed) the three main indices, the
 * last five symbols searched for on this device, and the symbols in the watchlist. Nothing here asks the market for anything: no candles, no prices, and no
 * search until something is typed. A list that has nothing in it is not shown.
 */
const chip = "flex min-h-[44px] items-center justify-center rounded-lg border border-slate-200 bg-surface px-3 text-[13px] font-semibold text-slate-800";

export default function TechnicalsHome() {
  const router = useRouter();
  const { watchlist } = useZestoxx();
  const [typing, setTyping] = useState(false);
  const recents = useRecents(); // (from this device's storage: none until the page is on screen)
  const mine = useMemo(() => watchlistChoices(watchlist), [watchlist]);

  const open = (symbol: string, name: string) => {
    rememberSearch({ symbol, name });
    router.push(technicalsPath(symbol));
  };

  return (
    <div data-testid="technicals-home" className="mx-auto max-w-xl space-y-4 pb-4">
      <div>
        <h1 className="font-display text-[20px] font-semibold leading-tight text-slate-900">Technicals</h1>
        <p className="mt-1 text-[13px] leading-snug text-slate-600">Averages, pivot levels, breakouts and dated events for any NSE stock, ETF or index. Educational data, not a recommendation.</p>
      </div>

      <SymbolSearch onPick={open} onQueryChange={(t) => setTyping(t.trim().length > 0)} />

      {!typing && (
        <>
          <section aria-labelledby="th-main" data-testid="th-main">
            <h2 id="th-main" className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-slate-600">
              Main indices
            </h2>
            <div className="grid grid-cols-3 gap-1.5">
              {QUICK.map((q) => (
                <Link key={q.symbol} href={technicalsPath(q.symbol)} prefetch={false} data-testid={`th-quick-${q.symbol}`} className={chip}>
                  {q.label}
                </Link>
              ))}
            </div>
          </section>

          {recents.length > 0 && (
            <section aria-labelledby="th-recent" data-testid="th-recent">
              <div className="mb-1.5 flex items-center justify-between">
                <h2 id="th-recent" className="text-[12px] font-semibold uppercase tracking-wide text-slate-600">
                  Recent searches
                </h2>
                <button
                  type="button"
                  data-testid="th-recent-clear"
                  onClick={() => {
                    saveRecents([]);
                  }}
                  className="-mr-2 flex min-h-[44px] min-w-[44px] items-center justify-center px-3 text-[13px] font-semibold text-primary-600"
                >
                  Clear
                </button>
              </div>
              <ul className="flex flex-wrap gap-1.5">
                {recents.map((r) => (
                  <li key={r.symbol}>
                    <button type="button" data-testid={`th-recent-${r.symbol}`} title={r.name} onClick={() => open(r.symbol, r.name)} className={chip}>
                      {shortName(r.symbol)}
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-[11.5px] text-slate-600">Kept on this device only.</p>
            </section>
          )}

          {mine.length > 0 && (
            <section aria-labelledby="th-watch" data-testid="th-watchlist">
              <h2 id="th-watch" className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-slate-600">
                Your watchlist
              </h2>
              <ul className="flex flex-wrap gap-1.5">
                {mine.map((w) => (
                  <li key={w.symbol}>
                    <Link href={technicalsPath(w.symbol)} prefetch={false} data-testid={`th-watch-${w.symbol}`} title={w.name} className={chip}>
                      {shortName(w.symbol)}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <p className="px-1 text-[11.5px] leading-snug text-slate-600">
        Worked out in your browser from the candles the chart uses. Not investment advice. <Link href="/data-sources" className="underline">Data sources</Link>
      </p>
    </div>
  );
}
