"use client";

import React, { useEffect, useMemo } from "react";
import Link from "next/link";
import { useVisitUnderlying } from "@/lib/visit-underlying";
import dynamic from "next/dynamic";
import {
  TrendingUp,
  TrendingDown,
  Zap,
  Bell,
  Layers,
  ListOrdered,
  FunctionSquare,
  SlidersHorizontal,
} from "lucide-react";
import DepthLadder from "@/components/DepthLadder";
import Watchlist from "@/components/Watchlist";
import OrderPanel from "@/components/OrderPanel";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { SYMBOLS } from "@/lib/symbols";
import { NO_RECENT_TRADES, NO_TRADES_NOTE, isChartIndex, isChartableId } from "@/lib/dynamic-symbols";
import { useWatchSymbols } from "@/components/useWatchSymbols";
import { aggregateCandles } from "@/lib/history";
import { computeCustomSeries } from "@/lib/formula";
import { PULSE_BASIS, pulseFor } from "@/lib/pulse";
import DataBadge from "@/components/DataBadge";
import QuoteAge from "@/components/QuoteAge";
import { fmt, fmtSigned } from "@/lib/helpers";
import { useChartSettings } from "@/components/chart/useChartSettings";
import { useCandles } from "@/components/chart/useCandles";
import type { FeedInfo } from "@/components/chart/ChartControls";
import { useScreenMode } from "@/lib/useScreenMode";
import TradePhone from "@/components/views/TradePhone";
import DrawerTradeButtons from "@/components/action/DrawerTradeButtons";
import { OpenOrdersTab, PositionsTab, positionIdsFor } from "@/components/views/TradeDrawerTabs";
import { intervalAvailability, isIntraday, selectionFrom, type DataKind } from "@/lib/chart/intervals";
import type { Candle, Timeframe } from "@/lib/types";
import { useChartTheme } from "@/lib/theme/store";

// The chart needs the browser (canvas), so it is loaded on the client only.
const ChartWithTools = dynamic(() => import("@/components/chart/ChartWithTools"), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse rounded bg-slate-50" aria-busy="true" />,
});

export default function TradeView({ symbol }: { symbol?: string }) {
  const {
    selected,
    setSelected,
    sym,
    price,
    chg,
    prevCloseFor,
    histories,
    live,
    liveSource,
    compareWith,
    setCompareWith,
    cash,
    holdings,
    onTrade,
    watchlist,
    addToWatchlist,
    removeFromWatchlist,
    orderLog,
    openOrders,
    cancelOrder,
    onAddAlert,
    formula,
    setFormula,
    hasFeedQuote,
    hasRealHistory,
    quoteStateOf,
    quoteAtFor,
  } = useZestoxx();
  const [, setVisitUnderlying] = useVisitUnderlying();

  // Keep the selected symbol in sync with the /app/trade/[symbol] route segment.
  useEffect(() => {
    if (symbol && isChartableId(symbol) && symbol !== selected) setSelected(symbol);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);
  // the quote of the symbol on screen, when it is one the app does not chart on its own
  useWatchSymbols([selected]);
  // no live price (a symbol with no recent trades, or a quote that has not come yet): an order has nothing to fill at, and none is made up
  const hasPrice = price > 0;
  const noTrades = quoteStateOf(selected) === "none";
  const notListed = quoteStateOf(selected) === "unknown";

  const symOpenOrders = openOrders.filter((o) => o.symbol === selected);
  const symOrders = orderLog.filter((o) => o.symbol === selected).slice(0, 6);
  const pulseState = pulseFor({
    symId: selected,
    live,
    histories,
    prevClose: prevCloseFor(selected),
    hasQuote: hasFeedQuote(selected),
    hasRealHistory: hasRealHistory(selected),
  });
  // The chart gets the whole history for the timeframe (it opens on the last `keep` bars and can be panned back). Indicators, RSI and
  // the custom formula are worked out on all of it: Wilder's smoothing and the EMA need the earlier bars.
  //
  // Where the candles come from. Until an interval or range is chosen, the usual daily view (the app's own history). Once one is chosen,
  // live Indian symbols get their candles on demand for that interval and range; crypto and symbols no feed has answered for stay on daily, weekly and monthly.
  const [ownChartSettings, updateChartSettings] = useChartSettings();
  // the chart's theme: its own setting, unless Account → Appearance → Chart says to match the app or to stay dark or light
  const chartMode = useChartTheme(ownChartSettings.theme);
  const chartSettings = useMemo(() => (chartMode === ownChartSettings.theme ? ownChartSettings : { ...ownChartSettings, theme: chartMode }), [ownChartSettings, chartMode]);
  const dataKind: DataKind = sym.type === "crypto" ? "crypto" : liveSource[selected] === "live" ? "live" : "simulated";
  const availability = intervalAvailability(dataKind);
  const stored = selectionFrom(chartSettings.interval, chartSettings.range);
  const selection = availability.find((i) => i.id === stored.interval)?.reason ? selectionFrom("1D", null) : stored;
  const explicit = chartSettings.interval !== null || chartSettings.range !== null;
  const useFeed = explicit && dataKind === "live";
  // the live price moves the last candle only once the exchange has quoted the symbol: until then the number held for it is the last daily close, seeded to start from
  const feed = useCandles({ enabled: useFeed, symbol: selected, selection, price: hasFeedQuote(selected) ? live[selected] : undefined });
  // until the first candles for a new choice arrive, the usual daily view stays on screen (with the Loading note), not a blank chart
  const showFeed = useFeed && feed.bars.length > 0;
  const intraday = showFeed && isIntraday(selection.interval);
  const legacyTimeframe: Timeframe = !showFeed && selection.interval === "1W" && !useFeed ? "W" : !showFeed && selection.interval === "1M" && !useFeed ? "M" : "D";
  const frame = { D: { size: 1, keep: 30 }, W: { size: 5, keep: 26 }, M: { size: 21, keep: 14 } }[legacyTimeframe];
  const frameOf = (candles: Candle[]) => (frame.size === 1 ? candles : aggregateCandles(candles, frame.size));
  const fullFrame = showFeed ? feed.bars : frameOf(histories[selected] ?? []);
  const compareFull = compareWith && !showFeed ? frameOf(histories[compareWith] ?? []) : null;
  const feedInfo: FeedInfo = { selection, explicit, intervals: availability, showRanges: dataKind === "live", indian: sym.type !== "crypto", status: feed.status, error: feed.error, reload: feed.reload };
  const { series: customSeries, error: formulaError } = useMemo(
    () => computeCustomSeries(fullFrame, formula),
    [fullFrame, formula]
  );

  const mode = useScreenMode();

  const pulsePill = (
    <span
      data-testid="pulse-pill"
      title={pulseState.state === "ok" ? pulseState.result.basis : PULSE_BASIS}
      className={
        "ml-1 flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold " +
        (pulseState.state !== "ok"
          ? "bg-slate-100 text-slate-500"
          : pulseState.result.label === "Bullish"
            ? "bg-emerald-50 text-emerald-500"
            : pulseState.result.label === "Bearish"
              ? "bg-rose-50 text-rose-500"
              : "bg-primary-50 text-slate-500")
      }
    >
      <Zap size={10} />{" "}
      {pulseState.state === "ok" ? `Pulse ${pulseState.result.score} · ${pulseState.result.label}` : `Pulse · ${pulseState.text}`}
    </span>
  );
  const watchlistCard = (
    <div className="order-last overflow-hidden rounded-xl border border-slate-200 bg-surface xl:order-none" data-testid="watchlist-card">
      <div className="px-3 pt-3 pb-1 font-display text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">
        Watchlist
      </div>
      <Watchlist
        watchlist={watchlist}
        selected={selected}
        onSelect={setSelected}
        onAdd={addToWatchlist}
        onRemove={removeFromWatchlist}
      />
    </div>
  );
  const recentOrdersCard = (
    <div className="rounded-xl border border-slate-200 bg-surface p-4">
      <h3 className="mb-2.5 flex items-center gap-1.5 font-display text-[12.5px] font-semibold uppercase tracking-[0.1em] text-slate-500">
        <ListOrdered size={13} /> Recent Orders — {selected}
      </h3>
      {symOrders.length === 0 ? (
        <div className="py-3 text-center text-[12px] text-slate-400">
          No orders for this symbol yet.
        </div>
      ) : (
        <div className="space-y-1">
          {symOrders.map((o) => (
            <div key={o.id} className="flex items-center justify-between text-[11.5px]">
              <span
                className={
                  "font-medium " + (o.side === "buy" ? "text-emerald-500" : "text-rose-500")
                }
              >
                {o.side.toUpperCase()} {o.qty} · {o.mode}
              </span>
              <span className="font-mono text-slate-500">{fmt(o.price, sym.type)}</span>
              <span className="text-slate-400">{o.time}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
  const orderBookCard = (
    <div className="rounded-xl border border-slate-200 bg-surface p-4">
      <h3 className="mb-2 flex items-center gap-1.5 font-display text-[12.5px] font-semibold uppercase tracking-[0.1em] text-slate-500">
        <Layers size={13} /> Order Book
      </h3>
      <DepthLadder symbol={selected} type={sym.type} />
    </div>
  );
  // an index (one the app does not chart on its own) has a chart and a quote, and nothing to buy or sell
  const chartOnly = isChartIndex(selected);
  const orderPanel = chartOnly ? (
    <div data-testid="index-note" role="status" className="rounded-xl border border-slate-200 bg-surface p-4 text-[12.5px] leading-relaxed text-slate-600">
      <p className="font-semibold text-slate-800">An index</p>
      <p className="mt-1">An index is not something you can buy or sell: Zestoxx shows its live quote and its chart. Paper orders, alerts and GTT are for NSE stocks and ETFs.</p>
    </div>
  ) : hasPrice ? (
    <OrderPanel symId={selected} price={price} type={sym.type} cash={cash} holdings={holdings} onTrade={onTrade} />
  ) : (
    <div data-testid="no-price-panel" role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-[12.5px] leading-relaxed text-amber-900">
      <p className="font-semibold">{noTrades ? NO_RECENT_TRADES : notListed ? "Not on the NSE list" : "Waiting for a live price"}</p>
      <p className="mt-1">
        {noTrades
          ? NO_TRADES_NOTE
          : notListed
            ? `${selected} is not an NSE equity or ETF on Upstox's instrument list, so there is no quote and nothing to trade.`
            : "Orders fill at the live price, and Zestoxx never makes one up. Buying and selling open when the quote arrives."}
      </p>
    </div>
  );
  const chartProps = {
    symbol: selected,
    timeframe: showFeed ? `${selection.interval}|${selection.range}` : legacyTimeframe,
    intraday,
    settings: chartSettings,
    update: updateChartSettings,
    feed: feedInfo,
    type: sym.type,
    candles: fullFrame,
    keep: showFeed ? Math.max(1, feed.bars.length) : frame.keep,
    compare: compareFull,
    custom: customSeries,
    // the paper account's levels for this share are drawn on its chart (an index cannot be traded, so it has none)
    accountSymbol: chartOnly ? null : selected,
  };

  // A phone (upright or sideways) gets the chart screen: see TradePhone.
  if (mode !== "wide") {
    return (
      <TradePhone
        mode={mode}
        selected={selected}
        type={sym.type}
        price={price}
        noPriceText={noTrades ? NO_RECENT_TRADES : undefined}
        chg={chg}
        source={liveSource[selected]}
        extras={{
          compareOptions: SYMBOLS.filter((s) => s.id !== selected).map((s) => ({ id: s.id, name: s.name })),
          compareWith,
          setCompareWith,
          onAlert: () => onAddAlert(selected),
          formula,
          setFormula,
          formulaError,
          pulse: pulsePill,
        }}
        renderChart={(layout) => <ChartWithTools {...chartProps} phone={layout} />}
        theme={chartSettings.theme}
        counts={{ orders: symOpenOrders.length, positions: positionIdsFor(selected, holdings).length }}
        tabs={{
          trade: (
            <div className="space-y-3">
              {hasPrice && !chartOnly ? <DrawerTradeButtons symbol={selected} /> : orderPanel}
              {orderBookCard}
            </div>
          ),
          orders: <OpenOrdersTab symbol={selected} orders={symOpenOrders} onCancel={cancelOrder} recent={recentOrdersCard} />,
          positions: <PositionsTab symbol={selected} holdings={holdings} live={live} />,
        }}
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-[220px_1fr_260px]">
      {/* On phones the watchlist comes after the chart and ticket, not before them. */}
      {watchlistCard}

      <div className="space-y-3">
        <div className="rounded-xl border border-slate-200 bg-surface p-4">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-display text-[18px] font-semibold text-slate-900">{selected}</h1>
                <span className="text-[12px] text-slate-400">{sym.name}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-2">
                <span className="font-mono text-[24px] font-semibold text-slate-900" data-testid="header-price">
                  {hasPrice ? fmt(price, sym.type) : noTrades ? NO_RECENT_TRADES : "--"}
                </span>
                <span
                  className={
                    "flex items-center gap-1 font-mono text-[13px] " +
                    (!hasPrice ? "text-slate-400" : chg >= 0 ? "text-emerald-500" : "text-rose-500")
                  }
                >
                  {!hasPrice ? null : chg >= 0 ? <TrendingUp size={14} /> : <TrendingDown size={14} />}
                  {!hasPrice ? "--" : fmtSigned(chg, 2, "%")}
                </span>
                {pulsePill}
                {liveSource[selected] === "live" && <DataBadge source="live" type={sym.type} />}
                {hasPrice && <QuoteAge at={quoteAtFor(selected)} />}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={compareWith || ""}
                onChange={(e) => setCompareWith(e.target.value || null)}
                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] text-slate-900 outline-none"
              >
                <option value="">Compare vs...</option>
                {SYMBOLS.filter((s) => s.id !== selected).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id}
                  </option>
                ))}
              </select>
              {sym.type !== "crypto" && (
                <Link
                  href="/app/options"
                  onClick={() => setVisitUnderlying(selected)}
                  className="flex items-center gap-1 rounded-md border border-primary-200 bg-primary-50/60 px-2 py-1.5 text-[11px] font-semibold text-primary-600 hover:bg-primary-50"
                >
                  <SlidersHorizontal size={12} /> Option Chain
                </Link>
              )}
              <button
                onClick={() => onAddAlert(selected)}
                className="flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1.5 text-[11px] font-medium text-slate-500 hover:text-primary-600"
              >
                <Bell size={12} /> Alert
              </button>
            </div>
          </div>

          <div className="mb-2 flex flex-wrap items-center gap-2 border-b border-primary-50 pb-2.5">
            <div className="ml-auto flex w-full basis-full items-center gap-1.5 sm:w-[340px] sm:flex-none sm:basis-auto">
              <FunctionSquare size={13} className="shrink-0 text-slate-400" />
              <input
                value={formula}
                onChange={(e) => setFormula(e.target.value)}
                placeholder="Custom formula, e.g. sma(20) or (high+low)/2"
                className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-[11px] text-cyan-700 placeholder-slate-400 outline-none focus:border-cyan-400"
              />
            </div>
          </div>
          {formulaError && <div className="mb-2 text-[11px] text-rose-500">{formulaError}</div>}

          <ChartWithTools
            {...chartProps}
            onTrade={
              chartOnly || !hasPrice
                ? undefined
                : () => {
                    // the order panel beside the chart is the one place to buy and sell on a wide screen: bring it into view with the quantity ready to type
                    const panel = document.getElementById("order-panel");
                    panel?.scrollIntoView({ block: "nearest", behavior: "smooth" });
                    panel?.querySelector("input")?.focus({ preventScroll: true });
                  }
            }
          />
          {compareWith && (
            <div className="mt-1 text-[10.5px] text-amber-500">
              ┄┄ dashed amber line = {compareWith} normalized for comparison
            </div>
          )}
          {customSeries && (
            <div className="mt-1 text-[10.5px] text-cyan-700">— cyan line = your custom formula</div>
          )}
        </div>

        {recentOrdersCard}
      </div>

      <div className="space-y-3">
        <div id="order-panel" data-testid="order-panel">
          {orderPanel}
        </div>
        {orderBookCard}
      </div>
    </div>
  );
}
