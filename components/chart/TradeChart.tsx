"use client";

import React, { useCallback, useEffect, useMemo, useRef } from "react";
import { RotateCcw } from "lucide-react";
import {
  AreaSeries,
  BarSeries,
  BaselineSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesMarkersPluginApi,
  type ISeriesApi,
  type LineData,
  type SeriesType,
  type Time,
  type TickMarkType,
  type UTCTimestamp,
} from "lightweight-charts";
import { ORDINAL_BASE, displayBars, drawingsAllowed, type ChartType, type DisplayBar } from "@/lib/chart/charttypes";
import { fmtBarStamp } from "@/lib/chart/readout";
import type { ScaleMode } from "@/lib/chart/settings";
import { THEMES, type ThemeId } from "@/lib/chart/theme";
import { CHART_LINE, CHART_LINES, DIRECTION } from "@/lib/theme/tokens";
import { withAlpha } from "@/lib/theme/color";
import { PATTERNS, patternMarks } from "@/lib/chart/patterns";
import { edgeSafeLabel } from "@/lib/chart/axis-labels";
import { computeStudies, outputColor, type Num, type StudyInstance, type StudyOutput, type StudyResult } from "@/lib/chart/studies";
import { ATTRIBUTION_LINK_TEXT, ATTRIBUTION_NOTICE, TRADINGVIEW_URL } from "@/lib/chart/notice";
import { defaultView } from "@/lib/chart/view";
import { fmtLevel, type PivotLine } from "@/lib/chart/pivot-points";
import { tagLayout } from "@/lib/technicals/chart-data";
import { buildChartSeries, volumeAvailable, withTimes, type LinePoint, type TimedCandle } from "@/lib/chart/series";
import type { AssetType, Candle } from "@/lib/types";

/**
 * The Trade page's price chart, drawn by TradingView's Lightweight Charts. This component only draws: every value it plots comes
 * from lib/chart/series.ts, which uses the same indicator functions the old SVG chart used. Candles carry a time so that drawings can
 * be anchored by (time, price).
 */
export interface TradeChartProps {
  symbol: string;
  /** names the interval, so that a new one starts on a fresh view */
  timeframe: string;
  /** how the price axis is scaled: normal, logarithmic, or as per cent from the first visible bar */
  scale: ScaleMode;
  /** the price axis upside down */
  invert: boolean;
  /** the chart's light or dark look */
  theme: ThemeId;
  /** the colour-blind look: up is blue and down is wine (from Account → Appearance) */
  colourBlind?: boolean;
  /** grid lines */
  grid: boolean;
  /** the crosshair sticks to the open, high, low or close of the candle (the library's MagnetOHLC mode) */
  magnet: boolean;
  /** bars shorter than a day: the axis and the crosshair show the time of day (IST) */
  intraday: boolean;
  type: AssetType;
  /** how the bars are drawn (see lib/chart/charttypes.ts) */
  chartType: ChartType;
  /** the Renko brick size the user confirmed for this symbol, or null */
  renkoSize: number | null;
  /** the whole history for the timeframe, oldest first; the chart opens on its last `keep` bars and can be panned back */
  candles: Candle[];
  keep: number;
  /** the studies on the chart: overlays on the price, and a native pane for each oscillator */
  studies: StudyInstance[];
  compare: Candle[] | null;
  custom: (number | null)[] | null;
  /** called with the chart once it exists (and null when it is torn down) */
  onChart?: (chart: IChartApi | null, series: ISeriesApi<SeriesType> | null) => void;
  /** called with the bars as charted and the real bars they come from (each with its time) whenever the data is fed */
  onBars?: (bars: DisplayBar[], real: TimedCandle[]) => void;
  /** called with every study worked out on the bars as plotted (and whether it can be shown), whenever they change */
  onStudies?: (results: StudyResult[], hasVolume: boolean) => void;
  /** drawn inside the chart's box, over the plot (the drawing layer) */
  layer?: React.ReactNode;
  /** phone layout: no attribution line here (the phone layout draws its own under its status bar) and no floating reset button (the status bar has "auto") */
  phone?: boolean;
  /** called when the price scale starts or stops fitting itself (auto): a drag on the price axis, or on the plot, takes it off by hand; Auto, a double tap on the axis, or another symbol or timeframe puts it back */
  onAuto?: (auto: boolean) => void;
  /** the pivot-point lines to draw on the price (none: no lines), each a labelled price tag; see lib/chart/pivot-points.ts */
  pivots?: PivotLine[];
  /** called with the "jump to the latest candle and re-scale" action once the chart exists (and with null when it is gone) */
  onReset?: (reset: (() => void) | null) => void;
}

/** Candle colours: up and down are set from the colour-blind setting (blue and wine) at each render; the price line is the mode's chart line; the two study lines keep theirs. */
const COLORS = { up: DIRECTION.normal.light.up, down: DIRECTION.normal.light.down, line: CHART_LINE.light, custom: CHART_LINES.custom as string, compare: CHART_LINES.compare as string };
/** Sets this module's up, down and line colours for the render in progress; idempotent for a given direction and mode. */
function setDirection(d: { up: string; down: string }, mode: "light" | "dark"): void {
  COLORS.up = d.up;
  COLORS.down = d.down;
  COLORS.line = CHART_LINE[mode];
}
const rgba = withAlpha;

type LineName = "custom" | "compare";
const LINE_STYLE: Record<LineName, { color: string; lineWidth: 1 | 2; lineStyle?: LineStyle }> = {
  custom: { color: CHART_LINES.custom, lineWidth: 2 },
  compare: { color: CHART_LINES.compare, lineWidth: 1, lineStyle: LineStyle.Dotted },
};

/** the chart types whose main series takes open, high, low and close */
const MAIN_OHLC: ChartType[] = ["candle", "hollow", "bar", "ha", "renko", "linebreak"];

/** The real time behind a time the chart library was given: a brick's position stands for the time of the bar that made it. */
function realTime(time: Time, labels: number[] | null): number {
  const t = typeof time === "number" ? time : 0;
  if (!labels) return t;
  const k = Math.round((t - ORDINAL_BASE) / 86_400);
  return labels[k] ?? t;
}

const lineOpts = { priceLineStyle: LineStyle.Dotted, lastValueVisible: true } as const;

/** The main series for a chart type. */
function createMain(chart: IChartApi, type: ChartType): ISeriesApi<SeriesType> {
  switch (type) {
    case "hollow":
      // hollow when the bar closed up (close at or above open), filled when it closed down
      return chart.addSeries(CandlestickSeries, { upColor: withAlpha(THEMES.light.background, 0), downColor: COLORS.down, borderUpColor: COLORS.up, borderDownColor: COLORS.down, wickUpColor: COLORS.up, wickDownColor: COLORS.down, borderVisible: true, ...lineOpts });
    case "bar":
      return chart.addSeries(BarSeries, { upColor: COLORS.up, downColor: COLORS.down, ...lineOpts });
    case "line":
      return chart.addSeries(LineSeries, { color: COLORS.line, lineWidth: 2, ...lineOpts });
    case "area":
      return chart.addSeries(AreaSeries, { lineColor: COLORS.line, topColor: rgba(COLORS.line, 0.28), bottomColor: rgba(COLORS.line, 0.02), lineWidth: 2, ...lineOpts });
    case "baseline":
      return chart.addSeries(BaselineSeries, {
        baseValue: { type: "price", price: 0 },
        topLineColor: COLORS.up,
        bottomLineColor: COLORS.down,
        topFillColor1: rgba(COLORS.up, 0.28),
        topFillColor2: rgba(COLORS.up, 0.02),
        bottomFillColor1: rgba(COLORS.down, 0.02),
        bottomFillColor2: rgba(COLORS.down, 0.28),
        lineWidth: 2,
        ...lineOpts,
      });
    default:
      return chart.addSeries(CandlestickSeries, { upColor: COLORS.up, downColor: COLORS.down, borderVisible: false, wickUpColor: COLORS.up, wickDownColor: COLORS.down, ...lineOpts });
  }
}

/** A study output as chart data: a value where there is one, a gap (a point with no value) where there is none, so a line is never joined across a gap. */
function studyPoints(o: StudyOutput, values: readonly Num[], times: readonly UTCTimestamp[], bars: readonly TimedCandle[]) {
  return values.map((v, i) => {
    if (v === null || !Number.isFinite(v)) return { time: times[i] };
    if (o.kind === "line") return { time: times[i], value: v };
    // histograms: volume takes the candle's direction; the others their sign, or whether they rose from the bar before
    const prev = i > 0 ? values[i - 1] : null;
    const up = o.key === "volume" ? bars[i].close >= bars[i].open : o.hist === "change" ? (prev === null ? v >= 0 : v >= prev) : v >= 0;
    return { time: times[i], value: v, color: o.key === "volume" ? `${up ? COLORS.up : COLORS.down}66` : up ? COLORS.up : COLORS.down };
  });
}

const toLine = (pts: LinePoint[]): LineData<UTCTimestamp>[] => pts.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }));

export default function TradeChart(p: TradeChartProps) {
  // up and down for this render (the series are made again when they change: see ensureMain)
  const direction = DIRECTION[p.colourBlind ? "cb" : "normal"][p.theme];
  setDirection(direction, p.theme);
  const box = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  /** the main series: candles, bars, a line... whichever the chart type draws */
  const candleRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const mainType = useRef<string>("");
  /** the candlestick pattern marks, on the main series */
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  /** for Renko and Line Break: the real time of each brick, by position, so the axis and the crosshair can show it */
  const labels = useRef<number[] | null>(null);
  const intradayRef = useRef(false);
  /** the series of the studies, by study and output (`uid:key`) */
  const studySeries = useRef(new Map<string, ISeriesApi<SeriesType>>());
  /** how many panes the chart had when their sizes were last set (so a pane the user resized is not reset by a tick) */
  const paneCount = useRef(1);
  const onStudies = useRef(p.onStudies);
  const studiesReported = useRef("");
  const hasVolumeRef = useRef(false);
  const lines = useRef<Partial<Record<LineName, ISeriesApi<SeriesType>>>>({});
  /** the pivot-point price lines, the series they were made on, and the function that lays their tags out again when the price scale has moved */
  const pivotDrawn = useRef<{ host: ISeriesApi<SeriesType> | null; items: { line: IPriceLine; l: PivotLine }[] }>({ host: null, items: [] });
  const layPivots = useRef<() => void>(() => {});
  const shownKey = useRef("");
  /** the range to show once the chart has a size: setting it on a chart that is still 0 wide is lost */
  const pendingView = useRef<{ from: number; to: number } | null>(null);
  const applyPendingRef = useRef<(() => void) | null>(null);
  /** a fingerprint of the bars last reported, so the same bars are never reported twice (reporting re-renders the parent, which re-renders this) */
  const reported = useRef("");
  /** how many bars are charted, and how many the chart opens on: what "Reset view" goes back to */
  const phoneLayout = !!p.phone;
  const barCount = useRef(0);
  const keepRef = useRef(p.keep);
  const onChart = useRef(p.onChart);
  const onBars = useRef(p.onBars);
  const onAuto = useRef(p.onAuto);
  useEffect(() => {
    onAuto.current = p.onAuto;
    onChart.current = p.onChart;
    onBars.current = p.onBars;
    onStudies.current = p.onStudies;
    keepRef.current = p.keep;
  });

  /** The main series for the chart type, made again when the type changes (a series cannot change its kind). */
  const ensureMain = (chart: IChartApi, type: ChartType): ISeriesApi<SeriesType> => {
    const made = `${type}|${COLORS.up}|${COLORS.line}`;
    if (candleRef.current && mainType.current === made) return candleRef.current;
    if (candleRef.current) {
      try {
        chart.removeSeries(candleRef.current);
      } catch {
        // already gone
      }
    }
    const s = createMain(chart, type);
    candleRef.current = s;
    markersRef.current = null; // the marks belonged to the old series
    mainType.current = made;
    onChart.current?.(chart, s);
    return s;
  };

  /** Jump to the latest candle and re-scale: the opening range of bars again, and the price scale fitted to what is in sight. */
  const resetView = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.priceScale("right").applyOptions({ autoScale: true });
    chart.timeScale().setVisibleLogicalRange(defaultView(barCount.current, keepRef.current));
  }, []);

  const onReset = p.onReset;
  useEffect(() => {
    onReset?.(resetView);
    return () => onReset?.(null);
  }, [onReset, resetView]);

  // Create the chart once.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // a label the left edge would cut ("ct" for "Oct", ")9:30") or the price axis would cut ("13:3" for "13:30") is dropped: an empty string draws nothing,
    // null is the library's own text
    const tickLabel = (time: Time, kind: TickMarkType) =>
      edgeSafeLabel(chartRef.current?.timeScale().timeToCoordinate(time) ?? null, kind, labels.current ? fmtBarStamp(realTime(time, labels.current), false) : null, chartRef.current?.timeScale().width() ?? null);
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: THEMES.light.muted, fontSize: 12, attributionLogo: false },
      grid: { vertLines: { color: THEMES.light.grid }, horzLines: { color: THEMES.light.grid } },
      // on a phone the axis is at least 44 px wide, so there is a finger's width to drag, even when its labels are narrower
      rightPriceScale: { borderColor: THEMES.light.border, scaleMargins: { top: 0.08, bottom: 0.08 }, ...(phoneLayout ? { minimumWidth: 44 } : {}) },
      timeScale: {
        borderColor: THEMES.light.border,
        rightOffset: 4,
        timeVisible: false,
        secondsVisible: false,
        tickMarkFormatter: tickLabel,
      },
      crosshair: { mode: CrosshairMode.Normal },
      localization: { timeFormatter: (time: Time) => fmtBarStamp(realTime(time, labels.current), intradayRef.current && !labels.current) },
      // Horizontal drags pan the chart and two fingers pinch it. On a phone the chart screen does not scroll, so a vertical drag is the chart's too: on the
      // plot it moves the price range, and on the price axis it stretches or squeezes it (the library takes a vertical drag on the axis for a page scroll
      // unless this is on). Elsewhere a vertical swipe still scrolls the page.
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: phoneLayout },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true } },
    });
    chartRef.current = chart;
    // a finger on the chart is the chart's: the browser must not start a pan of its own and cancel the drag
    if (phoneLayout) chart.chartElement().style.touchAction = "none";
    const applyPending = () => {
      const v = pendingView.current;
      if (v && el.clientWidth > 0) {
        pendingView.current = null;
        chart.timeScale().setVisibleLogicalRange(v);
      }
    };
    // what is in sight, for tests and for anyone reading the page: the first and last visible bar (as positions in the data)
    // the width of the price axis at the right edge, so what floats over the plot can stay clear of it (and tests can check that it does)
    const publishAxis = () => {
      el.dataset.axisWidth = String(Math.round(chart.priceScale("right").width()));
      el.dataset.timeAxisHeight = String(Math.round(chart.timeScale().height()));
    };
    // the library keeps each label it has formatted until the options change, so when the view moves the formatter is given again: the labels are asked for afresh,
    // from where each one now lies
    let axisFrom = Number.NaN;
    let axisTo = Number.NaN;
    const onRange = (r: { from: number; to: number } | null) => {
      publishAxis();
      if (r && (r.from !== axisFrom || r.to !== axisTo)) {
        axisFrom = r.from;
        axisTo = r.to;
        chart.applyOptions({ timeScale: { tickMarkFormatter: (time: Time, kind: TickMarkType) => tickLabel(time, kind) } });
      }
      if (r) el.dataset.view = JSON.stringify({ from: Math.round(r.from * 10) / 10, to: Math.round(r.to * 10) / 10 });
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    // keep the floating quick-tool bar (about 56 px at the top of the plot) clear of the candles, so every price on screen can be tapped
    const reserveTop = () => {
      const h = el.clientHeight;
      if (h > 0) chart.priceScale("right").applyOptions({ scaleMargins: { top: Math.min(0.3, Math.max(0.08, 60 / h)), bottom: 0.08 } });
    };
    // the price range in sight and whether the scale is fitting itself (auto), for the status bar, for tests, and for anyone reading the page
    let lastRange = "";
    let lastAuto: boolean | null = null;
    let raf = 0;
    const publishPriceRange = () => {
      const sc = chart.priceScale("right");
      const r = sc.getVisibleRange();
      const text = r ? JSON.stringify({ lo: Math.round(r.from * 100) / 100, hi: Math.round(r.to * 100) / 100, auto: sc.options().autoScale }) : "";
      if (text !== lastRange) {
        lastRange = text;
        el.dataset.priceRange = text;
        layPivots.current(); // the tags are laid out again: the price scale has moved
      }
      if (r) {
        const auto = sc.options().autoScale;
        if (auto !== lastAuto) {
          lastAuto = auto;
          onAuto.current?.(auto);
        }
      }
      raf = requestAnimationFrame(publishPriceRange);
    };
    raf = requestAnimationFrame(publishPriceRange);
    const ro = new ResizeObserver(() => {
      publishAxis();
      reserveTop();
      applyPending();
    });
    reserveTop();
    ro.observe(el);
    applyPendingRef.current = applyPending;
    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      cancelAnimationFrame(raf);
      ro.disconnect();
      applyPendingRef.current = null;
      onChart.current?.(null, null);
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      mainType.current = "";
      markersRef.current = null;
      labels.current = null;
      studySeries.current = new Map();
      paneCount.current = 1;
      studiesReported.current = "";
      lines.current = {};
      shownKey.current = "";
    };
  }, [phoneLayout]);

  // How the chart looks: the price scale (and whether it is inverted), the grid, the crosshair, the theme. Changing these never moves the view or reloads the data.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const th = THEMES[p.theme];
    chart.applyOptions({
      layout: { textColor: th.text },
      rightPriceScale: { mode: p.scale === "log" ? PriceScaleMode.Logarithmic : p.scale === "percent" ? PriceScaleMode.Percentage : PriceScaleMode.Normal, invertScale: p.invert, borderColor: th.border },
      timeScale: { borderColor: th.border },
      grid: { vertLines: { visible: p.grid, color: th.grid }, horzLines: { visible: p.grid, color: th.grid } },
      crosshair: { mode: p.magnet ? CrosshairMode.MagnetOHLC : CrosshairMode.Normal, vertLine: { color: th.crosshair, labelBackgroundColor: th.crosshairLabel }, horzLine: { color: th.crosshair, labelBackgroundColor: th.crosshairLabel } },
    });
    const el = box.current;
    if (el) {
      el.dataset.scale = p.scale;
      el.dataset.grid = p.grid ? "1" : "0";
      el.dataset.magnet = p.magnet ? "1" : "0";
      el.dataset.invert = p.invert ? "1" : "0";
      el.dataset.theme = p.theme;
      el.dataset.textColor = chart.options().layout.textColor;
      const o = chart.options();
      el.dataset.priceMode = String(o.rightPriceScale.mode);
      el.dataset.crosshairMode = String(o.crosshair.mode);
    }
  }, [p.scale, p.grid, p.magnet, p.invert, p.theme]);

  const input = useMemo(() => ({ ...p }), [p]);

  // Feed the data. The view (how many bars are in sight) is only reset when the dataset changes, so live ticks, and toggling
  // an indicator, never move what the user is looking at.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const today = new Date().toISOString().slice(0, 10);
    const real = withTimes(input.candles, today);
    const rebuilt = !drawingsAllowed(input.chartType);
    intradayRef.current = input.intraday;
    chart.applyOptions({ timeScale: { timeVisible: input.intraday && !rebuilt } });
    const compare = input.compare && !rebuilt ? withTimes(input.compare, today) : null;
    // what is plotted: the real bars, or Heikin Ashi, or Renko / Line Break bricks
    const timed = displayBars(input.chartType, real, input.renkoSize);
    labels.current = rebuilt ? timed.map((b) => b.realT as number) : null;
    const candleSeries = ensureMain(chart, input.chartType);
    const last = timed[timed.length - 1];
    const print = `${input.chartType}|${input.renkoSize}|${timed.length}|${timed[0]?.t}|${last?.t}|${last?.open}|${last?.high}|${last?.low}|${last?.close}`;
    if (print !== reported.current) {
      reported.current = print;
      onBars.current?.(timed, real);
    }
    const s = buildChartSeries({
      candles: timed,
      type: input.type,
      showMA: false,
      showEMA: false,
      showBB: false,
      showVolume: false,
      compare,
      // line inputs are one value per bar; if a bar was dropped for a non-increasing time they no longer line up, and are not plotted
      custom: input.custom && !rebuilt && input.custom.length === timed.length ? input.custom : null,
      rsi: null,
    });
    barCount.current = s.candles.length;
    if (MAIN_OHLC.includes(input.chartType)) candleSeries.setData(s.candles.map((c) => ({ ...c, time: c.time as UTCTimestamp })) as never);
    else {
      // line, area and baseline draw the close; a baseline's base is the first close in view
      if (input.chartType === "baseline" && s.candles.length) candleSeries.applyOptions({ baseValue: { type: "price", price: s.candles[0].close } } as never);
      candleSeries.setData(s.candles.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })) as never);
    }

    // compare and the custom formula
    const want: Record<LineName, LinePoint[] | null> = { custom: s.custom, compare: s.compare };
    (Object.keys(want) as LineName[]).forEach((name) => {
      const pts = want[name];
      const existing = lines.current[name];
      if (!pts) {
        if (existing) {
          chart.removeSeries(existing);
          delete lines.current[name];
        }
        return;
      }
      let series = existing as ISeriesApi<"Line"> | undefined;
      if (!series) {
        const st = LINE_STYLE[name];
        series = chart.addSeries(LineSeries, { color: st.color, lineWidth: st.lineWidth, lineStyle: st.lineStyle ?? LineStyle.Solid, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
        lines.current[name] = series;
      }
      series.setData(toLine(pts));
    });

    // the studies: overlays on the price, a native pane (Lightweight Charts' own) for each oscillator
    const hasVolume = volumeAvailable(timed, input.type);
    hasVolumeRef.current = hasVolume;
    const results = computeStudies(input.studies, timed, { hasVolume, intraday: input.intraday && !rebuilt, bricks: rebuilt, hasOi: timed.some((b) => typeof b.oi === "number") });
    const times = timed.map((b) => b.t as UTCTimestamp);
    const wantKeys = new Set<string>();
    for (const r of results) if (r.availability.ok) r.def.outputs.forEach((o) => wantKeys.add(`${r.instance.uid}:${o.key}`));
    // take away what is no longer wanted first, so that pane numbers are right before anything is added or moved
    for (const [k, s] of studySeries.current) {
      if (!wantKeys.has(k)) {
        try {
          chart.removeSeries(s);
        } catch {
          // already gone
        }
        studySeries.current.delete(k);
      }
    }
    let pane = 0;
    for (const r of results) {
      if (!r.availability.ok) continue;
      const paneIndex = r.def.placement === "pane" ? ++pane : 0;
      r.def.outputs.forEach((o, oi) => {
        const k = `${r.instance.uid}:${o.key}`;
        const values = r.values[o.key] ?? [];
        const color = outputColor(r.instance, r.def, o);
        const isVolume = r.def.id === "volume";
        const common = { lastValueVisible: paneIndex > 0 && o.kind === "line", priceLineVisible: false } as const;
        const rangeOpt = r.def.range ? { autoscaleInfoProvider: () => ({ priceRange: { minValue: (r.def.range as [number, number])[0], maxValue: (r.def.range as [number, number])[1] } }) } : {};
        let s = studySeries.current.get(k);
        if (!s) {
          s =
            o.kind === "histogram"
              ? chart.addSeries(HistogramSeries, { ...common, color, ...(isVolume ? { priceFormat: { type: "volume" }, priceScaleId: "vol", lastValueVisible: false } : {}), ...rangeOpt }, paneIndex)
              : chart.addSeries(LineSeries, { ...common, color, lineWidth: o.width ?? 1, lineStyle: o.dashed ? LineStyle.Dashed : LineStyle.Solid, crosshairMarkerVisible: false, ...rangeOpt }, paneIndex);
          if (isVolume) s.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
          if (oi === 0) for (const level of r.def.levels ?? []) s.createPriceLine({ price: level, color: CHART_LINES.level, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: "" });
          studySeries.current.set(k, s);
        } else {
          s.applyOptions({ color, ...(o.kind === "line" ? { lineWidth: o.width ?? 1 } : {}) } as never);
          if (s.getPane().paneIndex() !== paneIndex) s.moveToPane(paneIndex);
        }
        s.setData(studyPoints(o, values, times, timed) as never);
      });
    }
    // candlestick patterns: plain grey labelled circles on the candles (educational; see lib/chart/patterns.ts)
    const pat = results.find((r) => r.def.marks && r.availability.ok);
    const marks = pat ? patternMarks(timed, (pat.values.marks ?? []).map((c) => (c ? PATTERNS[c - 1].id : null))) : [];
    if (marks.length > 0 || markersRef.current) {
      if (markersRef.current) markersRef.current.setMarkers(marks as never);
      else markersRef.current = createSeriesMarkers(candleSeries, marks as never);
    }
    const paneN = chart.panes().length;
    if (paneN !== paneCount.current) {
      paneCount.current = paneN;
      chart.panes().forEach((pn, i) => pn.setStretchFactor(i === 0 ? 3 : 1));
    }
    const studiesKey = `${input.studies.map((x) => `${x.uid}:${x.id}:${JSON.stringify(x.params)}`).join(",")}|${hasVolume}|${input.intraday}|${print}`;
    if (studiesKey !== studiesReported.current) {
      studiesReported.current = studiesKey;
      onStudies.current?.(results, hasVolume);
    }

    // the view
    // a different dataset (another symbol or timeframe, or the real history replacing the starting series: its first bar differs) resets the view;
    // a live tick, or toggling an indicator, never does
    const key = `${input.symbol}|${input.timeframe}|${input.chartType}|${input.renkoSize}|${timed.length ? timed[0].t : 0}`;
    if (shownKey.current !== key) {
      shownKey.current = key;
      // another symbol or timeframe: the price scale fits the new data again, whatever was set by hand on the old one (a tick never does this)
      chart.priceScale("right").applyOptions({ autoScale: true });
      const n = s.candles.length;
      pendingView.current = defaultView(n, input.keep);
      applyPendingRef.current?.();
    }

    // a summary for tests and for anyone reading the page source: what is plotted
    const el = box.current;
    if (el) {
      const lastOf = (a: Num[] | undefined): number | null => (a && a.length ? a[a.length - 1] : null);
      el.dataset.chartType = input.chartType;
      el.dataset.intraday = input.intraday ? "1" : "0";
      el.dataset.series = JSON.stringify({
        chartType: input.chartType,
        bars: s.candles.length,
        volume: results.find((r) => r.def.id === "volume" && r.availability.ok)?.values.volume?.length ?? 0,
        custom: s.custom?.length ?? 0,
        compare: s.compare?.length ?? 0,
        lastClose: s.candles.length ? s.candles[s.candles.length - 1].close : null,
      });
      // each study as plotted: its panes, how many values each output has, and the last one
      el.dataset.markers = JSON.stringify(marks.reduce<Record<string, number>>((acc, m) => ({ ...acc, [m.text]: (acc[m.text] ?? 0) + 1 }), {}));
      el.dataset.studies = JSON.stringify(
        results.map((r) => ({
          uid: r.instance.uid,
          id: r.def.id,
          available: r.availability.ok,
          reason: r.availability.ok ? null : r.availability.reason,
          pane: r.availability.ok && r.def.outputs[0] ? studySeries.current.get(`${r.instance.uid}:${r.def.outputs[0].key}`)?.getPane().paneIndex() ?? null : null,
          values: Object.fromEntries(r.def.outputs.map((o) => [o.key, (r.values[o.key] ?? []).filter((v) => v !== null).length])),
          last: Object.fromEntries(r.def.outputs.map((o) => [o.key, lastOf(r.values[o.key])])),
        }))
      );
    }
  }, [input]);

  // The pivot-point lines: price lines on the main series (made again when the series is: another chart type or look), each tagged "R1 24,950.25". Tags that would sit on
  // each other are folded into the first one's (the Technicals chart's own spacing: tagLayout), and every line is still drawn.
  const pivotKey = (p.pivots ?? []).map((l) => `${l.name}:${l.price}`).join("|");
  useEffect(() => {
    const series = candleRef.current;
    const chart = chartRef.current;
    const el = box.current;
    const drawn = pivotDrawn.current;
    for (const x of drawn.items) {
      try {
        drawn.host?.removePriceLine(x.line);
      } catch {
        // the series it was on is gone, and the line with it
      }
    }
    drawn.items = [];
    drawn.host = series;
    layPivots.current = () => {};
    const want = p.pivots ?? [];
    if (!chart || !series || want.length === 0) {
      el?.removeAttribute("data-pivots");
      return;
    }
    const colour = (l: PivotLine) => (l.side === "pivot" ? CHART_LINES.level : l.side === "resistance" ? COLORS.up : COLORS.down);
    const style = (l: PivotLine) => (l.style === "solid" ? LineStyle.Solid : l.style === "dotted" ? LineStyle.Dotted : LineStyle.Dashed);
    for (const l of want) drawn.items.push({ l, line: series.createPriceLine({ price: l.price, color: colour(l), lineWidth: 1, lineStyle: style(l), axisLabelVisible: true, title: `${l.name} ${fmtLevel(l.price)}` }) });
    const lay = () => {
      const items = pivotDrawn.current.items;
      if (items.length === 0 || pivotDrawn.current.host !== candleRef.current) return;
      const ys = items.map((x) => series.priceToCoordinate(x.l.price));
      const out = tagLayout(items.map((x, i) => ({ id: x.l.name, title: x.l.name, y: ys[i] })));
      const titles: string[] = [];
      items.forEach((x, i) => {
        // the first of a group of close tags carries every name, and its own price; the others show nothing of their own
        const title = out[i].show ? `${x.l.name} ${fmtLevel(x.l.price)}${out[i].title.slice(x.l.name.length)}` : "";
        x.line.applyOptions({ title, axisLabelVisible: out[i].show });
        if (out[i].show) titles.push(title);
      });
      // (what is written on the chart, for a test to read: the chart is a canvas)
      el?.setAttribute("data-pivot-tags", titles.join("|"));
    };
    layPivots.current = lay;
    lay();
    el?.setAttribute("data-pivots", JSON.stringify(want.map((l) => ({ name: l.name, price: l.price, style: l.style, color: colour(l) }))));
    const id = requestAnimationFrame(lay);
    return () => {
      cancelAnimationFrame(id);
      layPivots.current = () => {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pivotKey, p.chartType, p.theme, p.colourBlind, p.phone]);

  return (
    <div className="flex h-full w-full flex-col">
      <div className="relative min-h-0 flex-1">
        <div ref={box} data-testid="trade-chart" className="h-full w-full" />
        {p.layer}
        {!p.phone && <button
          type="button"
          aria-label="Reset view"
          title="Reset view: jump to the latest candle and re-scale"
          data-testid="reset-view"
          onClick={resetView}
          className="absolute bottom-9 right-[72px] z-20 flex h-11 min-w-[44px] items-center justify-center rounded-full bg-surface/95 text-slate-600 shadow ring-1 ring-slate-200 hover:text-slate-900"
        >
          <RotateCcw size={16} aria-hidden />
        </button>}
      </div>
      {!p.phone && <p data-testid="chart-attribution" className="mt-1 shrink-0 text-[10.5px] leading-snug text-slate-400">
        <a href={TRADINGVIEW_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-slate-500 underline-offset-2 hover:underline">
          {ATTRIBUTION_LINK_TEXT}
        </a>
        <span> · {ATTRIBUTION_NOTICE}</span>
      </p>}
    </div>
  );
}
