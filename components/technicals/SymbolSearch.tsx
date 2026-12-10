"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { shortName } from "@/lib/technicals/home";
import type { SearchResult } from "@/lib/watchlists";

/**
 * The search box of Technicals. It asks the app's one symbol search (/api/watchlist-search: every NSE stock, ETF and index) and lists the matches under the
 * box, in the page itself rather than over it, so the keyboard of a phone does not cover them and the page scrolls to the rest. Nothing is asked before
 * something is typed. A match is picked by a tap, or the first one by Enter.
 */
export default function SymbolSearch({
  onPick,
  autoFocus = false,
  onQueryChange,
  testId = "tech-search",
}: {
  onPick: (symbol: string, name: string) => void;
  /** the field takes the cursor when it appears: only where the reader has just asked for the search (it raises the keyboard of a phone) */
  autoFocus?: boolean;
  onQueryChange?: (text: string) => void;
  testId?: string;
}) {
  const [q, setQ] = useState("");
  const [expanded, setExpanded] = useState(false); // "Show more" was tapped: up to 100 matches
  const [found, setFound] = useState<{ term: string; results: SearchResult[]; more: boolean; failed: boolean } | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const listId = useId();
  const term = q.trim();

  useEffect(() => {
    if (!term) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      let next: { term: string; results: SearchResult[]; more: boolean; failed: boolean };
      try {
        const r = await fetch(`/api/watchlist-search?q=${encodeURIComponent(term)}${expanded ? "&limit=100" : ""}`);
        const data = r.ok ? await r.json() : null;
        next = data && Array.isArray(data.results) ? { term, results: data.results as SearchResult[], more: !!data.more, failed: false } : { term, results: [], more: false, failed: true };
      } catch {
        next = { term, results: [], more: false, failed: true };
      }
      if (!cancelled) setFound(next);
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [term, expanded]);

  const change = (text: string) => {
    setQ(text);
    setExpanded(false);
    onQueryChange?.(text);
  };
  // (matches of an earlier word are not shown under a later one: until the answer for this one is in, it says it is searching)
  const current = term && found && found.term === term ? found : null;

  return (
    <div data-testid={testId} role="search">
      <div className="flex h-12 items-center gap-2 rounded-xl border border-slate-300 bg-surface px-3 focus-within:border-primary">
        <Search size={17} className="shrink-0 text-slate-500" aria-hidden />
        <input
          ref={input}
          autoFocus={autoFocus}
          data-testid={`${testId}-input`}
          aria-label="Search any NSE stock, ETF or index"
          aria-controls={listId}
          type="text"
          inputMode="search"
          enterKeyHint="search"
          value={q}
          onChange={(e) => change(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && current && current.results.length > 0) onPick(current.results[0].symbol, current.results[0].name);
          }}
          placeholder="Search a stock, ETF or index"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={40}
          className="min-w-0 flex-1 bg-transparent text-[16px] text-slate-900 outline-none placeholder:text-slate-500"
        />
        {q && (
          <button
            type="button"
            aria-label="Clear the search"
            data-testid={`${testId}-clear`}
            onClick={() => {
              change("");
              input.current?.focus();
            }}
            className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center text-slate-600"
          >
            <X size={17} aria-hidden />
          </button>
        )}
      </div>

      <div id={listId} aria-live="polite" className="mt-2">
        {term && !current && (
          <p data-testid={`${testId}-searching`} className="px-1 py-2 text-[13px] text-slate-600">
            Searching…
          </p>
        )}
        {current && current.failed && (
          <p data-testid={`${testId}-error`} role="alert" className="px-1 py-2 text-[13px] text-slate-700">
            The search is not answering right now. Nothing is shown in its place; try again in a moment.
          </p>
        )}
        {current && !current.failed && current.results.length === 0 && (
          <p data-testid={`${testId}-empty`} className="rounded-xl border border-slate-200 bg-surface px-3 py-3 text-[13.5px] text-slate-700">
            No NSE stock, ETF or index matches “{term}”. Stocks listed only on the BSE are not covered.
          </p>
        )}
        {current && !current.failed && current.results.length > 0 && (
          <>
            <ul data-testid={`${testId}-results`} className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-surface">
              {current.results.map((r) => (
                <li key={r.symbol}>
                  <button type="button" data-testid={`${testId}-result-${r.symbol}`} onClick={() => onPick(r.symbol, r.name)} className="flex min-h-[52px] w-full items-center justify-between gap-3 px-3 py-1.5 text-left">
                    <span className="min-w-0">
                      <span className="block truncate text-[14px] font-semibold text-slate-900">{shortName(r.symbol)}</span>
                      <span className="block truncate text-[12px] text-slate-600">{r.name}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {r.kind !== "equity" && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">{r.kind === "etf" ? "ETF" : "Index"}</span>}
                      {r.fno && <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-on-accent">F&amp;O</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {current.more && !expanded && (
              <button type="button" data-testid={`${testId}-more`} onClick={() => setExpanded(true)} className="mt-1 flex min-h-[44px] w-full items-center justify-center text-[13px] font-semibold text-primary-600">
                Show more
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
