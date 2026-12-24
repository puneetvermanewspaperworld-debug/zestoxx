"use client";

import React from "react";
import { fmt, fmtINR, fmtSigned, istClock } from "@/lib/helpers";
import { maskPnl, maskValue } from "@/lib/privacy";
import { splitHoldings } from "@/lib/settlement";
import type { AssetType } from "@/lib/types";
import { signedINR } from "@/components/phone/PortfolioSubViews";
import { ticketUi } from "./Ticket";

type Split = Parameters<typeof splitHoldings>;

/** Whether some of what is held of this symbol has settled, so the Portfolio lists it under Holdings (and its current value is shown), not only under Positions. */
export function isSettledHolding(symbol: string, holdings: Split[0], orderLog: Split[1]): boolean {
  return symbol in splitHoldings(holdings, orderLog, istClock().date).holdings;
}

const tone = (n: number) => (n > 0 ? "text-emerald-600" : n < 0 ? "text-rose-500" : "text-slate-500");
const signedPct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}%`;

/**
 * What the paper account holds of this symbol or contract, in one compact card above the ticket's controls: the last price and the day's change, the profit or loss in
 * rupees and percent, and a row of Qty, Avg, Invested (and the Current value, for settled holdings). Privacy mode hides the values and the profit or loss, as the
 * Portfolio does; the quantity and the average price are shown as they are on its rows.
 */
export function PositionCard({ name, exchange, qty, avg, ltp, dayPct, type, hidden, holding }: { name: string; exchange: string; qty: number; avg: number; ltp: number | null; dayPct: number | null; type: AssetType; hidden: boolean; /** settled holdings also show their current value */ holding: boolean }) {
  const invested = qty * avg;
  const value = ltp != null ? qty * ltp : null;
  const pnl = ltp != null ? (ltp - avg) * qty : null;
  const pnlPct = pnl != null && invested > 0 ? (pnl / invested) * 100 : null;
  return (
    <section data-testid="position-card" aria-label={`Your position in ${name}`} className={ticketUi.card + " px-[var(--ticket-pad)] py-2.5"}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate text-[14px] font-semibold text-slate-900">
          {name} <span className="font-normal text-slate-500">{exchange}</span>
        </span>
        <span className="shrink-0 font-mono text-[13px] text-slate-700">
          <span data-testid="pos-ltp">{ltp == null ? "LTP --" : `LTP ${fmt(ltp, type)}`}</span>
          {dayPct != null && (
            <span data-testid="pos-day" className={"ml-1.5 " + tone(dayPct)}>
              {fmtSigned(dayPct, 2, "%")}
            </span>
          )}
        </span>
      </div>
      <div data-testid="pos-pnl" className={"mt-0.5 font-mono text-[14px] font-semibold " + (hidden || pnl == null ? "text-slate-500" : tone(pnl))}>
        {pnl == null ? "P&L --" : maskPnl(`P&L ${signedINR(pnl)}${pnlPct == null ? "" : ` (${signedPct(pnlPct)})`}`, hidden)}
      </div>
      <dl className={"mt-1.5 grid gap-2 " + (holding ? "grid-cols-4" : "grid-cols-3")}>
        <div>
          <dt className="text-[12px] text-slate-500">Qty</dt>
          <dd data-testid="pos-qty" className="font-mono text-[13px] text-slate-900">{qty}</dd>
        </div>
        <div>
          <dt className="text-[12px] text-slate-500">Avg</dt>
          <dd data-testid="pos-avg" className="font-mono text-[13px] text-slate-900">{fmt(avg, type)}</dd>
        </div>
        <div>
          <dt className="text-[12px] text-slate-500">Invested</dt>
          <dd data-testid="pos-invested" className="font-mono text-[13px] text-slate-900">{maskValue(fmtINR(invested), hidden)}</dd>
        </div>
        {holding && (
          <div>
            <dt className="text-[12px] text-slate-500">Current value</dt>
            <dd data-testid="pos-value" className="font-mono text-[13px] text-slate-900">{value == null ? "--" : maskValue(fmtINR(value), hidden)}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
