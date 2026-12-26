"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BarChart3, Bell, CandlestickChart, FileText, SlidersHorizontal, Target } from "lucide-react";
import { useAction } from "@/components/action/useAction";
import { usePreloadActionScreens } from "@/components/action/ActionHost";
import { pollWhileVisible } from "@/lib/visible-poll";
import AlertSetup from "@/components/alerts/AlertSetup";
import Sheet from "@/components/chart/Sheet";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { fmt, fmtFor, fmtSigned } from "@/lib/helpers";
import { SYMBOL_MAP } from "@/lib/symbols";
import { NO_RECENT_TRADES, NO_TRADES_NOTE, isChartableId, isTradableId } from "@/lib/dynamic-symbols";
import { useWatchSymbols } from "@/components/useWatchSymbols";
import { useVisitUnderlying } from "@/lib/visit-underlying";
import QuoteAge from "@/components/QuoteAge";
import { useExpiryToday } from "@/lib/useWatchlist";
import { DEPTH_NOT_AVAILABLE, DEPTH_WHEN_OPEN } from "@/lib/depth-state";
import { useMarketStatus } from "@/lib/useMarketStatus";
import type { DepthLevel } from "@/lib/contract";
import type { RowQuote } from "./useRowQuotes";

/** The charted symbols that have an option chain page. */
const OPTION_CHAIN_SYMBOLS = new Set(["RELIANCE", "TCS", "INFY", "HDFCBANK", "SBIN", "TATAMOTORS", "NIFTY50", "BANKNIFTY"]);

interface Detail {
  ltp: number;
  ohlc: { open: number; high: number; low: number };
  depth: { bids: DepthLevel[]; asks: DepthLevel[] } | null;
}
type DetailState = { symbol: string; res: { source: "live"; detail: Detail } | { source: "unsupported" } | { source: "unavailable" } } | null;

/** Day range and depth for a symbol from /api/symbol-detail, polled every 5 s. undefined = no answer yet. */
function useSymbolDetail(symbol: string) {
  const [state, setState] = useState<DetailState>(null);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      let res: NonNullable<DetailState>["res"] = { source: "unavailable" };
      try {
        const r = await fetch(`/api/symbol-detail?symbol=${encodeURIComponent(symbol)}`);
        const d = r.ok ? await r.json() : null;
        if (d?.source === "live") res = { source: "live", detail: d as Detail };
        else if (d?.source === "unsupported") res = { source: "unsupported" };
      } catch {
        // stays unavailable
      }
      if (!cancelled) setState((prev) => (res.source === "unavailable" && prev?.symbol === symbol && prev.res.source === "live" ? prev : { symbol, res }));
    };
    load();
    const stop = pollWhileVisible(() => void load(), 5000);
    return () => {
      cancelled = true;
      stop();
    };
  }, [symbol]);
  return state?.symbol === symbol ? state.res : undefined;
}

export const tone = (n: number | null) => (n == null || n === 0 ? "text-slate-500" : n > 0 ? "text-emerald-500" : "text-rose-500");

/**
 * The sheet that opens when a watchlist row is tapped: the name, price and change; Buy and Sell; View chart, Option chain, Set alert, Add
 * notes and Create GTT; five-level market depth (real, or a plain message: never rows of zeros); and the day's range. Any NSE equity or ETF can
 * be charted and traded (its quote and candles are fetched on demand); an index is a quote with depth, range and notes. A symbol with no recent
 * trades has no price, so it says so and cannot be bought or sold: a price is never made up.
 */
export default function SymbolSheet({ symbol, quote, onClose }: { symbol: string; quote: RowQuote; onClose: () => void }) {
  const router = useRouter();
  const { setSelected, notes, live, quoteStateOf, chgFor, hasFeedQuote, quoteAtFor } = useZestoxx();
  const tradable = isTradableId(symbol);
  const own = !!SYMBOL_MAP[symbol];
  usePreloadActionScreens();
  useWatchSymbols([symbol]);
  const state = own ? undefined : quoteStateOf(symbol);
  const noTrades = state === "none";
  const type = quote.type;
  const { openAction } = useAction();
  const [, setVisitUnderlying] = useVisitUnderlying();
  const [alerting, setAlerting] = useState(false); // the one alert setup screen (a price level saved with the account, or a move, an average cross, RSI or a breakout kept on this device)
  const expiryToday = useExpiryToday(symbol === "NIFTY50" || symbol === "BANKNIFTY" ? symbol : "NIFTY50");
  const showExpiry = (symbol === "NIFTY50" || symbol === "BANKNIFTY") && expiryToday === true;
  const price = tradable ? (live[symbol] > 0 ? live[symbol] : null) : quote.price;
  // the day's change needs a previous close; with none (a feed that gave only a price) it is not shown rather than shown as 0
  const changePct = !tradable ? quote.changePct : price == null ? null : own || hasFeedQuote(symbol) ? chgFor(symbol) : null;
  const canOrder = tradable && price != null;
  // an index has a chart, a quote and notes, and nothing to buy or sell
  const chartable = isChartableId(symbol);
  const listed = tradable && state !== "unknown";
  const chartListed = chartable && state !== "unknown";

  return (
    <Sheet title={symbol.replace(/^IDX /, "")} large onClose={onClose} testId="symbol-sheet">
      <div className="flex flex-col gap-2 px-1 pb-1">
        <header className="flex h-[var(--sheet-sub)] items-center gap-2 px-2">
          <p data-testid="sheet-name" className="min-w-0 flex-1 truncate text-[12px] text-slate-500">
            {quote.name}
          </p>
          {showExpiry && (
            <span data-testid="expiry-today" className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-medium text-amber-800">
              Expiry today
            </span>
          )}
          <span data-testid="sheet-price" className={"shrink-0 font-mono text-[15px] " + tone(price == null ? null : changePct)}>
            {price == null ? (noTrades ? NO_RECENT_TRADES : "--") : fmtFor(symbol, price, type)}
          </span>
          {price != null && tradable && <QuoteAge at={quoteAtFor(symbol)} className="shrink-0" />}
          <span data-testid="sheet-change" className={"shrink-0 font-mono text-[13px] " + tone(changePct)}>
            {changePct == null ? "--" : fmtSigned(changePct, 2, "%")}
          </span>
        </header>

        {!tradable && (
          <p data-testid="quote-only-note" className="mx-2 rounded-lg bg-slate-50 px-3 py-2 text-[12px] leading-relaxed text-slate-500">
            An index is not something you can buy or sell: Zestoxx shows its live quote, the day&apos;s range and your notes. It has a chart; paper orders, alerts and GTT are for NSE stocks and ETFs.
          </p>
        )}
        {noTrades && (
          <p data-testid="no-trades-note" role="status" className="mx-2 rounded-lg bg-amber-50 px-3 py-2 text-[12px] leading-relaxed text-amber-900">
            {NO_TRADES_NOTE}
          </p>
        )}
        {state === "unknown" && (
          <p data-testid="not-listed-note" role="status" className="mx-2 rounded-lg bg-slate-50 px-3 py-2 text-[12px] leading-relaxed text-slate-500">
            {symbol} is not an NSE equity or ETF on Upstox&apos;s instrument list, so there is no quote and nothing to trade.
          </p>
        )}
        {tradable && !own && state === "unavailable" && price == null && (
          <p data-testid="quote-unavailable-note" role="status" className="mx-2 rounded-lg bg-slate-50 px-3 py-2 text-[12px] leading-relaxed text-slate-500">
            The live quote is not available right now, so orders are off until it is. Zestoxx never makes a price up.
          </p>
        )}

        <div className="mt-[var(--sheet-gap)] grid grid-cols-2 gap-5 px-2">
          <button type="button" disabled={!canOrder} onClick={() => (setSelected(symbol), openAction({ kind: "order", symbol, side: "buy" }))} data-testid="sheet-buy" className="h-[var(--btn-primary-h)] rounded-lg bg-up-500 text-[14px] font-semibold text-white disabled:opacity-40">
            Buy
          </button>
          <button type="button" disabled={!canOrder} onClick={() => (setSelected(symbol), openAction({ kind: "order", symbol, side: "sell" }))} data-testid="sheet-sell" className="h-[var(--btn-primary-h)] rounded-lg bg-down-500 text-[14px] font-semibold text-white disabled:opacity-40">
            Sell
          </button>
        </div>
        {/* text links, two rows with a hairline between: 44 px each, 71 px from one row's centre to the next */}
        <div className="px-2">
          <div className="mt-1 flex h-11 items-center justify-between">
            <ActionButton icon={<BarChart3 size={16} aria-hidden />} label="View chart" testId="sheet-chart" disabled={!chartListed} onClick={() => (setSelected(symbol), router.push(`/app/trade/${symbol}`))} />
            <ActionButton icon={<CandlestickChart size={16} aria-hidden />} label="Technicals" testId="sheet-technicals" disabled={!chartListed} onClick={() => router.push(`/app/technicals/${encodeURIComponent(symbol)}`)} />
            <ActionButton icon={<SlidersHorizontal size={16} aria-hidden />} label="Option chain" testId="sheet-chain" disabled={!OPTION_CHAIN_SYMBOLS.has(symbol)} onClick={() => (setSelected(symbol), setVisitUnderlying(symbol), router.push("/app/options"))} />
          </div>
          <div className="my-[var(--link-gap)] h-px bg-slate-200" />
          <div className="flex h-11 items-center justify-between">
            <ActionButton icon={<Bell size={16} aria-hidden />} label="Set alert" testId="sheet-alert" disabled={!listed && !chartListed} onClick={() => setAlerting(true)} />
            <ActionButton icon={<FileText size={16} aria-hidden />} label={notes[symbol] ? "Edit notes" : "Add notes"} testId="sheet-notes" onClick={() => openAction({ kind: "note", symbol })} />
            <ActionButton icon={<Target size={16} aria-hidden />} label="Create GTT" testId="sheet-gtt" disabled={!canOrder} onClick={() => (setSelected(symbol), openAction({ kind: "gtt", symbol }))} />
          </div>
        </div>

        {notes[symbol] && (
          <p data-testid="saved-note" className="mx-2 rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">
            {notes[symbol]}
          </p>
        )}

        <DayRange symbol={symbol} type={type} price={price} />
        <Depth symbol={symbol} type={type} />
      </div>
      {alerting && <AlertSetup symbol={symbol} accountOk={listed} deviceOk={chartListed} onClose={() => setAlerting(false)} />}
    </Sheet>
  );
}

export function ActionButton({ icon, label, onClick, disabled, pressed, testId }: { icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean; pressed?: boolean; testId: string }) {
  return (
    <button type="button" disabled={disabled} aria-pressed={pressed} onClick={onClick} data-testid={testId} className={"flex h-11 items-center gap-2 rounded-md text-[14px] font-medium disabled:opacity-40 " + (pressed ? "bg-primary-50 px-2 text-primary-700" : "text-primary-700")}>
      {icon}
      {label}
    </button>
  );
}


function DayRange({ symbol, type, price }: { symbol: string; type: RowQuote["type"]; price: number | null }) {
  const res = useSymbolDetail(symbol);
  const range = res?.source === "live" && res.detail.ohlc.high > 0 && res.detail.ohlc.low > 0 ? res.detail.ohlc : null;
  return (
    <section aria-label="Day's range" data-testid="day-range" className="mx-2 rounded-lg border border-slate-200 p-2.5">
      <h3 className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-slate-400">Day&apos;s range</h3>
      {res === undefined ? (
        <div className="h-8 animate-pulse rounded bg-slate-50" aria-busy="true" />
      ) : range ? (
        <>
          <div className="flex justify-between font-mono text-[12.5px] text-slate-700">
            <span data-testid="range-low">Low {fmtFor(symbol, range.low, type)}</span>
            <span data-testid="range-high">High {fmtFor(symbol, range.high, type)}</span>
          </div>
          <div className="relative mt-2 h-1.5 rounded-full bg-slate-100">
            {price != null && range.high > range.low && (
              <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary" style={{ left: `${Math.min(100, Math.max(0, ((price - range.low) / (range.high - range.low)) * 100))}%` }} />
            )}
          </div>
          {range.open > 0 && <p className="mt-2 font-mono text-[11.5px] text-slate-500">Open {fmtFor(symbol, range.open, type)}</p>}
        </>
      ) : (
        <p data-testid="range-unavailable" className="text-[12px] text-slate-500">
          The day&apos;s range is not available right now.
        </p>
      )}
    </section>
  );
}

function Depth({ symbol, type }: { symbol: string; type: RowQuote["type"] }) {
  const res = useSymbolDetail(symbol);
  const market = useMarketStatus();
  const [twenty, setTwenty] = useState(false);
  let body: React.ReactNode;
  if (res === undefined) body = <div className="h-24 animate-pulse rounded bg-slate-50" aria-busy="true" />;
  else if (res.source === "unsupported") body = <Message text="No market depth for this symbol." />;
  else if (res.source === "unavailable") body = <Message text={DEPTH_NOT_AVAILABLE + "."} />;
  else if (!res.detail.depth) body = <Message text="An index has no order book, so there is no market depth." />;
  else {
    const bids = res.detail.depth.bids.filter((l) => l.price > 0 && l.qty > 0);
    const asks = res.detail.depth.asks.filter((l) => l.price > 0 && l.qty > 0);
    if (bids.length === 0 && asks.length === 0) body = <Message text={market?.open === false ? DEPTH_WHEN_OPEN + "." : DEPTH_NOT_AVAILABLE + "."} />;
    else
      body = (
        <div className="grid grid-cols-2 gap-3 font-mono text-[12px]" data-testid="depth-levels">
          <Side title="Bid" rows={bids} type={type} tone="text-emerald-600" />
          <Side title="Ask" rows={asks} type={type} tone="text-rose-500" />
        </div>
      );
  }
  return (
    <section aria-label="Market depth" data-testid="depth" className="mx-2 rounded-lg border border-slate-200 p-2.5">
      <h3 className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-slate-400">Market depth · 5 levels</h3>
      {body}
      <button type="button" aria-expanded={twenty} data-testid="show-20-depth" onClick={() => setTwenty((v) => !v)} className="mt-2 min-h-[44px] w-full rounded-lg border border-slate-200 text-[13px] font-medium text-slate-700">
        Show 20 depth
      </button>
      {twenty && (
        <p data-testid="depth-20-note" className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-[12px] leading-relaxed text-slate-500">
          Twenty-level depth comes from the exchange&apos;s live stream, which Zestoxx does not have, so it is not shown. The five levels above are the real ones from the quote.
        </p>
      )}
    </section>
  );
}

export const Message = ({ text }: { text: string }) => (
  <p data-testid="depth-message" className="py-2 text-center text-[12.5px] text-slate-500">
    {text}
  </p>
);

export function Side({ title, rows, type, tone }: { title: string; rows: DepthLevel[]; type: RowQuote["type"]; tone: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-[10.5px] uppercase tracking-wide text-slate-400">
        <span>{title}</span>
        <span>Qty</span>
      </div>
      {rows.map((l, i) => (
        <div key={i} className="flex h-[var(--depth-row)] items-center justify-between">
          <span className={tone}>{fmt(l.price, type)}</span>
          <span className="text-slate-600">{l.qty}</span>
        </div>
      ))}
      {rows.length === 0 && <p className="text-[11.5px] text-slate-400">None</p>}
    </div>
  );
}
