"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { ArrowLeft, BellPlus, RefreshCw, Search, X } from "lucide-react";
import AlertSetup from "@/components/alerts/AlertSetup";
import { useCandleAlerts } from "@/components/alerts/useCandleAlerts";
import MiniChart from "@/components/technicals/MiniChart";
import LearnMore from "@/components/LearnMore";
import PivotLine from "@/components/technicals/PivotLine";
import SymbolSearch from "@/components/technicals/SymbolSearch";
import { load as loadCandleRows, candlesReadAt } from "@/components/chart/useCandles";
import { infoFor } from "@/lib/dynamic-symbols";
import { marketStatus } from "@/lib/market-calendar";
import { readBeforeFinal } from "@/lib/chart/sessionBar";
import type { Selection } from "@/lib/chart/intervals";
import { analyze, rowsToBars, type Analysis } from "@/lib/technicals/analyze";
import { DEFAULT_FRAME, FRAMES, frameOf, type Frame, type FrameId } from "@/lib/technicals/frames";
import { fmtClock, fmtDay } from "@/lib/technicals/freshness";
import { technicalsPath } from "@/lib/technicals/home";
import { istDay } from "@/lib/technicals/pivots";
import { rememberSearch } from "@/lib/technicals/recents";
import { rsiZone } from "@/lib/technicals/reads";
import type { TBar } from "@/lib/technicals/indicators";
import type { TEvent } from "@/lib/technicals/events";
import { groupRuns, runSize, splitByAge, type EventRun } from "@/lib/technicals/group";
import { DEFAULT_SHOW, type Show } from "@/lib/technicals/chart-data";

/**
 * Technicals for one symbol: counts of indicators, classic pivot levels, average crossovers, RSI, a breakout watch and a dated list of events, all worked
 * out in lib/technicals from the same candles the chart draws. Educational data: nothing here says what to do, and nothing is made up: a number that
 * needs more bars than there are shows '--' and says how many it needs.
 */

// the chart draws on a canvas: it is loaded on this page only, when there are candles to draw
const PriceChart = dynamic(() => import("@/components/technicals/PriceChart"), {
  ssr: false,
  loading: () => <div data-testid="tech-chart-loading" aria-busy="true" className="h-[220px] w-full animate-pulse rounded-lg bg-slate-100" />,
});

const px = (n: number | null | undefined): string => (n === null || n === undefined || !Number.isFinite(n) ? "--" : n.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 }));
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const when = (t: number, frame: Frame): string => {
  const date = istDay(t);
  const wd = WEEKDAY[new Date(t + 19_800_000).getUTCDay()];
  return frame.barSeconds ? `${wd} ${fmtDay(date).slice(0, -5)}, ${fmtClock(t)}` : `${wd} ${fmtDay(date)}`;
};

type Load = { key: string; status: "loading" | "ready" | "error"; bars: TBar[]; readAt: number | null; error: string | null };

const FRESH_TONE: Record<string, string> = {
  live: "bg-emerald-50 text-emerald-800",
  delayed: "bg-amber-100 text-amber-900",
  "last-session": "bg-slate-100 text-slate-700",
  none: "bg-slate-100 text-slate-700",
};

function Card({ id, title, children, note, learn }: { id: string; title: string; children: React.ReactNode; note?: string; /** the FAQ answer that explains this card in full: a "Learn more" link after the note */ learn?: string }) {
  return (
    <section data-testid={id} aria-label={title} className="rounded-xl border border-slate-200 bg-surface p-3">
      <h2 className="text-[13px] font-semibold uppercase tracking-wide text-slate-500">{title}</h2>
      {note && (
        <p className="mt-0.5 text-[11.5px] leading-snug text-slate-500">
          {note}
          {learn && (
            <>
              {" "}
              <LearnMore id={learn} />
            </>
          )}
        </p>
      )}
      <div className="mt-2">{children}</div>
    </section>
  );
}

const CHIPS: { id: keyof Show; label: string }[] = [
  { id: "averages", label: "Averages" },
  { id: "pivots", label: "Pivots" },
  { id: "range", label: "20-bar range" },
];

function ChartCard({ a, frame, symbol }: { a: Analysis; frame: Frame; symbol: string }) {
  const [show, setShow] = useState<Show>(DEFAULT_SHOW);
  return (
    <Card id="tech-chart-card" title="Chart" note={`The latest 60 ${frame.label} candles. Drag sideways to move along them; the page scrolls as usual.`}>
      <div role="group" aria-label="Lines on the chart" data-testid="chart-chips" className="mb-2 grid grid-cols-3 gap-1.5">
        {CHIPS.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={show[c.id]}
            data-testid={`chart-chip-${c.id}`}
            onClick={() => setShow((s) => ({ ...s, [c.id]: !s[c.id] }))}
            className={"min-h-[44px] rounded-lg border px-2 text-[13px] font-semibold " + (show[c.id] ? "border-primary bg-primary text-on-primary" : "border-slate-200 bg-surface text-slate-700")}
          >
            {c.label}
          </button>
        ))}
      </div>
      <PriceChart analysis={a} frame={frame} symbol={symbol} show={show} />
    </Card>
  );
}

const dirWord = { up: "pointing up", flat: "flat", down: "pointing down" } as const;
const dirTone = { up: "text-emerald-700", flat: "text-slate-600", down: "text-rose-600" } as const;

function Counts({ a }: { a: Analysis }) {
  const c = a.counts;
  const total = c.up + c.flat + c.down;
  return (
    <Card id="tech-counts" title="Indicators at a glance" note="Counts of indicators, not a signal">
      <div className="grid grid-cols-3 gap-2 text-center">
        {(["up", "flat", "down"] as const).map((d) => (
          <div key={d} className="rounded-lg bg-slate-50 py-2">
            <div data-testid={`count-${d}`} className={`font-mono text-[22px] font-semibold ${dirTone[d]}`}>
              {total === 0 ? "--" : c[d]}
            </div>
            <div className="text-[11.5px] text-slate-500">{d === "up" ? "Pointing up" : d === "flat" ? "Flat" : "Pointing down"}</div>
          </div>
        ))}
      </div>
      <p data-testid="count-unavailable" className="mt-2 text-[12px] text-slate-500">
        {c.unavailable === 0 ? `All ${total} readings are worked out.` : `${c.unavailable} of ${total + c.unavailable} readings have too few bars yet (${a.closed.length} closed bars here) and are left out of the counts.`}
      </p>
      <details className="mt-2 text-[12.5px]">
        <summary className="min-h-[44px] cursor-pointer py-3 font-medium text-slate-700">What is counted</summary>
        <ul className="space-y-1.5 pb-1" data-testid="reads-list">
          {a.reads.map((r) => (
            <li key={r.id} className="flex flex-col">
              <span className="font-medium text-slate-800">
                {r.label}: <span className={r.dir ? dirTone[r.dir] : "text-slate-400"}>{r.dir ? dirWord[r.dir] : "--"}</span>
              </span>
              <span className="text-slate-500">{r.detail}</span>
            </li>
          ))}
        </ul>
      </details>
    </Card>
  );
}

function Pivots({ a }: { a: Analysis }) {
  return (
    <Card id="tech-pivots" title="Pivot levels" note="Classic pivots: worked out from one day's high, low and close." learn="pivots">
      {a.pivots ? (
        <>
          <p data-testid="pivot-label" className="text-[13px] font-semibold text-slate-800">
            {a.pivots.label}
          </p>
          <p data-testid="pivot-source" className="mb-1 text-[12px] text-slate-600">
            From {fmtDay(a.pivots.period.date)}: high {px(a.pivots.period.high)}, low {px(a.pivots.period.low)}, close {px(a.pivots.period.close)}.
          </p>
          <p data-testid="pivot-method" className="mb-1 text-[12px] text-slate-600">
            Method: Classic. The Trade chart can also draw Fibonacci or Camarilla levels, which are different numbers from the same day.
          </p>
          {a.pivots.gap && (
            <p data-testid="pivot-gap" className="mb-1 text-[12px] text-slate-600">
              The candles do not hold {fmtDay(a.pivots.expected)} yet, so these levels come from {fmtDay(a.pivots.period.date)}, the newest day in them.
            </p>
          )}
          <PivotLine levels={a.pivots.levels} price={a.pivots.priceStale ? null : a.price} />
          <p className="text-[11.5px] text-slate-500">
            R1 to R3 are the levels above the pivot, S1 to S3 below it.{" "}
            {a.pivots.priceStale ? (
              <span data-testid="pivot-price-note">Price is not drawn: today&apos;s candle has not arrived, and the newest close in the candles is from an earlier day.</span>
            ) : (
              "Price is the latest in the candles."
            )}
          </p>
        </>
      ) : (
        <p data-testid="pivot-none" className="text-[13px] text-slate-600">
          -- The candles hold one day only, so there is no previous day to work the levels from. Try the 1D frame.
        </p>
      )}
    </Card>
  );
}

function Averages({ a }: { a: Analysis }) {
  const row = (id: string, label: string, text: string, dir: "up" | "flat" | "down" | null) => (
    <li data-testid={id} className="flex flex-col py-1.5">
      <span className="text-[12px] font-medium text-slate-500">{label}</span>
      <span className={`text-[13.5px] ${dir ? "text-slate-800" : "text-slate-500"}`}>{dir ? text : text.startsWith("--") ? text : `-- ${text}`}</span>
    </li>
  );
  return (
    <Card id="tech-averages" title="Averages and RSI" note="Averages follow the price: they describe what has already happened." learn="averages">
      <ul className="divide-y divide-slate-100">
        {row("tech-sma-5-20", "5 and 20 bar averages", a.sma5v20.text, a.sma5v20.dir)}
        {row("tech-sma-50-200", "50 and 200 bar averages", a.sma50v200.text, a.sma50v200.dir)}
        <li data-testid="tech-rsi" className="flex flex-col py-1.5">
          <span className="text-[12px] font-medium text-slate-500">RSI (14)</span>
          {a.rsi ? (
            <span className="text-[13.5px] text-slate-800">
              <span className="font-mono font-semibold">{a.rsi.value.toFixed(1)}</span>: {rsiZone(a.rsi.value).text}
            </span>
          ) : (
            <span className="text-[13.5px] text-slate-500">-- needs 15 closed bars, has {a.closed.length}</span>
          )}
        </li>
      </ul>
    </Card>
  );
}

function Watch({ a }: { a: Analysis }) {
  const w = a.watch;
  const s = a.squeeze;
  return (
    <Card id="tech-watch" title="Breakout watch" note="Highest high and lowest low of the last 20 closed bars. A breakout is counted when a bar closes beyond them." learn="range-20">
      {w.enough ? (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[13px]">
          <div data-testid="watch-high">
            <dt className="text-[11.5px] text-slate-500">20-bar high</dt>
            <dd className="font-mono font-semibold text-slate-900">{px(w.high)}</dd>
            <dd className="text-[12px] text-slate-500">{w.toHigh === null ? "--" : w.toHigh >= 0 ? `${w.toHigh.toFixed(2)}% above the price` : `${Math.abs(w.toHigh).toFixed(2)}% below the price`}</dd>
          </div>
          <div data-testid="watch-low">
            <dt className="text-[11.5px] text-slate-500">20-bar low</dt>
            <dd className="font-mono font-semibold text-slate-900">{px(w.low)}</dd>
            <dd className="text-[12px] text-slate-500">{w.toLow === null ? "--" : w.toLow >= 0 ? `${w.toLow.toFixed(2)}% below the price` : `${Math.abs(w.toLow).toFixed(2)}% above the price`}</dd>
          </div>
        </dl>
      ) : (
        <p data-testid="watch-none" className="text-[13px] text-slate-600">
          -- needs 20 closed bars, has {w.bars}.
        </p>
      )}
      {w.formingBeyond && (
        <p data-testid="watch-forming" className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[12.5px] text-amber-900">
          The price is {w.formingBeyond === "up" ? "above the 20-bar high" : "below the 20-bar low"} now, but the bar is still forming. It is not counted until it closes there.
        </p>
      )}
      {w.recent && (
        <p data-testid="watch-recent" className="mt-2 text-[13px] text-slate-800">
          <span className="font-medium">Latest: </span>
          {w.recent.dir === "up" ? "a bar closed above the 20-bar high" : "a bar closed below the 20-bar low"} ({px(w.recent.level)}) at {px(w.recent.close)}, {w.recent.volumeRatio === null ? "volume not available" : `volume ${w.recent.volumeRatio.toFixed(2)} times the 20-bar average`}.{" "}
          {w.recent.retest ? <span data-testid="watch-retest">{w.recent.retest.text}</span> : "No return to the broken level yet."}
        </p>
      )}
      {!w.volumeAvailable && w.enough && (
        <p data-testid="watch-novolume" className="mt-2 text-[12px] text-slate-500">
          Volume not available for this symbol, so breakouts are listed without a volume comparison.
        </p>
      )}
      <div data-testid="tech-squeeze" className="mt-3 border-t border-slate-100 pt-2">
        <div className="text-[11.5px] text-slate-500">Range now (Bollinger width, last 100 bars)</div>
        {s.state ? (
          <p className="text-[13px] text-slate-800">
            {s.state === "narrow" ? "Narrow: possible consolidation." : s.state === "wide" ? "Wide: the range is large for this symbol lately." : "Normal."}{" "}
            <span className="text-slate-500">
              Width {((s.width as number) * 100).toFixed(2)}% of the average, lower than {Math.round(100 - (s.rank as number))}% of the last 100 bars.
            </span>
          </p>
        ) : (
          <p className="text-[13px] text-slate-500">-- needs {s.needed} closed bars, has {s.bars}.</p>
        )}
      </div>
    </Card>
  );
}

const DIR_DOT = { up: "bg-emerald-500", down: "bg-rose-500", neutral: "bg-slate-400" } as const;

function Events({ a, frame }: { a: Analysis; frame: Frame }) {
  const [open, setOpen] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [showOlder, setShowOlder] = useState(false);
  const win = (idx: number, before: number, after: number) => {
    const from = Math.max(0, idx - before);
    const to = Math.min(a.closed.length, idx + after + 1);
    return { bars: a.closed.slice(from, to), mark: idx - from };
  };
  const { recent, older } = useMemo(() => {
    const latest = a.closed.length ? a.closed[a.closed.length - 1].t : 0;
    return splitByAge(groupRuns(a.events), latest);
  }, [a.events, a.closed]);
  const olderCount = older.reduce((n, r) => n + runSize(r), 0);
  const unit = frame.barSeconds === null ? "day" : "bar";
  const toggleRun = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const row = (e: TEvent, nested = false) => {
    const isOpen = open === e.id;
    const small = win(e.index, 17, 6);
    const big = win(e.index, 30, 10);
    return (
      <li key={e.id} data-testid={`event-${e.id}`} className={nested ? "border-l-2 border-slate-100 pl-2" : undefined}>
        <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : e.id)} className="flex min-h-[56px] w-full items-center justify-between gap-3 py-2 text-left">
          <span className="min-w-0">
            <span className="flex items-start gap-1.5 text-[13.5px] font-medium leading-snug text-slate-900">
              <span aria-hidden className={`mt-[7px] inline-block h-2 w-2 shrink-0 rounded-full ${DIR_DOT[e.dir]}`} />
              <span>{e.title}</span>
            </span>
            <span className="mt-0.5 block pl-3.5 text-[12px] text-slate-500">{when(e.t, frame)}</span>
          </span>
          <MiniChart bars={small.bars} mark={small.mark} width={96} height={44} label={`Candles around: ${e.title}`} testId={`event-chart-${e.id}`} />
        </button>
        {isOpen && (
          <div data-testid={`event-how-${e.id}`} className="pb-3 pl-3.5">
            <p className="text-[12.5px] font-medium text-slate-700">How it was detected</p>
            <p className="mt-0.5 text-[13px] leading-relaxed text-slate-700">{e.how}</p>
            <div className="mt-2 overflow-hidden rounded-lg bg-slate-50">
              <MiniChart bars={big.bars} mark={big.mark} width={300} height={120} label={`Larger candles around: ${e.title}`} />
            </div>
            <p className="mt-1 text-[11.5px] text-slate-500">Possible, not certain: a shape or a crossing describes what the candles did, not what comes next.</p>
          </div>
        )}
      </li>
    );
  };

  const run = (r: EventRun) => {
    const id = r.head.id;
    const isOpen = expanded.has(id);
    return (
      <React.Fragment key={id}>
        {row(r.head)}
        {r.more.length > 0 && (
          <li data-testid={`run-${id}`} className="py-0.5">
            <button
              type="button"
              aria-expanded={isOpen}
              data-testid={`run-more-${id}`}
              onClick={() => toggleRun(id)}
              className="min-h-[44px] w-full rounded-lg bg-slate-50 px-3 text-left text-[13px] font-medium text-slate-700"
            >
              {isOpen ? `Hide the ${r.more.length} earlier ${unit}${r.more.length === 1 ? "" : "s"}` : `and ${r.more.length} more ${unit}${r.more.length === 1 ? "" : "s"}`}
            </button>
            {isOpen && <ul className="mt-1">{r.more.map((e) => row(e, true))}</ul>}
          </li>
        )}
      </React.Fragment>
    );
  };

  return (
    <Card id="tech-events" title="Events" note="Dated, newest first, from the closed bars. The last three months are shown. Tap one to see how it was detected.">
      {a.events.length === 0 ? (
        <p data-testid="events-none" className="text-[13px] text-slate-600">
          No events found in these {a.closed.length} closed bars.
        </p>
      ) : (
        <>
          {recent.length === 0 && (
            <p data-testid="events-none-recent" className="text-[13px] text-slate-600">
              No events in the last three months.
            </p>
          )}
          <ul className="divide-y divide-slate-100">{recent.map(run)}</ul>
          {olderCount > 0 && (
            <button
              type="button"
              aria-expanded={showOlder}
              data-testid="events-show-older"
              onClick={() => setShowOlder((v) => !v)}
              className="mt-2 min-h-[44px] w-full rounded-lg border border-slate-300 px-4 text-[13px] font-semibold text-slate-800"
            >
              {showOlder ? "Hide older events" : `Show older events (${olderCount})`}
            </button>
          )}
          {showOlder && <ul data-testid="events-older" className="mt-1 divide-y divide-slate-100">{older.map(run)}</ul>}
        </>
      )}
    </Card>
  );
}

export default function TechnicalsView({ symbol }: { symbol: string }) {
  const router = useRouter();
  const info = infoFor(symbol);
  const [frameId, setFrameId] = useState<FrameId>(DEFAULT_FRAME);
  const frame = frameOf(frameId);
  const [attempt, setAttempt] = useState(0);
  const [searching, setSearching] = useState(false); // the search for another symbol is open
  const [alerting, setAlerting] = useState(false); // the sheet for an alert on this symbol is open
  const key = `${symbol}|${frame.interval}|${frame.range}`;
  const [state, setState] = useState<Load>({ key: "", status: "loading", bars: [], readAt: null, error: null });
  const [now, setNow] = useState<number>(() => Date.now());

  // the daily candles, once more when the session's own bar is due and they were read before it: one request, after which readAt is later than that moment
  // (the same for a time frame of intraday bars: the last bar was still filling in if they were read before the close and the bar is complete now)
  const lateRead = state.key === key && state.status === "ready" && state.readAt !== null && readBeforeFinal(state.readAt, now, frame.barSeconds !== null);

  useEffect(() => {
    let cancelled = false;
    const sel = { interval: frame.interval, range: frame.range } as Selection;
    loadCandleRows(symbol, sel, attempt > 0 || lateRead).then(
      (rows) => {
        if (!cancelled) setState({ key, status: "ready", bars: rowsToBars(rows), readAt: candlesReadAt(symbol, sel) ?? Date.now(), error: null });
      },
      (e: unknown) => {
        if (!cancelled) setState({ key, status: "error", bars: [], readAt: null, error: e instanceof Error ? e.message : "Candles are not available right now." });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [symbol, frame.interval, frame.range, key, attempt, lateRead]);

  // the labels (live, delayed, last session) are worked out again every 15 s from the clock; no request is made
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const current = state.key === key;
  const market = marketStatus(new Date(now));
  const a = useMemo(() => (current && state.status === "ready" ? analyze(state.bars, frame, now, { open: market.open, label: market.label }) : null), [current, state, frame, now, market.open, market.label]);
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  // the indicator and breakout alerts of this symbol are checked here, against the closed candles already on this page: nothing more is asked for
  useCandleAlerts(symbol, frameId, a ? a.closed : null);
  const back = () => (window.history.length > 1 ? router.back() : router.push("/app/technicals"));
  const switchTo = (to: string, name: string) => {
    rememberSearch({ symbol: to, name });
    setSearching(false);
    if (to !== symbol) router.push(technicalsPath(to));
  };

  return (
    <div data-testid="technicals" className="mx-auto max-w-xl space-y-3 pb-4">
      <div className="flex items-start gap-2">
        <button type="button" onClick={back} aria-label="Back" data-testid="tech-back" className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-700">
          <ArrowLeft size={20} aria-hidden />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-[20px] font-semibold leading-tight text-slate-900">
            Technicals <span className="font-normal text-slate-500">· {info.name}</span>
          </h1>
          <p data-testid="tech-symbol" className="text-[12px] text-slate-500">
            {symbol.replace(/^IDX /, "")}
            {info.type === "index" ? " · index" : ""}
          </p>
        </div>
        <button type="button" onClick={() => setSearching((s) => !s)} aria-label="Search another symbol" aria-expanded={searching} data-testid="tech-search-open" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-700">
          <Search size={18} aria-hidden />
        </button>
        <button type="button" onClick={() => setAlerting(true)} aria-label="Set an alert on this symbol" data-testid="tech-alert-open" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-700">
          <BellPlus size={18} aria-hidden />
        </button>
        <button type="button" onClick={refresh} aria-label="Read the candles again" data-testid="tech-refresh" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-700">
          <RefreshCw size={18} aria-hidden />
        </button>
      </div>

      {searching && (
        <div data-testid="tech-search-panel" onKeyDown={(e) => e.key === "Escape" && setSearching(false)} className="flex items-start gap-1">
          <div className="min-w-0 flex-1">
            <SymbolSearch autoFocus onPick={switchTo} testId="tech-search" />
          </div>
          <button type="button" onClick={() => setSearching(false)} aria-label="Close the search" data-testid="tech-search-close" className="flex h-12 w-11 shrink-0 items-center justify-center rounded-lg text-slate-700">
            <X size={18} aria-hidden />
          </button>
        </div>
      )}

      <div role="group" aria-label="Time frame" data-testid="tech-frames" className="grid grid-cols-4 gap-1.5">
        {FRAMES.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={f.id === frameId}
            data-testid={`tf-${f.id}`}
            onClick={() => setFrameId(f.id)}
            className={"min-h-[44px] rounded-lg border px-2 text-[13px] font-semibold " + (f.id === frameId ? "border-primary bg-primary text-on-primary" : "border-slate-200 bg-surface text-slate-700")}
          >
            {f.label}
          </button>
        ))}
      </div>

      <p data-testid="tech-disclaimer" className="text-[12px] font-medium text-slate-600">
        Educational data, not a recommendation.
      </p>

      {(!current || state.status === "loading") && (
        <div data-testid="tech-loading" role="status" aria-busy="true" className="space-y-3">
          <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-48 animate-pulse rounded-xl bg-slate-100" />
          <span className="sr-only">Loading candles</span>
        </div>
      )}

      {current && state.status === "error" && (
        <div data-testid="tech-error" role="alert" className="rounded-xl border border-slate-200 bg-surface p-3 text-[13.5px] text-slate-700">
          <p>{state.error} Nothing is shown in its place: Zestoxx does not make numbers up.</p>
          <button type="button" onClick={refresh} className="mt-2 min-h-[44px] rounded-lg border border-slate-300 px-4 text-[13px] font-semibold text-slate-800">
            Try again
          </button>
        </div>
      )}

      {a && (
        <>
          <div data-testid="tech-freshness" data-state={a.fresh.state} className={`rounded-lg px-3 py-2 text-[12.5px] ${FRESH_TONE[a.fresh.state]}`}>
            <span className="font-semibold">{a.fresh.label}.</span> {a.fresh.detail}{" "}
            <span data-testid="tech-bars-note">
              {a.closed.length} closed bar{a.closed.length === 1 ? "" : "s"}
              {a.fresh.forming ? " (the bar in progress is not counted)" : ""}
              {state.readAt ? `, read at ${fmtClock(state.readAt)}` : ""}.
            </span>
          </div>
          {a.bars.length === 0 ? (
            <p data-testid="tech-nodata" className="rounded-xl border border-slate-200 bg-surface p-3 text-[13.5px] text-slate-700">
              There are no candles for this symbol in this time frame, so there is nothing to work out. Try another frame.
            </p>
          ) : (
            <>
              <ChartCard a={a} frame={frame} symbol={symbol} />
              <Counts a={a} />
              <Pivots a={a} />
              <Averages a={a} />
              <Watch a={a} />
              <Events a={a} frame={frame} />
            </>
          )}
        </>
      )}

      {alerting && <AlertSetup symbol={symbol} frame={frameId} lastBarT={a && a.closed.length > 0 ? a.closed[a.closed.length - 1].t : null} onClose={() => setAlerting(false)} />}

      <p className="px-1 text-[11.5px] leading-snug text-slate-500">
        Worked out in your browser from the candles the chart uses. Not investment advice. <Link href="/data-sources" className="underline">Data sources</Link>
      </p>
    </div>
  );
}
