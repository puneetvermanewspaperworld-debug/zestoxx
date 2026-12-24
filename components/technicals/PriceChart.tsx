"use client";

import React, { useEffect, useId, useMemo, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import LearnMore from "@/components/LearnMore";
import { fmtBarStamp } from "@/lib/chart/readout";
import { useChartTheme, useTheme } from "@/lib/theme/store";
import { withAlpha } from "@/lib/theme/color";
import type { Analysis } from "@/lib/technicals/analyze";
import { AVERAGE_LENGTHS, VISIBLE_BARS, chartColors, chartModel, chartSummary, drawnNames, numberHidden, tagLayout, type ChartColors, type Show } from "@/lib/technicals/chart-data";
import type { Frame } from "@/lib/technicals/frames";

/**
 * The small candle chart at the top of the Technicals page, drawn by Lightweight Charts from the candles the page already holds (it asks for nothing). It
 * draws what lib/technicals/chart-data.ts works out, and says in words what it drew (a screen reader's and a test's way of reading a canvas).
 *
 * On a phone a vertical swipe on the chart scrolls the page: only a horizontal drag moves the chart, the mouse wheel is left to the page, and the library is
 * not told to take the touch (touch-action stays pan-y).
 *
 * There are no event markers on the candles, on purpose. They were tried at 360 px: sixty bars share about 300 px, so a bar is 5 px wide and a marker is wider
 * than it; a run of events (ten breakouts on ten days) became a solid band over the candles, ordinary events overlapped each other and the candles, there was no
 * room for a label to say which event was which, and red and green arrows read as up and down calls, which this page does not make. The events list under the
 * chart gives each event its own small chart with the bar marked.
 */
const rgba = withAlpha;
const HEIGHT = 220;

/** A price line and what its tag says on its own. */
interface Level {
  line: IPriceLine;
  id: string;
  price: number;
  title: string;
}

/**
 * Closely spaced levels crowd the price axis. The pivot R1 and the 20-bar high can be a rupee apart, and a tag is about 16 px tall: two tags then sit on each
 * other, and the chart's own axis numbers show through beside and behind them. So: a tag within a few pixels of the one above it is folded into that one
 * ("R1 · 20-bar high"; the lines are all still drawn), and a plain axis number within a few pixels of a tag is left out. A tag's own number is always written.
 */
export default function PriceChart({ analysis, frame, symbol, show }: { analysis: Analysis; frame: Frame; symbol: string; show: Show }) {
  const { prefs, mode } = useTheme();
  const chartMode = useChartTheme(mode);
  const colourBlind = prefs.colourBlind;
  const colors = useMemo(() => chartColors(chartMode, colourBlind), [chartMode, colourBlind]);
  const model = useMemo(() => chartModel(analysis), [analysis]);
  const summaryId = useId();
  const box = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candles = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lines = useRef<Map<number, ISeriesApi<"Line">>>(new Map());
  const priceLines = useRef<Level[]>([]);
  /** where the tags that are showing sit on the axis (pixels from the top), so a plain axis number under one can be left out */
  const shownYs = useRef<number[]>([]);
  const shownKey = useRef("");
  const viewKey = useRef<string>("");
  const intraday = frame.barSeconds !== null;
  const relayoutRef = useRef<() => void>(() => {});

  // (these use only refs, so the copies the effects below hold from the first render stay right)
  const axisFormat = () => ({
    type: "custom" as const,
    minMove: 0.01,
    formatter: (p: number): string => {
      const text = p.toFixed(2);
      // a tag's own number is always written; any other number under or against a tag is left out
      if (priceLines.current.some((l) => l.price === p)) return text;
      const y = candles.current?.priceToCoordinate(p) ?? null;
      return numberHidden(y, shownYs.current) ? "" : text;
    },
  });
  const layTags = () => {
    const series = candles.current;
    if (!series) return;
    const items = priceLines.current;
    const ys = items.map((l) => series.priceToCoordinate(l.price));
    const out = tagLayout(items.map((l, i) => ({ id: l.id, title: l.title, y: ys[i] })));
    items.forEach((l, i) => l.line.applyOptions({ title: out[i].title, axisLabelVisible: out[i].show }));
    // (what is written on the axis, for a test to read: the chart is a canvas)
    box.current?.setAttribute("data-tags", out.filter((o) => o.show).map((o) => o.title).join(","));
    shownYs.current = items.flatMap((_, i) => (out[i].show && ys[i] !== null ? [ys[i] as number] : []));
    const key = out.map((o, i) => `${o.show ? o.title : "-"}@${Math.round(ys[i] ?? -1)}`).join("|");
    if (key !== shownKey.current) {
      shownKey.current = key;
      // the axis numbers are written again, now that the tags have moved
      series.applyOptions({ priceFormat: axisFormat() });
    }
  };

  // what has to be redrawn: the page re-works its numbers every 15 s with the same candles, and a redraw would throw away where the reader had panned to
  const last = model.candles[model.candles.length - 1];
  const sig = `${symbol}|${frame.id}|${model.candles.length}|${last?.time}|${last?.close}|${model.forming}|${model.pivotDate}|${model.range?.high}|${model.range?.low}`;
  const latest = useRef({ model, show, colors });
  // (set before the effects below run: effects run in the order they are written)
  useEffect(() => {
    latest.current = { model, show, colors };
  });

  // the chart, made once
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: latest.current.colors.text, fontSize: 11, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: latest.current.colors.grid } },
      rightPriceScale: { borderColor: latest.current.colors.border, scaleMargins: { top: 0.1, bottom: 0.08 } },
      timeScale: { borderColor: latest.current.colors.border, rightOffset: 3, timeVisible: intraday, secondsVisible: false },
      crosshair: { mode: CrosshairMode.Normal },
      localization: { timeFormatter: (time: Time) => fmtBarStamp(typeof time === "number" ? time : 0, intraday) },
      // a vertical swipe belongs to the page; the chart moves on a sideways drag, and the wheel scrolls the page
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { mouseWheel: false, pinch: true, axisPressedMouseMove: false, axisDoubleClickReset: false },
    });
    chartRef.current = chart;
    candles.current = chart.addSeries(CandlestickSeries, { borderVisible: false, priceLineVisible: false, lastValueVisible: false, priceFormat: axisFormat() });
    for (const len of AVERAGE_LENGTHS) {
      lines.current.set(len, chart.addSeries(LineSeries, { lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }));
    }
    const lineMap = lines.current;
    // the tags are laid out again whenever the price scale may have moved: the first paint, a resize, a pan or a zoom
    let frame = 0;
    const again = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => layTags());
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(again);
    const watcher = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(again);
    watcher?.observe(el);
    relayoutRef.current = again;
    return () => {
      cancelAnimationFrame(frame);
      watcher?.disconnect();
      relayoutRef.current = () => {};
      shownYs.current = [];
      shownKey.current = "";
      chart.remove();
      chartRef.current = null;
      candles.current = null;
      priceLines.current = [];
      lineMap.clear();
      viewKey.current = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intraday]);

  // the colours: when the look changes
  useEffect(() => {
    const chart = chartRef.current;
    const series = candles.current;
    if (!chart || !series) return;
    chart.applyOptions({
      layout: { textColor: colors.text },
      grid: { horzLines: { color: colors.grid } },
      rightPriceScale: { borderColor: colors.border },
      timeScale: { borderColor: colors.border },
    });
    series.applyOptions({ upColor: colors.up, downColor: colors.down, wickUpColor: colors.up, wickDownColor: colors.down });
    for (const len of AVERAGE_LENGTHS) lines.current.get(len)?.applyOptions({ color: colors.average[len] });
    // (the candles carry their own colours for the one still forming: they are set again with the data)
  }, [colors, intraday]);

  // the data, when the candles change
  useEffect(() => {
    const chart = chartRef.current;
    const series = candles.current;
    if (!chart || !series) return;
    const { model: m, colors: c } = latest.current;
    series.setData(
      m.candles.map((x) =>
        x.forming
          ? { time: x.time as UTCTimestamp, open: x.open, high: x.high, low: x.low, close: x.close, color: rgba(x.close >= x.open ? c.up : c.down, 0.45), wickColor: rgba(x.close >= x.open ? c.up : c.down, 0.45) }
          : { time: x.time as UTCTimestamp, open: x.open, high: x.high, low: x.low, close: x.close }
      )
    );
    for (const avg of m.averages) lines.current.get(avg.len)?.setData(avg.points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    // the latest bars in view, once for each symbol and frame (not on each refresh)
    const key = `${symbol}|${frame.id}`;
    if (viewKey.current !== key && m.candles.length > 0) {
      viewKey.current = key;
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(-1, m.candles.length - VISIBLE_BARS), to: m.candles.length + 2 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, intraday, colors]);

  // the lines: which are switched on
  useEffect(() => {
    const series = candles.current;
    if (!series) return;
    for (const len of AVERAGE_LENGTHS) lines.current.get(len)?.applyOptions({ visible: show.averages });
    for (const l of priceLines.current) series.removePriceLine(l.line);
    priceLines.current = [];
    const c: ChartColors = colors;
    // (the pivots first: when levels are folded together a tag is named for the first of them)
    if (show.pivots) {
      for (const p of model.pivots) {
        priceLines.current.push({
          id: p.name,
          price: p.value,
          title: p.name,
          line: series.createPriceLine({
            price: p.value,
            color: p.name.startsWith("R") ? c.up : p.name.startsWith("S") ? c.down : c.pivot,
            lineWidth: 1,
            lineStyle: p.name === "P" ? LineStyle.Solid : LineStyle.Dotted,
            axisLabelVisible: true,
            title: p.name,
          }),
        });
      }
    }
    if (show.range && model.range) {
      for (const [price, title] of [[model.range.high, "20-bar high"], [model.range.low, "20-bar low"]] as const) {
        priceLines.current.push({ id: title, price, title, line: series.createPriceLine({ price, color: c.range, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title }) });
      }
    }
    shownKey.current = "";
    relayoutRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show.averages, show.pivots, show.range, sig, colors, intraday]);

  const summary = chartSummary(model, show, frame);
  return (
    <div>
      <div
        ref={box}
        role="img"
        aria-labelledby={summaryId}
        data-testid="tech-chart"
        data-theme={chartMode}
        data-background={colors.background}
        data-up={colors.up}
        data-down={colors.down}
        data-colour-blind={colourBlind ? "true" : "false"}
        data-drawn={drawnNames(show).join(",")}
        data-bars={model.candles.length}
        data-last-close={model.candles.length ? model.candles[model.candles.length - 1].close : undefined}
        data-vert-touch-drag="false"
        style={{ height: HEIGHT }}
        className="w-full overflow-hidden"
      />
      <ul data-testid="tech-chart-legend" className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-slate-600">
        {show.averages &&
          model.averages
            .filter((x) => x.last !== null)
            .map((x) => (
              <li key={x.len} data-testid={`legend-avg-${x.len}`} className="flex items-center gap-1">
                <span aria-hidden className="inline-block h-[3px] w-4 rounded-full" style={{ background: colors.average[x.len] }} />
                {x.len}-bar
              </li>
            ))}
        {show.averages && model.averages.some((x) => x.last !== null) && (
          <li data-testid="legend-avg-note">
            N-bar: the average close of the last N candles. <LearnMore id="averages" />
          </li>
        )}
        {show.range && model.range && (
          <li data-testid="legend-range">
            Dashed: highest and lowest price of the last 20 bars. <LearnMore id="range-20" />
          </li>
        )}
        {show.pivots && model.pivots.length > 0 && <li data-testid="legend-pivots">Dotted: pivot levels</li>}
        {model.forming && <li data-testid="legend-forming">Paler candle: still forming</li>}
      </ul>
      <p id={summaryId} data-testid="tech-chart-summary" className="sr-only">
        {summary}
      </p>
    </div>
  );
}
