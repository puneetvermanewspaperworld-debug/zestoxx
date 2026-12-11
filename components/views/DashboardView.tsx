"use client";

import React from "react";
import CandleChart from "@/components/CandleChart";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { FiiDiiSummaryCard, FuturesGainersCard, MarketMoversCard } from "@/components/DashboardCards";
import { useRowQuotes } from "@/components/phone/useRowQuotes";
import { fmtFor, fmtINR, fmtSigned } from "@/lib/helpers";
import { isTradableId } from "@/lib/dynamic-symbols";
import { NEWS_NOT_CONNECTED } from "@/lib/news";
import PrivacyEye from "@/components/PrivacyEye";
import { usePrivacy } from "@/components/usePrivacy";
import { maskPnl, maskValue } from "@/lib/privacy";

export default function DashboardView() {
  const { watchlist, live, histories, cash, holdings, selected, setSelected, setActiveView, sym } =
    useZestoxx();
  const { hidden } = usePrivacy();
  const rowQuotes = useRowQuotes(watchlist);

  const holdingsValue = Object.entries(holdings).reduce(
    (s, [id, h]) => s + h.qty * (live[id] ?? h.avgPrice),
    0
  );
  const totalPnl = Object.entries(holdings).reduce(
    (s, [id, h]) => s + ((live[id] ?? h.avgPrice) - h.avgPrice) * h.qty,
    0
  );

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200 bg-gradient-to-br from-primary-50 to-surface p-5">
        {/* on a phone the eye is here too, since this card shows the balance and the profit and loss */}
        <div className="mb-2 hidden justify-end phone:flex">
          <PrivacyEye />
        </div>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <div>
            <div className="text-[10.5px] uppercase tracking-wide text-slate-500">Total Value</div>
            <div className="mt-1 font-mono text-[20px] font-semibold text-slate-900">
              {maskValue(fmtINR(cash + holdingsValue), hidden)}
            </div>
          </div>
          <div>
            <div className="text-[10.5px] uppercase tracking-wide text-slate-500">Virtual Cash</div>
            <div className="mt-1 font-mono text-[20px] font-semibold text-slate-900">{maskValue(fmtINR(cash), hidden)}</div>
          </div>
          <div>
            <div className="text-[10.5px] uppercase tracking-wide text-slate-500">Unrealised P&amp;L</div>
            <div
              className={
                "mt-1 font-mono text-[20px] font-semibold " +
                (totalPnl >= 0 ? "text-emerald-500" : "text-rose-500")
              }
            >
              {maskPnl((totalPnl >= 0 ? "+" : "") + fmtINR(totalPnl), hidden)}
            </div>
          </div>
          <div>
            <div className="text-[10.5px] uppercase tracking-wide text-slate-500">Positions</div>
            <div className="mt-1 font-mono text-[20px] font-semibold text-slate-900">
              {Object.keys(holdings).length}
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-surface p-4 lg:col-span-2">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-display text-[13px] font-semibold text-slate-900">
              {selected} <span className="text-[11px] font-normal text-slate-400">{sym.name}</span>
            </h3>
            <button
              onClick={() => setActiveView("trade")}
              className="text-[11.5px] font-medium text-primary-600 hover:underline"
            >
              Open chart →
            </button>
          </div>
          <div className="h-[220px]">
            <CandleChart candles={(histories[selected] ?? []).slice(-40)} showMA={false} showVolume={false} />
          </div>
        </div>
        <MarketMoversCard />
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <FuturesGainersCard />
        <FiiDiiSummaryCard />
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-surface p-4 lg:col-span-2">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-display text-[13px] font-semibold text-slate-900">Watchlist</h3>
            <button
              onClick={() => setActiveView("trade")}
              className="text-[11.5px] font-medium text-primary-600 hover:underline"
            >
              View all →
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {watchlist.map((id) => {
              const r = rowQuotes[id];
              const chg = r?.changePct ?? null;
              return (
                <div
                  key={id}
                  onClick={() => {
                    if (!isTradableId(id)) return; // a quote-only index (India VIX) has no chart to open
                    setSelected(id);
                    setActiveView("trade");
                  }}
                  className={"rounded-md border border-slate-200 p-2 " + (isTradableId(id) ? "cursor-pointer hover:bg-slate-50" : "")}
                >
                  <div className="text-[12px] font-medium text-slate-900">{id.replace(/^IDX /, "")}</div>
                  <div className="font-mono text-[12px] text-slate-500">{r?.price == null ? "--" : fmtFor(id, r.price, r.type)}</div>
                  <div
                    className={
                      "font-mono text-[11px] " + (chg == null ? "text-slate-400" : chg >= 0 ? "text-emerald-500" : "text-rose-500")
                    }
                  >
                    {chg == null ? "--" : fmtSigned(chg, 2, "%")}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-surface p-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-display text-[13px] font-semibold text-slate-900">Latest News</h3>
            <button
              onClick={() => setActiveView("news")}
              className="text-[11.5px] font-medium text-primary-600 hover:underline"
            >
              More →
            </button>
          </div>
          <p className="py-3 text-[12px] text-slate-500">{NEWS_NOT_CONNECTED}</p>
        </div>
      </div>
    </div>
  );
}
