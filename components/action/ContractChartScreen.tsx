"use client";

import React from "react";
import { useZestoxx } from "@/components/ZestoxxProvider";
import ContractChart from "@/components/chart/ContractChart";
import { contractLabel } from "@/lib/movers";
import { makeContractId } from "@/lib/contract";
import { SELL_NOT_HELD } from "@/lib/sell-shortcut";
import { PAPER_SELL } from "@/lib/labels";
import { fmtIsoDate } from "@/lib/helpers";
import { useContractQuote } from "@/lib/useContractQuote";
import { useOptionChain } from "@/lib/useOptionChain";
import ActionScreen from "./ActionScreen";
import { FormCard, Notice, PriceStrip } from "./ActionParts";
import { useAction } from "./useAction";

/**
 * A contract's chart, full screen: the full chart the Trade page has (candles, the intervals, Studies, the phone bars) fed with the contract's own candles, under the
 * contract's live premium and change, with the Buy button below. When the feed has no candles for it, the small line of today's 5-minute closes (previous close dashed,
 * the same chart the order sheet has) is shown with a plain message. A simulated contract has no candles, and the screen says so rather than drawing any.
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

  return (
    <ActionScreen label="Chart" symbol={label} onBack={onClose} strip={strip} footer={leg && ltp > 0 ? { label: `Buy ${label}`, onPress: () => openAction({ kind: "option", underlying, expiry, strike, type, side: "buy" }), tone: "buy", testId: "contract-chart-buy" } : undefined}>
      {loading ? (
        <Notice tone="info" testId="contract-chart-loading">Loading the contract…</Notice>
      ) : !leg ? (
        <Notice tone="warn" testId="contract-chart-missing">This contract is not in the option chain right now (the expiry may have passed, or the chain could not be loaded).</Notice>
      ) : (
        <FormCard testId="contract-chart-card">
          <div className="space-y-2 px-3 py-3">
            <p className="text-[12px] text-slate-500">
              {type === "CE" ? "Call" : "Put"} · expires {fmtIsoDate(expiry)} · the contract&apos;s premium
            </p>
            <div data-testid="contract-chart-plot">
              {leg.key ? <ContractChart liveKey={leg.key} ltp={ltp} prevClose={prev} accountId={accountId ?? undefined} /> : <p role="status" className="text-[12px] text-slate-500">Candles need live exchange data, which a simulated contract does not have.</p>}
            </div>
            {/* Sell closes what is held (the existing option order screen: a sale is only of a contract you hold); Buy is the button at the foot */}
            {ltp > 0 && (
              <div data-testid="contract-chart-trade" className="space-y-1.5">
                <button type="button" disabled={held < 1} data-testid="contract-chart-sell" onClick={() => openAction({ kind: "option", underlying, expiry, strike, type, side: "sell" })} className="min-h-[44px] w-full rounded-lg bg-down-500 text-[14px] font-semibold text-white disabled:opacity-40">
                  {PAPER_SELL} {label}
                </button>
                <p data-testid="contract-chart-held" className="text-[12px] text-slate-500">
                  {held > 0 ? `You hold ${held} of this contract.` : SELL_NOT_HELD}
                </p>
              </div>
            )}
          </div>
        </FormCard>
      )}
    </ActionScreen>
  );
}
