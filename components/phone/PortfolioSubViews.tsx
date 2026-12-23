"use client";

import React from "react";
import { ArrowLeft } from "lucide-react";
import { fmtINR } from "@/lib/helpers";
import { maskPnl, maskValue } from "@/lib/privacy";
import type { Analytics, DayReport } from "@/lib/portfolio-report";

const tone = (n: number) => (n > 0 ? "text-emerald-600" : n < 0 ? "text-rose-500" : "text-slate-500");
export const signedINR = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + fmtINR(Math.abs(n));
const signedPct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(2)}%`;
const card = "rounded-xl border border-slate-200 bg-surface px-3 py-3";

/** The way back from a sub-view: a 44 px button at the top, saying where it goes. */
function Back({ to, onBack }: { to: string; onBack: () => void }) {
  return (
    <button type="button" data-testid="pf-back" onClick={onBack} aria-label={`Back to ${to}`} className="flex min-h-[44px] items-center gap-1.5 rounded-lg px-1 text-[13px] font-medium text-primary-700">
      <ArrowLeft size={16} aria-hidden /> {to}
    </button>
  );
}

function Line({ label, children, testId }: { label: string; children: React.ReactNode; testId?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <dt className="text-[13px] text-slate-600">{label}</dt>
      <dd data-testid={testId} className="text-right font-mono text-[13px] font-semibold text-slate-900">
        {children}
      </dd>
    </div>
  );
}

/**
 * Holdings > Analytics: invested against current value, the profit and loss in total and for the day, each stock's share of the current value
 * as simple bars, and the top gainers and losers. All of it is worked out from the holdings and the latest prices; there is no sector
 * breakdown because the app has no sector data. Privacy mode hides every rupee amount and every profit or loss, here as everywhere.
 */
export function AnalyticsView({ a, hidden, onBack }: { a: Analytics; hidden: boolean; onBack: () => void }) {
  const big = Math.max(a.invested, a.current, 1);
  const pnlText = (pnl: number, pct: number | null) => maskPnl(signedINR(pnl) + (pct == null ? "" : ` (${signedPct(pct)})`), hidden);
  return (
    <section data-testid="pf-analytics" aria-label="Holdings analytics" className="space-y-2.5">
      <div className="flex items-center justify-between">
        <Back to="Holdings" onBack={onBack} />
        <h2 className="font-display text-[16px] font-semibold text-slate-900">Analytics</h2>
      </div>
      {a.rows === 0 ? (
        <p data-testid="pf-analytics-empty" className="rounded-xl border border-dashed border-slate-300 bg-surface px-4 py-8 text-center text-[13px] text-slate-500">
          No settled holdings yet, so there is nothing to analyse. Shares you buy appear here once they settle.
        </p>
      ) : (
        <>
          <div className={card} data-testid="pf-an-compare">
            <h3 className="mb-2 text-[13px] font-semibold text-slate-900">Invested and current value</h3>
            {[
              ["Invested", a.invested, "bg-slate-400", "pf-an-invested"],
              ["Current value", a.current, a.current >= a.invested ? "bg-emerald-500" : "bg-rose-400", "pf-an-current"],
            ].map(([label, value, colour, id]) => (
              <div key={id as string} className="mb-2">
                <div className="flex items-baseline justify-between text-[13px]">
                  <span className="text-slate-600">{label as string}</span>
                  <span data-testid={id as string} className="font-mono font-semibold text-slate-900">
                    {maskValue(fmtINR(value as number), hidden)}
                  </span>
                </div>
                {/* the bars show a proportion of the larger amount: with privacy on they are drawn full, so they cannot give the amounts away */}
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                  <div className={"h-full rounded-full " + (hidden ? "bg-slate-300" : (colour as string))} style={{ width: hidden ? "100%" : `${Math.max(2, ((value as number) / big) * 100)}%` }} />
                </div>
              </div>
            ))}
            <dl className="mt-1 border-t border-slate-100 pt-1">
              <Line label="Total profit and loss" testId="pf-an-pnl">
                <span className={hidden ? "text-slate-500" : tone(a.pnl)}>{pnlText(a.pnl, a.pnlPct)}</span>
              </Line>
              <Line label="Day's profit and loss" testId="pf-an-day">
                {a.dayPnl === null ? <span className="font-sans font-normal text-slate-500">Not known: no previous close</span> : <span className={hidden ? "text-slate-500" : tone(a.dayPnl)}>{pnlText(a.dayPnl, a.dayPct)}</span>}
              </Line>
            </dl>
            {a.dayPnl !== null && a.dayRows < a.rows && (
              <p data-testid="pf-an-day-note" className="mt-1 text-[12px] leading-snug text-slate-500">
                The day&apos;s figure covers {a.dayRows} of your {a.rows} stocks: the rest have no previous close yet.
              </p>
            )}
          </div>

          <div className={card} data-testid="pf-an-alloc">
            <h3 className="mb-2 text-[13px] font-semibold text-slate-900">Share of current value, by stock</h3>
            <ul className="space-y-2">
              {a.allocation.map((r) => (
                <li key={r.id} data-testid={`pf-alloc-${r.name}`}>
                  <div className="flex items-baseline justify-between gap-2 text-[13px]">
                    <span className="min-w-0 truncate text-slate-700">{r.name}</span>
                    <span className="shrink-0 font-mono text-slate-900">
                      <span data-testid={`pf-alloc-share-${r.name}`}>{r.share.toFixed(1)}%</span>
                      <span className="ml-2 text-slate-500">{maskValue(fmtINR(r.value), hidden)}</span>
                    </span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                    <div className="h-full rounded-full bg-primary-500" style={{ width: `${Math.max(1, r.share)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[12px] leading-snug text-slate-500">By stock only: Zestoxx has no sector data, so there is no sector breakdown.</p>
          </div>

          <div className="grid gap-2.5">
            {(
              [
                ["Top gainers", a.gainers, "pf-gainers", "None of your stocks is above what it cost."],
                ["Top losers", a.losers, "pf-losers", "None of your stocks is below what it cost."],
              ] as const
            ).map(([title, list, id, none]) => (
              <div key={id} className={card} data-testid={id}>
                <h3 className="mb-1 text-[13px] font-semibold text-slate-900">{title}</h3>
                {list.length === 0 ? (
                  <p className="text-[13px] text-slate-500">{none}</p>
                ) : (
                  <ul>
                    {list.map((r) => (
                      <li key={r.id} data-testid={`${id}-${r.name}`} className="flex items-baseline justify-between gap-2 py-1 text-[13px]">
                        <span className="min-w-0 truncate text-slate-700">{r.name}</span>
                        <span className={"shrink-0 font-mono font-semibold " + (hidden ? "text-slate-500" : tone(r.pct))}>{pnlText(r.pnl, r.pct)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

/**
 * Positions > P&L: for today, the profit already made on what was sold (realised), the profit or loss so far on what is still open
 * (unrealised), and the estimated charges of today's orders. The charges are the Journal's own estimate (taxes and fees, no brokerage); the
 * paper account itself charges nothing, so they are shown beside the profit, never taken from it.
 */
export function DayPnlView({ report, hidden, onBack }: { report: DayReport; hidden: boolean; onBack: () => void }) {
  const money = (n: number) => <span className={hidden ? "text-slate-500" : tone(n)}>{maskPnl(signedINR(n), hidden)}</span>;
  return (
    <section data-testid="pf-pnl" aria-label="Today's profit and loss" className="space-y-2.5">
      <div className="flex items-center justify-between">
        <Back to="Positions" onBack={onBack} />
        <h2 className="font-display text-[16px] font-semibold text-slate-900">P&amp;L today</h2>
      </div>
      {report.rows.length === 0 ? (
        <p data-testid="pf-pnl-empty" className="rounded-xl border border-dashed border-slate-300 bg-surface px-4 py-8 text-center text-[13px] text-slate-500">
          No positions and no sales today, so there is no profit or loss to show.
        </p>
      ) : (
        <>
          <dl className={card} data-testid="pf-pnl-totals">
            <Line label="Realised today (sold)" testId="pf-pnl-realised">{money(report.realised)}</Line>
            <Line label="Unrealised (still open)" testId="pf-pnl-unrealised">{money(report.unrealised)}</Line>
            <Line label="Total, before charges" testId="pf-pnl-net">{money(report.net)}</Line>
            <Line label="Estimated charges" testId="pf-pnl-charges">
              <span className="text-slate-900">{maskValue(`−${fmtINR(report.charges)}`, hidden)}</span>
            </Line>
            <div className="mt-1 border-t border-slate-100 pt-1">
              <Line label="Total, after estimated charges" testId="pf-pnl-after">{money(report.afterCharges)}</Line>
            </div>
          </dl>
          <ul className="space-y-2" data-testid="pf-pnl-rows">
            {report.rows.map((r) => (
              <li key={r.id} data-testid={`pf-pnl-row-${r.name}`} className="rounded-xl border border-slate-200 bg-surface p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-[14px] font-semibold text-slate-900">{r.name}</span>
                  <span className="shrink-0 font-mono text-[13px] font-semibold">{money(r.realised + r.unrealised)}</span>
                </div>
                <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[12px] text-slate-500">
                  <div className="flex justify-between gap-1">
                    <dt>Realised</dt>
                    <dd data-testid={`pf-pnl-realised-${r.name}`} className="font-mono">{maskPnl(signedINR(r.realised), hidden)}</dd>
                  </div>
                  <div className="flex justify-between gap-1">
                    <dt>Unrealised</dt>
                    <dd data-testid={`pf-pnl-unrealised-${r.name}`} className="font-mono">{maskPnl(signedINR(r.unrealised), hidden)}</dd>
                  </div>
                  <div className="col-span-2 flex justify-between gap-1">
                    <dt>Estimated charges</dt>
                    <dd data-testid={`pf-pnl-charges-${r.name}`} className="font-mono">{r.charges === null ? "no estimate" : maskValue(fmtINR(r.charges), hidden)}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
          <p data-testid="pf-pnl-note" className="px-1 text-[12px] leading-relaxed text-slate-500">
            Charges are an estimate of the taxes and fees the same trades would have cost in a real account (no brokerage); the paper account charges nothing.
            {report.unestimated > 0 ? ` ${report.unestimated === 1 ? "One position has" : `${report.unestimated} positions have`} no estimate (the app does not estimate charges for it), so it is left out of the charges.` : ""}
          </p>
        </>
      )}
    </section>
  );
}
