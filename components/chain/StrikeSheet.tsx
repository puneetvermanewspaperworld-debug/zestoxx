"use client";

import React from "react";
import { BarChart3 } from "lucide-react";
import Sheet from "@/components/chart/Sheet";
import { useAction } from "@/components/action/useAction";
import { buildupMarkClass, legFigures } from "@/lib/chain-buildup";
import { fmtIsoDate, fmtOi, fmtOiChange, fmtSigned } from "@/lib/helpers";
import { BUILDUP_META, type OptionChain, type OptionLeg } from "@/lib/options";
import { contractLabel } from "@/lib/movers";

/**
 * What a tap on a Buildup row opens: that strike, with the call and the put side by side: LTP, the price's change in per cent, open interest, its change
 * and the tag, and under each the actions the contract's own sheet has (Buy, Sell, View chart) with a link to that whole sheet (Greeks, volume, bid and ask,
 * depth). The table itself has only the tag, the OI change and the LTP of each side, so it fits the screen; the rest of a strike is here. Nothing is made
 * up: a figure the chain does not carry reads "--".
 */
export default function StrikeSheet({ chain, strike, onOpenContract, onClose }: { chain: OptionChain; strike: number; onOpenContract: (type: "CE" | "PE") => void; onClose: () => void }) {
  const { openAction } = useAction();
  const row = chain.rows.find((r) => r.strike === strike);
  if (!row) return null;
  const short = chain.underlying === "NIFTY50" ? "NIFTY" : chain.underlying;
  const order = (type: "CE" | "PE", side: "buy" | "sell") => openAction({ kind: "option", underlying: chain.underlying, expiry: chain.expiry, strike, type, side });
  const chart = (type: "CE" | "PE") => openAction({ kind: "ochart", underlying: chain.underlying, expiry: chain.expiry, strike, type });

  const side = (type: "CE" | "PE", leg: OptionLeg) => {
    const f = legFigures(leg);
    const t = type.toLowerCase();
    const meta = f?.kind ? BUILDUP_META[f.kind] : null;
    const pxTone = !f || f.priceChangePct === 0 ? "text-slate-900" : f.priceChangePct > 0 ? "text-chain-up" : "text-chain-down";
    const canOrder = leg.ltp > 0;
    const line = (label: string, value: React.ReactNode, id: string, cls = "text-slate-900") => (
      <div className="flex items-baseline justify-between gap-2 border-t border-slate-100 py-1.5 first:border-t-0">
        <dt className="text-[12px] text-slate-500">{label}</dt>
        <dd data-testid={`strike-${t}-${id}`} className={"text-right font-mono text-[13px] tabular-nums " + cls}>
          {value}
        </dd>
      </div>
    );
    return (
      <section aria-label={type === "CE" ? "Call" : "Put"} data-testid={`strike-${t}`} className="min-w-0 flex-1">
        <h3 className="mb-1 text-[13px] font-bold text-slate-900">{type === "CE" ? "Call" : "Put"}</h3>
        <dl>
          {line("LTP", leg.ltp > 0 ? leg.ltp.toFixed(2) : "--", "ltp", f && f.oiChange > 0 ? "font-bold " + pxTone : pxTone)}
          {line("Price %", f ? fmtSigned(f.priceChangePct, 1, "%") : "--", "px", pxTone)}
          {line("OI", leg.oi > 0 ? fmtOi(leg.oi) : "--", "oi")}
          {line("OI chg", f ? fmtOiChange(f.oiChange) : "--", "oichg")}
          {line("Tag", meta && f?.kind ? <span className={buildupMarkClass(f.kind)}>{meta.code}</span> : "--", "tag")}
        </dl>
        {meta && <p className="mt-0.5 text-[11px] leading-[15px] text-slate-500">{meta.label}</p>}
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button type="button" disabled={!canOrder} onClick={() => order(type, "buy")} aria-label={`Buy ${contractLabel({ symbol: short, expiry: chain.expiry, strike, type })}`} data-testid={`strike-${t}-buy`} className="h-11 rounded-lg bg-up-500 text-[14px] font-semibold text-white disabled:opacity-40">
            Buy
          </button>
          <button type="button" disabled={!canOrder} onClick={() => order(type, "sell")} aria-label={`Sell ${contractLabel({ symbol: short, expiry: chain.expiry, strike, type })}`} data-testid={`strike-${t}-sell`} className="h-11 rounded-lg bg-down-500 text-[14px] font-semibold text-white disabled:opacity-40">
            Sell
          </button>
        </div>
        <button type="button" data-compact onClick={() => chart(type)} data-testid={`strike-${t}-chart`} className="mt-1 flex h-11 w-full items-center gap-1.5 text-[13px] font-medium text-primary-700">
          <BarChart3 size={15} aria-hidden /> View chart
        </button>
        <button type="button" data-compact onClick={() => onOpenContract(type)} data-testid={`strike-${t}-more`} className="flex h-11 w-full items-center text-left text-[13px] font-medium text-primary-700">
          All {type === "CE" ? "call" : "put"} data
        </button>
      </section>
    );
  };

  return (
    <Sheet title={`Strike ${strike}`} large onClose={onClose} testId="strike-sheet">
      <div className="px-2 pb-1">
        <p data-testid="strike-sub" className="mb-2 text-[12px] text-slate-500">
          {short} · {fmtIsoDate(chain.expiry, false)}
        </p>
        <div className="flex gap-5">
          {side("CE", row.call)}
          {side("PE", row.put)}
        </div>
      </div>
    </Sheet>
  );
}
