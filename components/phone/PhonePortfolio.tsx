"use client";

import React, { useMemo, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import PrivacyEye from "@/components/PrivacyEye";
import { usePrivacy } from "@/components/usePrivacy";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { useAction } from "@/components/action/useAction";
import { contractFromHolding, displayName } from "@/lib/contract";
import { fmt, fmtINR, istClock } from "@/lib/helpers";
import { stopLabel } from "@/lib/stops";
import { maskPnl, maskValue } from "@/lib/privacy";
import { dayReport, holdingsAnalytics } from "@/lib/portfolio-report";
import { PF_SORT_KEY, describeSort, nextSort, readSort, sortRows, type SortKey, type SortState } from "@/lib/portfolio-sort";
import { EQUITY_SETTLEMENT_DAYS, splitHoldings } from "@/lib/settlement";
import { typeOf } from "@/lib/symbols";
import { ArrowDownUp, Search, X } from "lucide-react";
import PhoneTabs from "./PhoneTabs";
import { ActionSheet, SortSheet } from "./PortfolioSheets";
import { AnalyticsView, DayPnlView, signedINR } from "./PortfolioSubViews";

type Tab = "holdings" | "positions";

// the sort is kept on this device, and read through a store so the first paint matches the server's (A to Z)
const SORT_EVENT = "zestoxx:pf-sort";
let sortMemory: string | null = null; // where it is kept for the visit when the browser will not store it
const readSortRaw = (): string | null => {
  try {
    return window.localStorage.getItem(PF_SORT_KEY) ?? sortMemory;
  } catch {
    return sortMemory;
  }
};
const subscribeSort = (cb: () => void) => {
  window.addEventListener(SORT_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(SORT_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
};
const tone = (n: number) => (n > 0 ? "text-emerald-600" : n < 0 ? "text-rose-500" : "text-slate-500");
const signedPct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}%`;

/**
 * The portfolio on a phone: Holdings (delivery shares from earlier days that have settled) and Positions (what was bought and has not settled
 * yet, with T+1 today's trades, and every option or futures contract). The eye icon hides the portfolio's value as **** and profit and loss as
 * ***, here and everywhere else they are shown; the choice is remembered on this device.
 *
 * Under the tabs is one toolbar: a search icon (it opens a field), a sort icon (it opens the Sort sheet) and, at the right, "Analytics" on Holdings
 * or "P&L" on Positions, which open a sub-view with a way back. A row is two lines (name and profit and loss; last price and the day's change)
 * and a small labelled line (quantity at average price, and what it cost). Tapping a row opens a sheet with its actions: Exit, Add, Add
 * stop-loss and Add target, each the existing order screen filled in.
 */
export default function PhonePortfolio() {
  const { holdings, orderLog, live, openOrders, prevCloseFor, hasFeedQuote } = useZestoxx();
  const { openAction } = useAction();
  const [none, setNone] = useState<string | null>(null);
  const { hidden } = usePrivacy();
  // a link from an action screen's result can name the tab (?tab=positions): shares bought today are Positions until they settle
  const named = useSearchParams().get("tab");
  const [tab, setTab] = useState<Tab>(named === "positions" ? "positions" : "holdings");
  const [view, setView] = useState<"list" | "sub">("list");
  const [find, setFind] = useState("");
  const [searching, setSearching] = useState(false);
  const sortRaw = useSyncExternalStore(subscribeSort, readSortRaw, () => null);
  const sort = useMemo(() => readSort(sortRaw), [sortRaw]);
  const [sorting, setSorting] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const today = istClock().date;

  const saveSort = (next: SortState | null) => {
    sortMemory = next ? JSON.stringify(next) : null;
    try {
      if (next) window.localStorage.setItem(PF_SORT_KEY, sortMemory!);
      else window.localStorage.removeItem(PF_SORT_KEY);
    } catch {
      // not stored: it lasts for the visit
    }
    window.dispatchEvent(new Event(SORT_EVENT));
  };

  const split = useMemo(() => splitHoldings(holdings, orderLog, today), [holdings, orderLog, today]);
  // An option contract with no mark yet (feed still loading) counts at cost, not NaN.
  const mark = (id: string, avg: number) => live[id] ?? avg;
  const rows = (items: { id: string; qty: number; avgPrice: number }[]) =>
    items.map((h) => {
      const last = mark(h.id, h.avgPrice);
      // the day's change needs a previous close from a feed; without one it is not shown (never shown as 0)
      const prev = hasFeedQuote(h.id) ? prevCloseFor(h.id) : 0;
      const invested = h.qty * h.avgPrice;
      const pnl = (last - h.avgPrice) * h.qty;
      return { ...h, name: displayName(h.id), last, prev: prev > 0 ? prev : null, invested, value: h.qty * last, pnl, pnlpct: invested > 0 ? (pnl / invested) * 100 : null, chg: prev > 0 ? ((last - prev) / prev) * 100 : null, ltp: last };
    });
  const held = rows(Object.entries(split.holdings).map(([id, h]) => ({ id, ...h })));
  const pos = rows(split.positions);
  // the line above the list: what the settled holdings cost, what they are worth now, and the difference (the virtual cash and the total are under Account → Virtual funds)
  const invested = held.reduce((s, r) => s + r.invested, 0);
  const current = held.reduce((s, r) => s + r.value, 0);
  const heldPnl = held.reduce((s, r) => s + r.pnl, 0);
  const heldPct = invested > 0 ? (heldPnl / invested) * 100 : null;

  const tabRows = tab === "holdings" ? held : pos;
  const term = find.trim().toLowerCase();
  const shown = sortRows(
    tabRows.filter((r) => !term || r.name.toLowerCase().includes(term)),
    sort
  );
  const analytics = useMemo(
    () => holdingsAnalytics(held.map((r) => ({ id: r.id, name: r.name, qty: r.qty, avgPrice: r.avgPrice, last: r.last, prevClose: r.prev }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [split, live, prevCloseFor, hasFeedQuote]
  );
  const report = useMemo(
    () => dayReport(orderLog, pos.map((r) => ({ id: r.id, name: r.name, qty: r.qty, avgPrice: r.avgPrice, last: r.last })), today, 0, displayName),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orderLog, split, live, today]
  );

  const changeTab = (t: Tab) => {
    setTab(t);
    setView("list");
    setActing(null);
  };

  // Exit sells everything held of that symbol or contract; Add buys more. Both open the same screen as Buy and Sell, filled in.
  const trade = (id: string, side: "buy" | "sell") => {
    setActing(null);
    const total = holdings[id]?.qty ?? 0;
    if (side === "sell" && !(total >= 1)) return setNone(`You don't hold ${displayName(id)} now, so there is nothing to exit.`);
    setNone(null);
    const c = contractFromHolding(id, istClock().date);
    if (c) return openAction({ kind: "option", ...c, side });
    openAction(side === "sell" ? { kind: "order", symbol: id, side, qty: total } : { kind: "order", symbol: id, side });
  };
  // Add stop-loss / Add target open the order screen on a sale of what is held, on that choice, filled in. Shares only (a contract has no price to watch).
  const exitOn = (id: string, mode: "stoploss" | "target") => {
    setActing(null);
    const total = holdings[id]?.qty ?? 0;
    if (!(total >= 1)) return setNone(`You don't hold ${displayName(id)} now, so there is nothing to protect.`);
    setNone(null);
    openAction({ kind: "order", symbol: id, side: "sell", qty: total, mode });
  };

  const actingRow = acting ? tabRows.find((r) => r.id === acting) : null;
  const subLabel = tab === "holdings" ? "Analytics" : "P&L";
  const iconBtn = "relative flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-surface text-slate-600";

  return (
    <div className="space-y-2.5" data-testid="phone-portfolio">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-[20px] font-semibold text-slate-900">Portfolio</h1>
        <PrivacyEye />
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-surface">
        <PhoneTabs label="Portfolio sections" testId="pf-tab" value={tab} onChange={changeTab} tabs={[{ id: "holdings", label: "Holdings", count: held.length }, { id: "positions", label: "Positions", count: pos.length }]} />
      </div>

      {view === "sub" && tab === "holdings" && <AnalyticsView a={analytics} hidden={hidden} onBack={() => setView("list")} />}
      {view === "sub" && tab === "positions" && <DayPnlView report={report} hidden={hidden} onBack={() => setView("list")} />}

      {view === "list" && (
        <>
          {tab === "holdings" && held.length > 0 && (
            <dl data-testid="pf-summary" className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-surface px-3 py-2">
              <div>
                <dt className="text-[12px] text-slate-500">Invested</dt>
                <dd data-testid="pf-invested" className="font-mono text-[13px] font-semibold text-slate-900">{maskValue(fmtINR(invested), hidden)}</dd>
              </div>
              <div>
                <dt className="text-[12px] text-slate-500">Current value</dt>
                <dd data-testid="pf-current" className="font-mono text-[13px] font-semibold text-slate-900">{maskValue(fmtINR(current), hidden)}</dd>
              </div>
              <div>
                <dt className="text-[12px] text-slate-500">P&amp;L</dt>
                <dd data-testid="pf-sum-pnl" className={"font-mono text-[13px] font-semibold " + (hidden ? "text-slate-500" : tone(heldPnl))}>
                  {maskPnl(signedINR(heldPnl) + (heldPct == null ? "" : ` (${signedPct(heldPct)})`), hidden)}
                </dd>
              </div>
            </dl>
          )}

          {/* one compact toolbar: search, sort, and the sub-view's button at the right */}
          <div data-testid="pf-toolbar" className="flex items-center gap-2">
            <button type="button" data-testid="pf-search-toggle" aria-label={searching ? "Close search" : `Search your ${tab}`} aria-expanded={searching} onClick={() => (setSearching((v) => !v), searching && setFind(""))} className={iconBtn + (searching || term ? " border-primary-300 text-primary-700" : "")}>
              <Search size={17} aria-hidden />
            </button>
            <button type="button" data-testid="pf-sort" aria-label={`${describeSort(sort)}. Open the sort choices`} onClick={() => setSorting(true)} className={iconBtn + (sort ? " border-primary-300 text-primary-700" : "")}>
              <ArrowDownUp size={17} aria-hidden />
              {sort && <span data-testid="pf-sort-dot" aria-hidden className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary-500" />}
            </button>
            <button type="button" data-testid={tab === "holdings" ? "pf-analytics-btn" : "pf-pnl-btn"} onClick={() => setView("sub")} className="ml-auto flex min-h-[44px] items-center rounded-lg border border-primary-200 bg-surface px-4 text-[13px] font-semibold text-primary-700">
              {subLabel}
            </button>
          </div>
          {searching && (
            <div className="flex h-11 items-center gap-2 rounded-lg border border-slate-200 bg-surface px-3">
              <Search size={16} className="shrink-0 text-slate-400" aria-hidden />
              <input autoFocus aria-label={`Search your ${tab}`} data-testid="pf-search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search" autoCapitalize="off" autoCorrect="off" spellCheck={false} className="min-h-[44px] w-full bg-transparent text-slate-900 placeholder-slate-400 outline-none" />
              {find && (
                <button type="button" data-testid="pf-search-clear" aria-label="Clear the search" onClick={() => setFind("")} className="flex h-11 w-11 shrink-0 items-center justify-center text-slate-400">
                  <X size={16} aria-hidden />
                </button>
              )}
            </div>
          )}

          <p data-testid="settlement-note" className="px-1 text-[12px] leading-relaxed text-slate-500">
            {tab === "holdings"
              ? `Delivery shares from earlier days that have settled. Shares settle ${EQUITY_SETTLEMENT_DAYS === 1 ? "the next trading day (T+1, NSE's cycle)" : `${EQUITY_SETTLEMENT_DAYS} trading days after the trade`}, counting only days the market is open.`
              : "Today's trades, which have not settled yet, and your option and futures contracts. Settled shares move to Holdings."}
          </p>

          {none && (
            <p role="alert" data-testid="pf-exit-none" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">
              {none}
            </p>
          )}

          {shown.length === 0 && tabRows.length > 0 ? (
            <p data-testid="pf-no-match" className="rounded-xl border border-dashed border-slate-300 bg-surface px-4 py-8 text-center text-[13px] text-slate-500">
              Nothing matches “{find.trim()}”.
            </p>
          ) : shown.length === 0 ? (
            <p data-testid={`pf-empty-${tab}`} className="rounded-xl border border-dashed border-slate-300 bg-surface px-4 py-8 text-center text-[13px] text-slate-500">
              {tab === "holdings" ? "No settled holdings. Shares you buy appear here once they settle." : "No positions. Trades you make today appear here."}
            </p>
          ) : (
            <ul className="overflow-hidden rounded-xl border border-slate-200 bg-surface" data-testid={`pf-rows-${tab}`}>
              {shown.map((r) => {
                const type = typeOf(r.id);
                const isContract = contractFromHolding(r.id, istClock().date) != null;
                const exits = openOrders.filter((o) => o.orderType === "GTT" && o.side === "sell" && o.symbol === r.id).sort((a, b) => (a.trigger === "below" ? 0 : 1) - (b.trigger === "below" ? 0 : 1));
                return (
                  <li key={r.id} data-testid={`pf-row-${r.name}`} className="border-b border-slate-100 last:border-b-0">
                    <button type="button" data-testid={`pf-open-${r.name}`} aria-label={`${r.name}: open its actions`} onClick={() => setActing(r.id)} className="block min-h-[44px] w-full px-3 py-2.5 text-left">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="min-w-0 truncate text-[14px] font-semibold text-slate-900">{r.name}</span>
                        <span className={"shrink-0 font-mono text-[13px] font-semibold " + (hidden ? "text-slate-500" : tone(r.pnl))}>
                          <span data-testid="pf-row-pnl">{maskPnl(signedINR(r.pnl), hidden)}</span>
                          {!hidden && r.pnlpct != null && <span data-testid="pf-row-pnlpct"> ({signedPct(r.pnlpct)})</span>}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-baseline justify-between gap-2 font-mono text-[12px] text-slate-600">
                        <span data-testid="pf-row-ltp">LTP {fmt(r.last, type)}</span>
                        {r.chg != null && (
                          <span data-testid="pf-row-day" className={tone(r.chg)}>
                            Day {signedPct(r.chg)}
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block font-mono text-[12px] text-slate-500">
                        {r.qty} @ {fmt(r.avgPrice, type)} · Invested <span data-testid="pf-row-value">{maskValue(fmtINR(r.invested), hidden)}</span>
                      </span>
                    </button>
                    {!isContract && exits.length > 0 && (
                      <p data-testid={`pf-exits-${r.name}`} className="px-3 pb-2.5 font-mono text-[12px] leading-snug text-slate-600">
                        {exits.map((o, i) => (
                          <span key={o.id}>
                            {i > 0 ? " · " : ""}
                            {stopLabel(o)} {fmt(o.limitPrice, type)}
                            {o.stopLimit != null ? ` (limit ${fmt(o.stopLimit, type)})` : ""}
                            {o.qty !== r.qty ? ` ×${o.qty}` : ""}
                            {o.workingSince != null ? " (waiting for its limit)" : ""}
                          </span>
                        ))}
                        {exits.some((o) => o.pairId) ? " · a pair: one cancels the other" : ""}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {sorting && (
        <SortSheet
          sort={sort}
          onPick={(key: SortKey) => saveSort(nextSort(sort, key))}
          onClear={() => saveSort(null)}
          onClose={() => setSorting(false)}
        />
      )}
      {actingRow && (
        <ActionSheet
          name={actingRow.name}
          summary={`${actingRow.qty} @ ${fmt(actingRow.avgPrice, typeOf(actingRow.id))} · LTP ${fmt(actingRow.last, typeOf(actingRow.id))}`}
          contract={contractFromHolding(actingRow.id, istClock().date) != null}
          onExit={() => trade(actingRow.id, "sell")}
          onAdd={() => trade(actingRow.id, "buy")}
          onStop={() => exitOn(actingRow.id, "stoploss")}
          onTarget={() => exitOn(actingRow.id, "target")}
          onClose={() => setActing(null)}
        />
      )}
    </div>
  );
}
