"use client";

import React, { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { usePrivacy } from "@/components/usePrivacy";
import { fmtINR } from "@/lib/helpers";
import { maskPnl, maskValue } from "@/lib/privacy";
import { sizeByRisk } from "@/lib/size-by-risk";
import { Field } from "./ActionParts";
import { TicketField, ticketUi } from "./Ticket";

/** a price or an amount typed into a field: empty is "not given", anything else has to be a number */
const num = (text: string): number | null => (text.trim() === "" || !Number.isFinite(Number(text)) ? null : Number(text));

/**
 * "Size by risk": a fold under the quantity. The user types the most they are willing to lose and the stop-loss price; the quantity is
 * floor(amount / |entry price - stop|), in whole lots when there is a lot size, capped by the virtual cash (lib/size-by-risk.ts). It shows the quantity, the loss if
 * the stop is hit and the money the order would use, and "Use this quantity" fills the stepper. The entry price is the one the order would fill at: the limit price,
 * or the live price. A stop on the wrong side of the entry is refused with its reason. The loss and the money are the account's figures, so privacy mode masks them.
 *
 * It only sizes a buy: a sale closes a holding, and paper trading has no short selling.
 */
export default function SizeByRisk({ entry, entryFrom, lotSize = 1, cash, onUse, idPrefix = "sbr" }: {
  /** the price the order would fill at, or null when there is none yet */
  entry: number | null;
  /** where that price comes from, in words: "limit price", "live price", "live premium" */
  entryFrom: string;
  /** units in one lot (1 for shares and ETFs), or null when the lot size is not known yet */
  lotSize?: number | null;
  cash: number;
  /** fills the quantity (the lots, for a lot-sized contract) */
  onUse: (quantity: number) => void;
  idPrefix?: string;
}) {
  const { hidden } = usePrivacy();
  const [open, setOpen] = useState(false);
  const [riskText, setRiskText] = useState("");
  const [stopText, setStopText] = useState("");
  const [used, setUsed] = useState<number | null>(null);
  const risk = num(riskText);
  const stop = num(stopText);
  const asked = riskText.trim() !== "" || stopText.trim() !== "";
  const lots = lotSize != null && lotSize > 1;
  const noun = lots ? "lot" : "share";
  const result = useMemo(() => (risk != null && stop != null ? sizeByRisk({ risk, entry, stop, lotSize, cash }) : null), [risk, stop, entry, lotSize, cash]);
  // what is wrong with an entry that is not complete: only said once something has been typed
  const waiting = !asked ? null : risk == null || stop == null ? (risk == null ? "Enter the amount you are willing to lose, in ₹." : "Enter the stop-loss price, in ₹.") : null;

  return (
    <div data-testid={`${idPrefix}`} className="rounded-[var(--ticket-radius)] border border-slate-200">
      <button type="button" aria-expanded={open} data-testid={`${idPrefix}-toggle`} onClick={() => setOpen((v) => !v)} className="flex min-h-[44px] w-full items-center justify-between px-3 text-[14px] font-medium text-slate-800">
        Size by risk
        <ChevronDown size={18} aria-hidden className={"text-slate-500 transition-transform " + (open ? "rotate-180" : "")} />
      </button>
      {open && (
        <div data-testid={`${idPrefix}-body`} className="space-y-[var(--ticket-gap)] border-t border-slate-100 p-[var(--ticket-pad)]">
          <p className={ticketUi.small}>
            Type the most you are willing to lose and the stop-loss price. The quantity to buy is that amount divided by the loss per {noun} if the stop is hit (the {entryFrom}{" "}
            <span className="font-mono text-slate-900">{entry != null ? fmtINR(entry) : "--"}</span> minus your stop){lots ? `, in whole lots (${lotSize} per lot)` : ""}, and never more than your virtual cash covers.
          </p>
          <TicketField label="Amount I am willing to lose" htmlFor={`${idPrefix}-risk`}>
            <Field id={`${idPrefix}-risk`} testId={`${idPrefix}-risk`} ariaLabel="Amount I am willing to lose" value={riskText} onChange={(v) => (setRiskText(v), setUsed(null))} unit="₹" error={riskText.trim() !== "" && risk == null} />
          </TicketField>
          <TicketField label="Stop-loss price" htmlFor={`${idPrefix}-stop`}>
            <Field id={`${idPrefix}-stop`} testId={`${idPrefix}-stop`} ariaLabel="Stop-loss price" value={stopText} onChange={(v) => (setStopText(v), setUsed(null))} unit="₹" error={stopText.trim() !== "" && stop == null} />
          </TicketField>
          {waiting && <p data-testid={`${idPrefix}-waiting`} className={ticketUi.small}>{waiting}</p>}
          {result && !result.ok && <p data-testid={`${idPrefix}-refused`} role="alert" className="text-[13px] leading-snug text-rose-600">{result.reason}</p>}
          {result && result.ok && (
            <>
              <dl data-testid={`${idPrefix}-result`} className="grid grid-cols-1 gap-1.5 text-[13px]">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-slate-600">Quantity</dt>
                  <dd data-testid={`${idPrefix}-qty`} className="font-mono text-slate-900">
                    {lots ? `${result.lots} ${result.lots === 1 ? "lot" : "lots"} · ${result.units} units` : result.units}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-slate-600">Loss if the stop is hit</dt>
                  <dd data-testid={`${idPrefix}-loss`} className="font-mono text-slate-900">{maskPnl(fmtINR(result.lossIfStopHit), hidden)}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-slate-600">Money used</dt>
                  <dd data-testid={`${idPrefix}-money`} className="font-mono text-slate-900">{maskValue(fmtINR(result.moneyUsed), hidden)}</dd>
                </div>
              </dl>
              {result.limitedBy === "cash" && (
                <p data-testid={`${idPrefix}-cash-cap`} className={ticketUi.small}>
                  Limited by your virtual cash: the amount you are willing to lose alone would allow {lots ? `${result.lotsByRisk} ${result.lotsByRisk === 1 ? "lot" : "lots"}` : `${result.lotsByRisk} shares`}.
                </p>
              )}
              <p className={ticketUi.small}>If the price jumps past the stop, the sale can happen at a worse price and the loss can be larger.</p>
              <button type="button" data-testid={`${idPrefix}-use`} onClick={() => (onUse(result.lots), setUsed(result.lots))} className="h-11 w-full rounded-[var(--ticket-radius)] border border-primary-200 bg-primary-50 text-[14px] font-semibold text-primary-700">
                Use this quantity
              </button>
              {used != null && <p data-testid={`${idPrefix}-used`} role="status" className={ticketUi.small}>{lots ? `Lots set to ${used}.` : `Quantity set to ${used}.`}</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}
