"use client";

import React, { useEffect, useId, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, ChevronDown, Plus, Search, X } from "lucide-react";
import { useRowQuotes } from "@/components/phone/useRowQuotes";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { isChartableId } from "@/lib/dynamic-symbols";
import { SYMBOL_MAP } from "@/lib/symbols";
import { fmtFor, fmtSigned } from "@/lib/helpers";
import type { AssetType } from "@/lib/types";
import { MAX_STRIP, STRIP_DEVICE_LABEL, changePoints, openChartLabel, resetStrip, setStripAdd, setStripMove, setStripRemove, stripChartPath, stripLabel } from "@/lib/index-strip";
import { useScreenMode } from "@/lib/useScreenMode";
import { useIndexStrip } from "@/lib/useIndexStrip";
import { useMarketStatus } from "@/lib/useMarketStatus";
import type { SearchResult } from "@/lib/watchlists";

/** The pages the strip is on: the five tabs of a phone's tab bar (Explore also covers the analysis pages under it, which the tab bar files there). */
const STRIP_PAGES = ["watchlist", "orders", "portfolio", "explore", "account"];
export const stripShownOn = (pathname: string): boolean => STRIP_PAGES.includes(pathname.split("/")[2] ?? "");

/** an index level is points, so it has no rupee sign (a share's price keeps it, as everywhere else) */
const level = (id: string, price: number, type: AssetType): string => (type === "index" ? price.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : fmtFor(id, price, type));
const tone = (n: number | null) => (n == null || n === 0 ? "text-slate-500" : n > 0 ? "text-emerald-600" : "text-rose-500");

/**
 * The index strip: a slim line under a phone's header on the five main pages with the price and change of the indices (or symbols) you chose, two by
 * default (Nifty 50 and Bank Nifty). It reads the prices the app already holds, and asks for no more: the two defaults come from the app's own feed,
 * and any other symbol is priced by the same shared read as the watchlist. The chevron opens a panel to change it (up to six), saved on this device.
 * 48 px tall whatever the prices are doing (a figure has a fixed width), so nothing moves when they change.
 *
 * Tapping a whole cell opens that symbol's chart: the page the watchlist sheet's "View chart" opens (/app/trade/<symbol>), pushed on the history so Back
 * returns to the page you were on. The tap asks for nothing itself (the chart page loads its own data, as when it is opened from the watchlist). While the
 * panel is open (adding, removing, reordering) the cells do not navigate. A symbol with no chart, or one the feed does not know, is a plain cell.
 */
export default function IndexStrip() {
  const pathname = usePathname();
  const mode = useScreenMode();
  // the box is always there on a phone's main pages (its height reserved), and holds the strip once the screen is known to be a phone
  if (!stripShownOn(pathname)) return null;
  return <div data-testid="index-strip-slot" className="hidden shrink-0 phone:block phone:min-h-12">{mode !== "wide" && <Strip />}</div>;
}

function Strip() {
  const symbols = useIndexStrip() as string[];
  const quotes = useRowQuotes(symbols, { lastKnown: true });
  const market = useMarketStatus();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const router = useRouter();
  const { setSelected, quoteStateOf } = useZestoxx();
  const closed = market != null && !market.open;
  return (
    <div data-testid="index-strip" className="border-b border-slate-200 bg-surface">
      <div className="flex h-[calc(3rem-1px)] items-stretch">
        <ul data-testid="index-strip-list" aria-label="Indices" className="flex min-w-0 flex-1 overflow-x-auto">
          {symbols.length === 0 && (
            <li className="flex items-center px-3 text-[12px] text-slate-500" data-testid="index-strip-empty">
              No indices chosen. Open the panel to add some.
            </li>
          )}
          {symbols.map((s) => {
            const q = quotes[s];
            const pts = changePoints(q.price, q.changePct);
            const dayClosed = closed && q.type !== "crypto";
            const note = q.stamp ?? (dayClosed ? "Last close" : null);
            const t = q.asOf != null ? "text-slate-500" : tone(q.changePct);
            const up = (q.changePct ?? 0) > 0;
            const down = (q.changePct ?? 0) < 0;
            const spoken = q.price == null ? `${stripLabel(s)}, no price yet` : `${stripLabel(s)} ${level(s, q.price, q.type)}, ${up ? "up" : down ? "down" : "unchanged"} ${fmtSigned(pts, 2).replace(/^[+-]/, "")}, ${fmtSigned(q.changePct, 2).replace(/^[+-]/, "")} per cent${note ? `, ${note}` : ""}`;
            // the watchlist sheet's "View chart" is off for a symbol with no chart and for one the feed does not know; so is this
            const canOpen = isChartableId(s) && (!!SYMBOL_MAP[s] || quoteStateOf(s) !== "unknown");
            const descId = `${panelId}-${s.replace(/[^A-Za-z0-9]/g, "_")}`;
            const cell = (
              <>
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[12px] text-slate-600">{stripLabel(s)}</span>
                  <span data-testid={`strip-price-${s}`} className="font-mono text-[13px] font-semibold text-slate-900">
                    {q.price == null ? "--" : level(s, q.price, q.type)}
                  </span>
                </span>
                <span data-testid={`strip-chg-${s}`} className={"flex items-center justify-end gap-1 font-mono text-[12px] " + (pts == null ? "text-slate-500" : t)}>
                  {pts == null ? (
                    "--"
                  ) : (
                    <>
                      {up && <ArrowUp size={12} aria-hidden />}
                      {down && <ArrowDown size={12} aria-hidden />}
                      {fmtSigned(pts, 2)} ({fmtSigned(q.changePct, 2, "%")})
                    </>
                  )}
                </span>
                {note && (
                  <span data-testid={`strip-asof-${s}`} className="truncate text-right text-[12px] text-slate-500">
                    {note}
                  </span>
                )}
              </>
            );
            return (
              <li key={s} data-testid={`strip-item-${s}`} aria-label={canOpen ? undefined : spoken} className="flex min-w-[9.25rem] flex-1 border-r border-slate-100 leading-[1.15]">
                {canOpen ? (
                  <>
                    <button
                      type="button"
                      data-testid={`strip-open-${s}`}
                      aria-label={openChartLabel(s)}
                      aria-describedby={descId}
                      disabled={open}
                      onClick={() => (setSelected(s), router.push(stripChartPath(s)))}
                      className="flex min-h-11 w-full flex-col justify-center px-3 text-left leading-[1.15] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-700 disabled:cursor-default"
                    >
                      {cell}
                    </button>
                    <span id={descId} className="sr-only">
                      {spoken}
                    </span>
                  </>
                ) : (
                  <div className="flex w-full flex-col justify-center px-3">{cell}</div>
                )}
              </li>
            );
          })}
        </ul>
        <button type="button" data-compact data-testid="index-strip-toggle" aria-expanded={open} aria-controls={panelId} aria-label={open ? "Close the index strip settings" : "Change the indices in this strip"} onClick={() => setOpen((v) => !v)} className="flex w-11 shrink-0 flex-col items-center justify-center gap-0.5 border-l border-slate-100 text-slate-600">
          <span data-testid="index-strip-status" className="text-[12px] leading-none">{market == null ? "" : closed ? "Closed" : "Live"}</span>
          <ChevronDown size={16} aria-hidden className={"transition-transform " + (open ? "rotate-180" : "")} />
        </button>
      </div>
      {open && <Panel id={panelId} symbols={symbols} closed={closed} />}
    </div>
  );
}

/** The editing panel: the strip's symbols with move and remove, a search to add one, Reset to default, and the label that says where it is kept. */
function Panel({ id, symbols, closed }: { id: string; symbols: string[]; closed: boolean }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    const term = q.trim();
    if (!term) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/watchlist-search?q=${encodeURIComponent(term)}`);
        const data = r.ok ? await r.json() : { results: [] };
        if (!cancelled) setResults(data.results ?? []);
      } catch {
        if (!cancelled) setResults([]);
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  const shown = useMemo(() => (q.trim() ? results : []), [q, results]);
  const full = symbols.length >= MAX_STRIP;
  return (
    <div id={id} data-testid="index-strip-panel" className="max-h-[60dvh] space-y-2 overflow-y-auto border-t border-slate-200 px-3 py-2">
      <div className="flex items-center justify-between gap-2 text-[12px] text-slate-500">
        <span data-testid="index-strip-count">
          {symbols.length} of {MAX_STRIP} · <span data-testid="index-strip-device">{STRIP_DEVICE_LABEL}</span>
        </span>
        <span>{closed ? "Market Closed: last close" : "Market Open"}</span>
      </div>

      <ul data-testid="index-strip-edit">
        {symbols.map((s, i) => (
          <li key={s} data-testid={`strip-edit-${s}`} className="flex min-h-11 items-center justify-between gap-2 border-b border-slate-100 last:border-b-0">
            <span className="min-w-0 truncate text-[13px] text-slate-900">{stripLabel(s)}</span>
            <span className="flex shrink-0 items-center">
              <button type="button" aria-label={`Move ${stripLabel(s)} earlier`} disabled={i === 0} onClick={() => setStripMove(s, -1)} data-testid={`strip-up-${s}`} className="flex h-11 w-11 items-center justify-center text-slate-600 disabled:opacity-30">
                <ArrowUp size={17} aria-hidden />
              </button>
              <button type="button" aria-label={`Move ${stripLabel(s)} later`} disabled={i === symbols.length - 1} onClick={() => setStripMove(s, 1)} data-testid={`strip-down-${s}`} className="flex h-11 w-11 items-center justify-center text-slate-600 disabled:opacity-30">
                <ArrowDown size={17} aria-hidden />
              </button>
              <button type="button" aria-label={`Remove ${stripLabel(s)} from the strip`} onClick={() => setStripRemove(s)} data-testid={`strip-remove-${s}`} className="flex h-11 w-11 items-center justify-center text-rose-500">
                <X size={18} aria-hidden />
              </button>
            </span>
          </li>
        ))}
      </ul>

      <div className="relative">
        <div className="flex h-11 items-center gap-2 rounded-lg border border-slate-200 bg-surface px-3">
          <Search size={16} className="shrink-0 text-slate-400" aria-hidden />
          <input aria-label="Search an index or symbol to add to the strip" data-testid="strip-search-input" value={q} disabled={full} onChange={(e) => (setQ(e.target.value), setMessage(null))} placeholder={full ? `The strip holds ${MAX_STRIP}` : "Search indices or symbols to add"} autoCapitalize="off" autoCorrect="off" spellCheck={false} className="min-h-[44px] w-full bg-transparent text-slate-900 placeholder-slate-400 outline-none" />
        </div>
        {message && (
          <p role={message.kind === "error" ? "alert" : "status"} data-testid="strip-search-message" className={"mt-1 px-1 text-[12px] " + (message.kind === "error" ? "text-rose-500" : "text-emerald-600")}>
            {message.text}
          </p>
        )}
        {shown.length > 0 && (
          <ul data-testid="strip-results" className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-surface">
            {shown.map((r) => {
              const have = symbols.includes(r.symbol);
              return (
                <li key={r.symbol}>
                  <button
                    type="button"
                    disabled={have || full}
                    data-testid={`strip-result-${r.symbol}`}
                    onClick={() => {
                      const err = setStripAdd(r.symbol);
                      setMessage(err ? { kind: "error", text: err } : { kind: "ok", text: `${stripLabel(r.symbol)} added to the strip.` });
                      if (!err) {
                        setQ("");
                        setResults([]);
                      }
                    }}
                    className="flex min-h-[44px] w-full items-center justify-between gap-3 px-3 text-left disabled:opacity-50"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] text-slate-900">{stripLabel(r.symbol)}</span>
                      <span className="block truncate text-[12px] text-slate-500">{r.name}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 text-[12px] font-semibold text-primary-700">
                      {!have && <Plus size={13} aria-hidden />}
                      {have ? "Added" : "Add"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] text-slate-500">Saved on this device only. Another device or browser has its own strip.</p>
        <button type="button" onClick={() => (resetStrip(), setMessage(null))} data-testid="index-strip-reset" className="min-h-[44px] shrink-0 rounded-lg border border-slate-200 px-3 text-[13px] font-medium text-slate-700">
          Reset to default
        </button>
      </div>
    </div>
  );
}
