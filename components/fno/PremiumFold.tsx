"use client";

import React, { useMemo } from "react";
import Fold from "@/components/fno/Fold";
import RiskReward from "@/components/fno/RiskReward";
import { entryOf } from "@/lib/risk-reward";
import type { Market, PreparedLeg, StaticResult } from "@/lib/fno/engine";
import { TONE_CLASS, nf, rs, tone } from "@/lib/fno/format";
import { grossLimits, legWords, premiumSummary, sourceWords } from "@/lib/fno/premium";

/**
 * What the trade costs to put on and what it can make or lose, before charges: each option leg's premium (price times lots times the lot size), the
 * net debit or credit, the most it can make and lose held to expiry, and the break-even. The same limits after charges are the page's Best case and
 * Worst case. Futures have no premium and are said to be left out.
 */
export default function PremiumFold({ P, m, st, card }: { P: PreparedLeg[]; m: Market; st: StaticResult; card: string }) {
  const sum = useMemo(() => premiumSummary(P), [P]);
  const lim = useMemo(() => grossLimits(P, m, st), [P, m, st]);
  const position = useMemo(() => entryOf(sum.legs, sum.net), [sum]);
  if (sum.legs.length === 0) return null;
  const row = (label: React.ReactNode, value: React.ReactNode, o: { testId?: string; cls?: string; strong?: boolean } = {}) => (
    <tr className={"border-t border-slate-100 " + (o.strong ? "font-semibold" : "")}>
      <td className="py-1.5 pr-2 text-[12.5px] text-slate-600">{label}</td>
      <td data-testid={o.testId} className={"py-1.5 text-right font-mono text-[12.5px] " + (o.cls ?? "text-slate-900")}>{value}</td>
    </tr>
  );
  const word = sum.kind === "credit" ? "Net credit" : sum.kind === "debit" ? "Net debit" : "Net premium";
  return (
    <Fold label="Premium and limits" title="What it costs, and what it can make or lose" className={card + " min-w-0"}>
      <div data-testid="premium-card">
        <p className="mt-0.5 text-[11px] text-slate-500">Premium is the option&apos;s price times the lot size. Before brokerage, taxes and other charges, held to expiry.</p>
        <table className="no-sticky-col mt-2 w-full">
          <tbody>
            {sum.legs.map((l) => (
              <tr key={l.id} data-testid={`premium-leg-${l.id}`} className="border-t border-slate-100 align-top first:border-t-0">
                <td className="py-1.5 pr-2 text-[12.5px] text-slate-700">
                  {legWords(l)}
                  <span className="block text-[11px] text-slate-500">
                    at ₹{nf(l.price, 2)} ({sourceWords(l.source)}) · {l.direction === "paid" ? "you pay" : "you receive"}
                  </span>
                </td>
                <td data-testid={`premium-leg-amount-${l.id}`} className={"whitespace-nowrap py-1.5 text-right font-mono text-[12.5px] " + (l.direction === "paid" ? TONE_CLASS.down : TONE_CLASS.up)}>
                  {l.direction === "paid" ? "−" : "+"}
                  {rs(l.amount)}
                </td>
              </tr>
            ))}
            {row(
              <>
                {word}
                <span className="block text-[11px] font-normal text-slate-500">
                  paid {rs(sum.paid)} less received {rs(sum.received)}
                </span>
              </>,
              sum.kind === "none" ? rs(0) : rs(Math.abs(sum.net)),
              { testId: "premium-net", strong: true }
            )}
            {row("Maximum profit", lim.maxProfit == null ? "No limit" : rs(lim.maxProfit), { testId: "premium-max-profit", cls: lim.maxProfit == null ? "text-slate-900" : TONE_CLASS[tone(lim.maxProfit)] || "text-slate-900" })}
            {row("Maximum loss", lim.maxLoss == null ? "No limit" : rs(lim.maxLoss), { testId: "premium-max-loss", cls: lim.maxLoss == null || lim.maxLoss === 0 ? "text-slate-900" : TONE_CLASS.down })}
            {row("Break-even at expiry", lim.breakeven.length ? lim.breakeven.map((x) => nf(x)).join(" / ") : "None in range", { testId: "premium-breakeven" })}
          </tbody>
        </table>
        {sum.futures > 0 && <p className="mt-1.5 text-[11px] text-slate-500">A futures leg has no premium, so it is not in these lines.</p>}
        {position ? (
          <RiskReward key={`${position.side}:${position.entry.toFixed(4)}:${position.qty}`} entry={position.entry} qty={position.qty} side={position.side} />
        ) : (
          <p data-testid="rr-none" className="mt-3 border-t border-slate-200 pt-2 text-[11.5px] leading-snug text-slate-500">
            Risk and reward needs one entry price: its legs have different quantities, or the premium paid and received cancel out, so there is no single price to put a stop-loss and a target against.
          </p>
        )}
      </div>
    </Fold>
  );
}
