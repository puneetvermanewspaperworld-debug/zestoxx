"use client";

import React, { useEffect, useState } from "react";
import { Search, Plus, X } from "lucide-react";
import { SYMBOLS } from "@/lib/symbols";
import { fmtFor } from "@/lib/helpers";
import { useRowQuotes } from "@/components/phone/useRowQuotes";
import { isTradableId } from "@/lib/dynamic-symbols";
import type { SearchResult } from "@/lib/watchlists";

interface WatchlistProps {
  watchlist: string[];
  selected: string;
  onSelect: (id: string) => void;
  /** Returns an error message (a full list, a symbol the terminal cannot trade), or null when added. */
  onAdd: (id: string) => string | null;
  onRemove: (id: string) => void;
  compact?: boolean;
}

/** An instrument's name while a search result or a row has none yet. */
const nameOf = (symbol: string, names: Record<string, string>) => names[symbol] ?? symbol;

/**
 * The terminal's main list: any NSE stock or ETF from the instrument list (searched by name or symbol, beyond the twelve the terminal was built
 * around), each with its live price and day change. Indices other than the built-in ones cannot be charted or traded here, so the search does not offer them.
 */
export default function Watchlist({ watchlist, selected, onSelect, onAdd, onRemove, compact }: WatchlistProps) {
  const quotes = useRowQuotes(watchlist);
  const [q, setQ] = useState("");
  const [remote, setRemote] = useState<SearchResult[]>([]);
  const [more, setMore] = useState(false); // there are results beyond the ones shown
  const [expanded, setExpanded] = useState(false); // "Show more" was tapped: up to 100 results
  const [message, setMessage] = useState<string | null>(null);

  // the rest of the instrument list: asked for once two characters are typed, not on every key
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/watchlist-search?q=${encodeURIComponent(term)}${expanded ? "&limit=100" : ""}`);
        const data = r.ok ? await r.json() : { results: [] };
        if (!cancelled) {
          setRemote(data.results ?? []);
          setMore(!!data.more);
        }
      } catch {
        if (!cancelled) {
          setRemote([]);
          setMore(false);
        }
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, expanded]);

  const term = q.trim().toLowerCase();
  const builtIn = SYMBOLS.filter((s) => !watchlist.includes(s.id) && term && (s.id.toLowerCase().includes(term) || s.name.toLowerCase().includes(term))).map((s) => ({ id: s.id, name: s.name }));
  const seen = new Set(builtIn.map((o) => o.id));
  const fromList = (term.length >= 2 ? remote : [])
    .filter((r) => r.kind !== "index" && !watchlist.includes(r.symbol) && !seen.has(r.symbol))
    .map((r) => ({ id: r.symbol, name: r.name }));
  const options = [...builtIn, ...fromList].slice(0, expanded ? 100 : 25);

  return (
    <div className="flex h-full flex-col">
      {!compact && (
        <div className="px-3 pb-2 pt-3">
          <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5">
            <Search size={14} className="text-slate-400" />
            <input
              value={q}
              onChange={(e) => (setQ(e.target.value), setExpanded(false), setMessage(null))}
              placeholder="Add any NSE stock or ETF..."
              aria-label="Add a stock or ETF to the watchlist"
              data-testid="sidebar-search"
              className="w-full bg-transparent text-[13px] text-slate-900 placeholder-slate-400 outline-none"
            />
          </div>
          {message && (
            <p role="alert" data-testid="sidebar-search-message" className="mt-1 text-[11.5px] text-rose-500">
              {message}
            </p>
          )}
          {q && options.length > 0 && (
            <div data-testid="sidebar-results" className="mt-1 max-h-40 overflow-y-auto rounded-md border border-slate-200 bg-slate-50">
              {options.map((o) => (
                <button
                  key={o.id}
                  data-testid={`sidebar-result-${o.id}`}
                  onClick={() => {
                    const err = onAdd(o.id);
                    if (err) return setMessage(err);
                    setQ("");
                    setRemote([]);
                  }}
                  className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[12px] text-slate-900 hover:bg-primary-50"
                >
                  <span className="min-w-0">
                    <span className="block">{o.id}</span>
                    <span className="block truncate text-[10.5px] text-slate-400">{nameOf(o.id, { [o.id]: o.name })}</span>
                  </span>
                  <Plus size={13} className="shrink-0 text-primary-600" />
                </button>
              ))}
              {more && !expanded && (
                <button type="button" data-testid="sidebar-show-more" onClick={() => setExpanded(true)} className="w-full px-3 py-1.5 text-center text-[12px] font-semibold text-primary-600 hover:bg-primary-50">
                  Show more
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {watchlist.map((id) => {
          const row = quotes[id];
          // an index Zestoxx cannot chart (India VIX, say) is a quote-only row: it shows its price and can be removed, but is not selectable
          const canSelect = isTradableId(id);
          const isSel = canSelect && id === selected;
          const chg = row?.changePct ?? null;
          return (
            <div
              key={id}
              data-testid={`sidebar-row-${id}`}
              onClick={() => canSelect && onSelect(id)}
              className={
                "group mb-1 flex items-center justify-between rounded-md px-2.5 py-2 " +
                (canSelect ? "cursor-pointer " : "") +
                (isSel ? "bg-primary-50 ring-1 ring-primary-200" : canSelect ? "hover:bg-slate-50" : "")
              }
            >
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium text-slate-900">{id.replace(/^IDX /, "")}</div>
                {!compact && <div className="truncate text-[10.5px] text-slate-400">{row?.name ?? id}</div>}
              </div>
              <div className="flex items-center gap-2">
                <div className="text-right">
                  <div className="font-mono text-[12.5px] text-slate-900">{row?.price == null ? "--" : fmtFor(id, row.price, row.type)}</div>
                  <div className={"font-mono text-[11px] " + (chg == null ? "text-slate-400" : chg >= 0 ? "text-emerald-500" : "text-rose-500")}>
                    {chg == null ? "--" : `${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`}
                  </div>
                </div>
                {!compact && (
                  <button
                    aria-label={`Remove ${id} from the watchlist`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(id);
                    }}
                    className="opacity-0 transition-opacity focus:opacity-100 group-hover:opacity-100"
                  >
                    <X size={13} className="text-slate-400 hover:text-rose-500" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
