"use client";

import React, { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import PrivacyEye from "@/components/PrivacyEye";
import { usePrivacy } from "@/components/usePrivacy";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { useAction } from "@/components/action/useAction";
import { contractFromHolding, displayName } from "@/lib/contract";
import { fmt, fmtINR, istClock } from "@/lib/helpers";
import { stopLabel } from "@/lib/stops";
import { maskPnl, maskValue } from "@/lib/privacy";
import { EQUITY_SETTLEMENT_DAYS, splitHoldings } from "@/lib/settlement";
import { typeOf } from "@/lib/symbols";
import { ArrowDownUp, Search } from "lucide-react";
import PhoneTabs from "./PhoneTabs";

type Tab = "holdings" | "positions";
type SortBy = "name" | "pnl" | "value";
const SORTS: SortBy[] = ["name", "pnl", "value"];
const SORT_NAME: Record<SortBy, string> = { name: "A to Z", pnl: "P&L", value: "Value" };
const tone = (n: number) => (n > 0 ? "text-emerald-600" : n < 0 ? "text-rose-500" : "text-slate-500");
const signedINR = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + fmtINR(Math.abs(n));

/**
 * The portfolio on a phone: Holdings (delivery shares from earlier days that have settled) and Positions (what was bought and has not settled
 * yet, with T+1 today's trades, and every option or futures contract). The eye icon hides the portfolio's value as **** and profit and loss as
 * ***, here and everywhere else they are shown; the choice is remembered on this device.
 */
export default function PhonePortfolio() {
  const { holdings, orderLog, live, openOrders } = useZestoxx();
  const { openAction } = useAction();
  const [none, setNone] = useState<string | null>(null);
  const { hidden } = usePrivacy();
  // a link from an action screen's result can name the tab (?tab=positions): shares bought today are Positions until they settle
  const named = useSearchParams().get("tab");
  const [tab, setTab] = useState<Tab>(named === "positions" ? "positions" : "holdings");
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<SortBy>("name");
  const today = istClock().date;
  const split = useMemo(() => splitHoldings(holdings, orderLog, today), [holdings, orderLog, today]);
  // An option contract with no mark yet (feed still loading) counts at cost, not NaN.
  const mark = (id: string, avg: number) => live[id] ?? avg;
  const rows = (items: { id: string; qty: number; avgPrice: number }[]) => items.map((h) => ({ ...h, last: mark(h.id, h.avgPrice), value: h.qty * mark(h.id, h.avgPrice), pnl: (mark(h.id, h.avgPrice) - h.avgPrice) * h.qty }));
  const held = rows(Object.entries(split.holdings).map(([id, h]) => ({ id, ...h })));
  const pos = rows(split.positions);
  // the line above the list: what the settled holdings cost, what they are worth now, and the difference (the virtual cash and the total are under Account → Virtual funds)
  const invested = held.reduce((s, r) => s + r.qty * r.avgPrice, 0);
  const current = held.reduce((s, r) => s + r.value, 0);
  const heldPnl = held.reduce((s, r) => s + r.pnl, 0);
  const heldPct = invested > 0 ? (heldPnl / invested) * 100 : null;

  const tabRows = tab === "holdings" ? held : pos;
  const term = find.trim().toLowerCase();
  const shown = [...tabRows.filter((r) => !term || displayName(r.id).toLowerCase().includes(term))].sort((a, b) => (sort === "pnl" ? b.pnl - a.pnl : sort === "value" ? b.value - a.value : displayName(a.id).localeCompare(displayName(b.id))));

  // Exit sells everything held of that symbol or contract; Add buys more. Both open the same screen as Buy and Sell, filled in.
  const trade = (id: string, side: "buy" | "sell") => {
    const total = holdings[id]?.qty ?? 0;
    if (side === "sell" && !(total >= 1)) return setNone(`You don't hold ${displayName(id)} now, so there is nothing to exit.`);
    setNone(null);
    const c = contractFromHolding(id, istClock().date);
    if (c) return openAction({ kind: "option", ...c, side });
    openAction(side === "sell" ? { kind: "order", symbol: id, side, qty: total } : { kind: "order", symbol: id, side });
  };
  // Add stop-loss / Add target open the order screen on a sale of what is held, on that choice, filled in. Shares only (a contract has no price to watch).
  const exitOn = (id: string, mode: "stoploss" | "target") => {
    const total = holdings[id]?.qty ?? 0;
    if (!(total >= 1)) return setNone(`You don't hold ${displayName(id)} now, so there is nothing to protect.`);
    setNone(null);
    openAction({ kind: "order", symbol: id, side: "sell", qty: total, mode });
  };
  return (
    <div className="space-y-2.5" data-testid="phone-portfolio">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-[20px] font-semibold text-slate-900">Portfolio</h1>
        <PrivacyEye />
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-surface">
        <PhoneTabs label="Portfolio sections" testId="pf-tab" value={tab} onChange={setTab} tabs={[{ id: "holdings", label: "Holdings", count: held.length }, { id: "positions", label: "Positions", count: pos.length }]} />
      </div>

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
              {maskPnl(signedINR(heldPnl) + (heldPct == null ? "" : ` (${heldPct > 0 ? "+" : heldPct < 0 ? "−" : ""}${Math.abs(heldPct).toFixed(2)}%)`), hidden)}
            </dd>
          </div>
        </dl>
      )}

      {tabRows.length > 1 && (
        <div data-testid="pf-tools" className="flex items-center gap-2">
          <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-surface px-3">
            <Search size={16} className="shrink-0 text-slate-400" aria-hidden />
            <input aria-label="Search your holdings" data-testid="pf-search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search" autoCapitalize="off" autoCorrect="off" spellCheck={false} className="min-h-[44px] w-full bg-transparent text-slate-900 placeholder-slate-400 outline-none" />
          </div>
          <button type="button" data-testid="pf-sort" onClick={() => setSort(SORTS[(SORTS.indexOf(sort) + 1) % SORTS.length])} aria-label={`Sorted by ${SORT_NAME[sort]}. Change the order`} className="flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-surface px-3 text-[13px] font-medium text-slate-700">
            <ArrowDownUp size={14} aria-hidden /> {SORT_NAME[sort]}
          </button>
        </div>
      )}

      <p data-testid="settlement-note" className="px-1 text-[11.5px] leading-relaxed text-slate-500">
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
        <ul className="space-y-2" data-testid={`pf-rows-${tab}`}>
          {shown.map((r) => {
            const type = typeOf(r.id);
            const isContract = contractFromHolding(r.id, istClock().date) != null;
            const exits = openOrders.filter((o) => o.orderType === "GTT" && o.side === "sell" && o.symbol === r.id).sort((a, b) => (a.trigger === "below" ? 0 : 1) - (b.trigger === "below" ? 0 : 1));
            return (
              <li key={r.id} data-testid={`pf-row-${displayName(r.id)}`} className="rounded-xl border border-slate-200 bg-surface p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-[14px] font-semibold text-slate-900">{displayName(r.id)}</span>
                  <span data-testid="pf-row-pnl" className={"shrink-0 font-mono text-[13px] font-semibold " + (hidden ? "text-slate-500" : tone(r.pnl))}>
                    {maskPnl(signedINR(r.pnl), hidden)}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[11.5px] text-slate-500">
                  <span>
                    {r.qty} @ {fmt(r.avgPrice, type)}
                  </span>
                  <span>Last {fmt(r.last, type)}</span>
                  <span data-testid="pf-row-value">{maskValue(fmtINR(r.value), hidden)}</span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button type="button" data-testid={`pf-exit-${displayName(r.id)}`} aria-label={`Exit ${displayName(r.id)}: sell everything you hold`} onClick={() => trade(r.id, "sell")} className="min-h-[44px] rounded-lg border border-rose-200 text-[13px] font-medium text-rose-600">
                    Exit
                  </button>
                  <button type="button" data-testid={`pf-add-${displayName(r.id)}`} aria-label={`Add to ${displayName(r.id)}: buy more`} onClick={() => trade(r.id, "buy")} className="min-h-[44px] rounded-lg border border-primary-200 text-[13px] font-medium text-primary-700">
                    Add
                  </button>
                </div>
                {!isContract && (
                  <>
                    {exits.length > 0 && (
                      <p data-testid={`pf-exits-${displayName(r.id)}`} className="mt-2 font-mono text-[11.5px] leading-snug text-slate-600">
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
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button type="button" data-testid={`pf-stop-${displayName(r.id)}`} aria-label={`Add a stop-loss to ${displayName(r.id)}`} onClick={() => exitOn(r.id, "stoploss")} className="min-h-[44px] rounded-lg border border-slate-200 text-[13px] font-medium text-slate-700">
                        Add stop-loss
                      </button>
                      <button type="button" data-testid={`pf-target-${displayName(r.id)}`} aria-label={`Add a target to ${displayName(r.id)}`} onClick={() => exitOn(r.id, "target")} className="min-h-[44px] rounded-lg border border-slate-200 text-[13px] font-medium text-slate-700">
                        Add target
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
