"use client";

import React, { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { ChartsTab } from "@/components/OptionOrderSheet";
import { useCandles } from "@/components/chart/useCandles";
import { useChartSettings, type SettingsUpdate } from "@/components/chart/useChartSettings";
import type { FeedInfo } from "@/components/chart/ChartControls";
import { useChartTheme } from "@/lib/theme/store";
import { CONTRACT_DEFAULT, NO_CANDLES, contractView } from "@/lib/chart/contract";
import { CONTRACT_RANGES, intervalAvailability, isIntraday, selectionFrom, type Selection } from "@/lib/chart/intervals";
import type { ChartSettings } from "@/lib/chart/settings";

// the chart needs the browser (canvas), so it is loaded on the client only
const ChartWithTools = dynamic(() => import("@/components/chart/ChartWithTools"), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse rounded bg-slate-50" aria-busy="true" />,
});

/**
 * An option contract's chart: the same chart the Trade page has for a share (candles, the intervals, Studies, the chart type, the drawing tools, the phone bars),
 * fed with the contract's own candles by its instrument key. It opens on today's session in 5-minute candles; the view picked here belongs to this screen, and is not
 * saved over the one chosen for shares (the studies, the chart type and the look are shared with them). Offered: the intraday intervals and daily, over up to three
 * months (a contract's candles start the day it was listed); weekly and monthly are not. Volume and open interest are the exchange's, and a study that needs them is off,
 * with its reason, when the candles do not have them. When the feed has no candles at all for the opening view, the small line chart of the day's closes is shown instead,
 * with a plain message (it says for itself when there is no trade to draw).
 *
 * It fills the space it is given, as the Trade page's chart does: the screen around it (ContractChartScreen) gives it everything between the header and the Buy and Sell bar. The
 * notes that used to sit under the chart (CONTRACT_CHART_NOTE and the rest) are behind the screen's info button.
 */
export default function ContractChart({ liveKey, ltp, prevClose, accountId }: { liveKey: string; ltp: number; prevClose: number; /** the paper account's id for this contract: its average price is drawn on the chart */ accountId?: string }) {
  const [own, updateOwn] = useChartSettings();
  const [sel, setSel] = useState<Selection>(CONTRACT_DEFAULT);
  const chartMode = useChartTheme(own.theme);
  const settings = useMemo<ChartSettings>(() => ({ ...own, theme: chartMode, interval: sel.interval, range: sel.range }), [own, chartMode, sel]);
  const update = useCallback<SettingsUpdate>(
    (patch) => {
      const asked = typeof patch === "function" ? patch(settings) : patch;
      if (asked.interval !== undefined || asked.range !== undefined) setSel(selectionFrom(asked.interval ?? sel.interval, asked.range ?? sel.range));
      // everything else (studies, chart type, the look) is saved as for any chart; the view stays on this screen
      updateOwn((prev) => {
        const p = typeof patch === "function" ? patch({ ...prev, interval: sel.interval, range: sel.range }) : patch;
        const { interval: _i, range: _r, ...rest } = p;
        void _i;
        void _r;
        return rest;
      });
    },
    [settings, sel, updateOwn]
  );

  const feed = useCandles({ enabled: true, symbol: liveKey, selection: sel, price: ltp > 0 ? ltp : undefined });
  const onOpening = sel.interval === CONTRACT_DEFAULT.interval && sel.range === CONTRACT_DEFAULT.range;
  const view = contractView({ status: feed.status, barCount: feed.bars.length }, onOpening);

  const feedInfo: FeedInfo = {
    selection: sel,
    explicit: true,
    intervals: intervalAvailability("contract"),
    showRanges: true,
    ranges: CONTRACT_RANGES,
    intervalNote: "A contract's candles start the day it was listed.",
    indian: true,
    status: feed.status,
    error: feed.error,
    reload: feed.reload,
  };

  if (view === "fallback") {
    return (
      <div data-testid="contract-chart-fallback" className="h-full space-y-2 overflow-y-auto p-3">
        <p role="status" data-testid="contract-chart-nocandles" className="text-[12px] text-slate-600">
          {NO_CANDLES}
        </p>
        <ChartsTab liveKey={liveKey} prevClose={prevClose} active />
      </div>
    );
  }
  return (
    <div className="h-full">
      <div data-testid="contract-chart-full" className="h-full overflow-hidden">
        {view === "loading" ? (
          <div className="h-full w-full animate-pulse bg-slate-50" aria-busy="true" />
        ) : (
          <ChartWithTools
            symbol={liveKey}
            timeframe={`${sel.interval}|${sel.range}`}
            intraday={isIntraday(sel.interval)}
            settings={settings}
            update={update}
            feed={feedInfo}
            type="stock"
            candles={feed.bars}
            keep={Math.max(1, feed.bars.length)}
            compare={null}
            custom={null}
            accountSymbol={accountId ?? null}
            accountLast={ltp > 0 ? ltp : null}
            accountShares={false}
            phone={{ mode: "portrait", extras: { compareOptions: [], compareWith: null, setCompareWith: () => {}, onAlert: () => {}, formula: "", setFormula: () => {}, formulaError: null, pulse: null, contract: true } }}
          />
        )}
      </div>
    </div>
  );
}
