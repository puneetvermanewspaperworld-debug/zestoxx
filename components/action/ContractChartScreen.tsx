"use client";

import React, { useRef, useState } from "react";
import { ArrowLeft, Info } from "lucide-react";
import { useZestoxx } from "@/components/ZestoxxProvider";
import ContractChart from "@/components/chart/ContractChart";
import { contractLabel } from "@/lib/movers";
import { makeContractId } from "@/lib/contract";
import { SELL_NOT_HELD } from "@/lib/sell-shortcut";
import { PAPER_BUY, PAPER_SELL } from "@/lib/labels";
import { CONTRACT_CHART_NOTE } from "@/lib/chart/contract";
import { fmt, fmtIsoDate, fmtSigned } from "@/lib/helpers";
import Sheet from "@/components/chart/Sheet";
import { useDialogFocus } from "@/components/useDialogFocus";
import { useContractQuote } from "@/lib/useContractQuote";
import { useOptionChain } from "@/lib/useOptionChain";
import ActionScreen from "./ActionScreen";
import { Notice, PriceStrip } from "./ActionParts";
import { useAction } from "./useAction";

/**
 * A contract's chart, full screen, laid out as a share's Trade chart screen is: a header row (back, the contract's name, its premium and change), the chart (the full chart
 * the Trade page has: candles, the intervals, Studies, the phone bars, fed with the contract's own candles) using everything down to the bottom bar, and the Buy and Sell
 * buttons in that bar. The lines the Trade chart draws (the average price with the profit or loss) work as they do there. What used to be written above and below the chart
 * (what the contract is, when the candles start, how many are held) is behind the small info button in the header, in full.
 *
 * When the feed has no candles for it, the small line of today's 5-minute closes (previous close dashed, the same chart the order sheet has) is shown with a plain message. A
 * simulated contract has no candles, and the screen says so rather than drawing any. A contract that is not in the chain (expired, or the chain did not load) has no chart,
 * only the plain message.
 */
export default function ContractChartScreen({ underlying, expiry, strike, type, onClose }: { underlying: string; expiry: string; strike: number; type: "CE" | "PE"; onClose: () => void }) {
  const { live, holdings } = useZestoxx();
  const { openAction } = useAction();
  const { chain, loading } = useOptionChain(underlying, expiry, live[underlying] ?? 0);
  const row = chain?.rows.find((r) => r.strike === strike);
  const leg = row ? (type === "CE" ? row.call : row.put) : null;
  const { quote } = useContractQuote(leg?.key);
  const short = underlying === "NIFTY50" ? "NIFTY" : underlying;
  const label = contractLabel({ symbol: short, expiry, strike, type });
  const liveQuote = quote?.source === "live" ? quote : null;
  const ltp = liveQuote ? liveQuote.ltp : (leg?.ltp ?? 0);
  const prev = liveQuote ? liveQuote.prevClose : (leg?.prevClose ?? 0);
  const change = liveQuote ? liveQuote.change : ltp > 0 && prev > 0 ? ltp - prev : null;
  const pct = liveQuote ? liveQuote.changePct : change != null && prev > 0 ? (change / prev) * 100 : null;
  // what the paper account holds of this contract (its id is the one the order screen trades it under)
  const accountId = chain && leg ? makeContractId({ underlying: chain.underlying, expiry: chain.expiry, strike, type, key: leg.key }) : null;
  const held = accountId ? (holdings[accountId]?.qty ?? 0) : 0;
  const strip = <PriceStrip exchange="NSE F&O" price={ltp > 0 ? ltp : null} type="stock" change={change} pct={pct} />;

  // loading, or not in the chain (an expired contract): the plain screen with its message, no chart
  if (loading || !leg) {
    return (
      <ActionScreen label="View chart" symbol={label} onBack={onClose} strip={strip}>
        {loading ? (
          <Notice tone="info" testId="contract-chart-loading">Loading the contract…</Notice>
        ) : (
          <Notice tone="warn" testId="contract-chart-missing">This contract is not in the option chain right now (the expiry may have passed, or the chain could not be loaded).</Notice>
        )}
      </ActionScreen>
    );
  }
  const heldLine = held > 0 ? `You hold ${held} of this contract.` : SELL_NOT_HELD;
  return (
    <FullScreen
      label={label}
      onBack={onClose}
      price={ltp > 0 ? ltp : null}
      change={change}
      pct={pct}
      info={
        <div data-testid="contract-chart-info-sheet" className="space-y-3 px-2 pb-3 pt-2 text-[13px] leading-relaxed text-slate-600">
          <p data-testid="contract-chart-kind">
            {type === "CE" ? "Call" : "Put"} · expires {fmtIsoDate(expiry)} · the contract&apos;s premium
          </p>
          <p data-testid="contract-chart-note">{CONTRACT_CHART_NOTE}</p>
          {!leg.key && <p role="status">Candles need live exchange data, which a simulated contract does not have.</p>}
          {ltp > 0 && (
            <p data-testid="contract-chart-held" className="text-slate-500">
              {heldLine}
            </p>
          )}
        </div>
      }
      bar={
        <>
          {/* Sell closes what is held (the existing option order screen: a sale is only of a contract you hold); Buy opens the same screen on a purchase */}
          <button type="button" disabled={!(ltp > 0)} aria-label={`${PAPER_BUY} ${label}`} data-testid="contract-chart-buy" onClick={() => openAction({ kind: "option", underlying, expiry, strike, type, side: "buy" })} className="min-h-[44px] flex-1 rounded-md bg-up-500 text-[13px] font-semibold text-white disabled:opacity-40">
            {PAPER_BUY}
          </button>
          {/* a stop-loss or a target is a sale of what is held, so it is offered once a lot is held: it opens the position screen on the Stop-loss tab */}
          <button type="button" disabled={held < 1} aria-label={`Stop-loss or target on ${label}`} title={held < 1 ? SELL_NOT_HELD : undefined} data-testid="contract-chart-exits" onClick={() => openAction({ kind: "option", underlying, expiry, strike, type, side: "sell", mode: "stoploss", pos: true })} className="min-h-[44px] shrink-0 rounded-md border border-slate-300 bg-surface px-2.5 text-[12.5px] font-semibold text-slate-800 disabled:opacity-40">
            Stop-loss · Target
          </button>
          <button type="button" disabled={!(ltp > 0) || held < 1} aria-label={`${PAPER_SELL} ${label}`} title={held < 1 ? SELL_NOT_HELD : undefined} data-testid="contract-chart-sell" onClick={() => openAction({ kind: "option", underlying, expiry, strike, type, side: "sell" })} className="min-h-[44px] flex-1 rounded-md bg-down-500 text-[13px] font-semibold text-white disabled:opacity-40">
            {PAPER_SELL}
          </button>
        </>
      }
    >
      <div data-testid="contract-chart-plot" className="h-full">
        {leg.key ? (
          <ContractChart liveKey={leg.key} ltp={ltp} prevClose={prev} accountId={accountId ?? undefined} />
        ) : (
          <p role="status" className="p-3 text-[12px] text-slate-500">
            Candles need live exchange data, which a simulated contract does not have.
          </p>
        )}
      </div>
    </FullScreen>
  );
}

/**
 * The screen itself, as the Trade chart's is: nothing scrolls. A 52 px header (the same height), the chart taking everything left, and a bar of the two order buttons. The
 * info button opens the notes in a sheet. Back, Escape and the browser's Back close it, as on every action screen.
 */
function FullScreen({ label, onBack, price, change, pct, info, bar, children }: { label: string; onBack: () => void; price: number | null; change: number | null; pct: number | null; info: React.ReactNode; bar: React.ReactNode; children: React.ReactNode }) {
  const panel = useRef<HTMLDivElement | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  // while the notes are open the sheet is the dialog that handles Escape, so this screen's own handler stands aside
  useDialogFocus(panel, () => {
    if (!infoOpen) onBack();
  });
  const tone = pct == null || pct === 0 ? "text-slate-600" : pct > 0 ? "text-emerald-600" : "text-rose-500";
  return (
    <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Chart ${label}`} data-testid="action-screen" className="zx-app fixed inset-0 z-[80] flex flex-col bg-surface outline-none">
      <header data-testid="contract-chart-header" className="flex h-[52px] shrink-0 items-center gap-1 border-b border-slate-200 bg-surface px-1">
        <button type="button" onClick={onBack} aria-label="Back" data-testid="action-back" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:text-slate-900">
          <ArrowLeft size={20} aria-hidden />
        </button>
        <div className="min-w-0 flex-1">
          <h1 data-testid="action-symbol" className="truncate font-display text-[14px] font-semibold leading-tight text-slate-900">
            {label}
          </h1>
          <div className="mt-0.5 flex items-center gap-1.5">
            <span data-testid="strip-price" className={"font-mono text-[13px] font-semibold leading-tight " + (price == null ? "text-slate-500" : "text-slate-900")}>
              {price == null ? "--" : fmt(price, "stock")}
            </span>
            {price != null && change != null && (
              <span data-testid="strip-change" className={"font-mono text-[11.5px] leading-tight " + tone}>
                {fmtSigned(change, 2)}
              </span>
            )}
            {price != null && (
              <span data-testid="strip-pct" className={"font-mono text-[11.5px] leading-tight " + tone}>
                {pct == null ? "--" : fmtSigned(pct, 2, "%")}
              </span>
            )}
          </div>
        </div>
        <button type="button" onClick={() => setInfoOpen(true)} aria-label="About this chart" title="About this chart" aria-haspopup="dialog" data-testid="contract-chart-info" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:text-slate-900">
          <Info size={19} aria-hidden />
        </button>
      </header>
      <section data-testid="contract-chart-body" aria-label="Chart" className="min-h-0 flex-1 bg-surface">
        {children}
      </section>
      <div data-testid="contract-chart-trade" className="flex shrink-0 items-center gap-1.5 border-t border-slate-200 bg-surface px-1.5 pt-1.5" style={{ paddingBottom: "calc(6px + env(safe-area-inset-bottom))" }}>
        {bar}
      </div>
      {infoOpen && (
        <Sheet title="About this chart" onClose={() => setInfoOpen(false)} testId="contract-chart-info-dialog">
          {info}
        </Sheet>
      )}
    </div>
  );
}
