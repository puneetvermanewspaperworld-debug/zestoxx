"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { IChartApi, ISeriesApi, SeriesType } from "lightweight-charts";
import { drawingsAllowed, type DisplayBar } from "@/lib/chart/charttypes";
import { cloneOffset, type Drawing } from "@/lib/chart/drawings";
import type { TimedCandle } from "@/lib/chart/series";
import { toggleFavourite } from "@/lib/chart/favourites";
import { MAX_STUDIES, nextUid, type ChartSettings } from "@/lib/chart/settings";
import { STUDY_MAP, defaultParams, nextColor, type StudyResult } from "@/lib/chart/studies";
import ChartControls, { type FeedInfo, type FullscreenApi } from "./ChartControls";
import StudyLegend, { LegendCorner } from "./StudyLegend";
import { useChartPrefs } from "./useChartPrefs";
import ChartToolbox, { ChartProperties } from "./ChartToolbox";
import CrosshairReadout from "./CrosshairReadout";
import { QuickBar, ToolRail } from "./ChartOverlays";
import DrawingLayer from "./DrawingLayer";
import TradeChart, { type TradeChartProps } from "./TradeChart";
import type { SettingsUpdate } from "./useChartSettings";
import { useDrawings } from "./useDrawings";
import { FeedStatus } from "./ChartControls";
import { PhoneAttribution, PhoneTopBar, StatusBar, type PhoneExtras } from "./PhoneBars";
import PhoneRail from "./PhoneRail";
import ZoomLayer from "./ZoomLayer";
import { useIndexLot } from "./useIndexLot";
import { useLevelAlerts } from "./useLevelAlerts";
import TradeLines from "./TradeLines";
import { SetPriceButton, SetPriceLayer, SetPriceRow } from "./SetPrice";
import type { SetKind } from "@/lib/chart/set-price";
import { PAPER_BUY, PAPER_SELL } from "@/lib/labels";
import { useTheme } from "@/lib/theme/store";
import { PivotChip } from "./PivotPoints";
import { usePivots } from "./usePivots";
import type { PivotSetting } from "@/lib/chart/pivot-points";

/**
 * The Trade page's chart with its drawing tools: the chart, the drawing layer over it, and the toolbox. Drawings belong to the symbol
 * and are kept in this browser (see lib/chart/storage.ts).
 */
/** Heights of the chart in pixels, on a phone and on a wide screen, before any oscillator pane: each pane adds PANE_PX. */
const BASE_PX = { phone: 320, wide: 360 };
const PANE_PX = 120;

/** The phone layout of the chart (see PhoneBars.tsx): the page says which one, and hands over what belongs to the page. */
export interface PhoneLayout {
  mode: "portrait" | "landscape";
  extras: PhoneExtras;
  /** landscape: what goes at the start of the single top row (the back button and symbol) */
  lead?: React.ReactNode;
  /** landscape: at the end of the same row (the order buttons and the arrow that pulls the drawer up) */
  trail?: React.ReactNode;
  /** landscape: at the right end of the line under the status bar */
  footer?: React.ReactNode;
}

export default function ChartWithTools({ settings, update, feed, phone, accountSymbol, accountLast, accountShares, onTrade, ...chartProps }: Omit<TradeChartProps, "onChart" | "onBars" | "onStudies" | "layer" | "chartType" | "renkoSize" | "studies" | "scale" | "grid" | "magnet" | "invert" | "theme" | "phone" | "onReset"> & {
  settings: ChartSettings;
  update: SettingsUpdate;
  feed: FeedInfo;
  phone?: PhoneLayout;
  /** the paper account's name for what is charted (a share's symbol, or an option contract's id): its levels are drawn as lines. None: no lines (an index, which cannot be traded) */
  accountSymbol?: string | null;
  /** the price the profit or loss is worked out from (the live price of the symbol when not given) */
  accountLast?: number | null;
  /** false for an option contract: it has an average price but no resting orders, and its own order screens */
  accountShares?: boolean;
  /** a wide screen: the Buy and Sell buttons of the chart's tools bar (the order panel beside the chart is where the order is placed); none when there is nothing to trade */
  onTrade?: (side: "buy" | "sell") => void;
}) {
  const { prefs: themePrefs, mode: appMode } = useTheme();
  const colourBlind = themePrefs.colourBlind;
  const appDark = appMode === "dark";
  const api = useDrawings(chartProps.symbol);
  const chartType = settings.type;
  const renkoSize = settings.renko[chartProps.symbol] ?? null;
  const drawable = drawingsAllowed(chartType);
  const [ctx, setCtx] = useState<{ chart: IChartApi; series: ISeriesApi<SeriesType> } | null>(null);
  /** the bars as plotted (Heikin Ashi, bricks...) and the real bars they come from */
  const [bars, setBars] = useState<DisplayBar[]>([]);
  const [realBars, setRealBars] = useState<TimedCandle[]>([]);
  const [sizingRequest, setSizingRequest] = useState(0);
  const prefs = useChartPrefs(settings, update);
  const [studyState, setStudyState] = useState<{ results: StudyResult[]; hasVolume: boolean }>({ results: [], hasVolume: true });
  const [studyRequest, setStudyRequest] = useState<{ uid: number; n: number } | null>(null);
  const pivotState = usePivots({ setting: settings.pivots, symbol: chartProps.symbol, interval: feed.selection.interval, assetType: chartProps.type, real: feed.showRanges });
  const pivotLines = pivotState.kind === "ready" ? pivotState.lines : undefined;
  const studiesApi = {
    pivots: { setting: settings.pivots, state: pivotState, set: (patch: Partial<PivotSetting>) => update((prev) => ({ pivots: { ...prev.pivots, ...patch } })) },
    studies: settings.studies,
    results: studyState.results,
    context: { hasVolume: studyState.hasVolume, intraday: chartProps.intraday, bricks: !drawable, hasOi: realBars.some((b) => typeof b.oi === "number") },
    add: (id: string) =>
      update((prev) => {
        const def = STUDY_MAP[id];
        if (!def || prev.studies.length >= MAX_STUDIES) return {};
        const single = def.outputs.length === 1 && def.outputs[0].kind === "line";
        return { studies: [...prev.studies, { uid: nextUid(prev.studies), id, params: defaultParams(def), ...(single ? { color: nextColor(prev.studies) } : {}) }] };
      }),
    remove: (uid: number) => update((prev) => ({ studies: prev.studies.filter((s) => s.uid !== uid) })),
    clear: () => update({ studies: [] }),
    favourites: settings.favStudies,
    toggleFavourite: (id: string) => update((prev) => ({ favStudies: toggleFavourite(prev.favStudies, id) })),
    setParams: (uid: number, params: Record<string, number>) => update((prev) => ({ studies: prev.studies.map((s) => (s.uid === uid ? { ...s, params } : s)) })),
  };
  // Fullscreen: the chart takes the whole screen (a fixed overlay, so it works where the Fullscreen API does not, as on an iPhone), and the
  // browser's own fullscreen is asked for as well. Landscape: the same, and the screen is asked to turn sideways; where the browser cannot
  // lock rotation a note says so.
  const [full, setFull] = useState(false);
  const [landscape, setLandscape] = useState(false);
  const [fsNote, setFsNote] = useState<string | null>(null);
  const apiFull = useRef(false);
  /** the same element as `root`, for the fullscreen request (kept apart so the scroll-anchoring effect does not touch what the callbacks use) */
  const stage = useRef<HTMLDivElement | null>(null);
  const leave = useCallback(async () => {
    setFull(false);
    setLandscape(false);
    setFsNote(null);
    const was = apiFull.current;
    apiFull.current = false;
    try {
      if (was && document.fullscreenElement) await document.exitFullscreen();
    } catch {
      // not in the browser's fullscreen any more
    }
    try {
      screen.orientation?.unlock?.();
    } catch {
      // nothing was locked
    }
  }, []);
  const enter = useCallback(async () => {
    setFull(true);
    try {
      await stage.current?.requestFullscreen?.();
      apiFull.current = true;
    } catch {
      // the overlay is already full screen; the browser just would not go further
    }
  }, []);
  const fullscreen: FullscreenApi = {
    on: full,
    toggle: () => void (full ? leave() : enter()),
    landscape,
    toggleLandscape: () => {
      if (landscape) {
        void leave();
        return;
      }
      setLandscape(true);
      void enter().then(async () => {
        try {
          await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.("landscape");
          setFsNote(null);
        } catch {
          setFsNote("This browser cannot turn the screen for you. Turn your phone sideways.");
        }
      });
    },
    note: fsNote,
  };
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector('[role="dialog"]')) void leave();
    };
    // the browser's own fullscreen was left (Escape, a back gesture): so is ours
    const onChange = () => {
      if (apiFull.current && !document.fullscreenElement) void leave();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onChange);
    };
  }, [full, leave]);

  const onStudies = useCallback((results: StudyResult[], hasVolume: boolean) => setStudyState({ results, hasVolume }), []);
  // each oscillator is a pane of its own: the chart is taller by that much
  const paneCount = studyState.results.filter((r) => r.availability.ok && r.def.placement === "pane").length;
  const lot = useIndexLot(chartProps.symbol, chartProps.type);
  const { alerted, viewFor } = useLevelAlerts(chartProps.symbol, api.committed, api.loaded);
  // the tool rail starts open on a wide screen and collapsed on a phone, where it would cover too much of the chart
  const [railOpen, setRailOpen] = useState(() => !phone && (typeof window === "undefined" || window.innerWidth >= 640));
  const [zoomOn, setZoomOn] = useState(false);
  // whether the price scale is fitting itself (auto): a drag on the axis or the plot takes it off, Auto puts it back
  const [scaleAuto, setScaleAuto] = useState(true);
  const resetView = useRef<(() => void) | null>(null);
  const onReset = useCallback((f: (() => void) | null) => {
    resetView.current = f;
  }, []);
  const times = useMemo(() => bars.map((b) => b.t), [bars]);
  // a phone: the drawing tools sit behind one button of the tool row and open over the chart's left edge, so the chart has the whole width; Escape closes them
  const toolsOpen = !!phone && drawable && settings.phoneTools;
  useEffect(() => {
    if (!toolsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector('[role="dialog"]')) update({ phoneTools: false });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toolsOpen, update]);
  // Stop-loss / Target / GTT: "pick a price" on the chart (a share or ETF that can be traded; an index or an option contract has none of these orders)
  const [setKind, setSetKind] = useState<SetKind | null>(null);
  const canSetPrice = !!accountSymbol && accountShares !== false;
  // a phone has one Set price button in its tool row, and a wide chart in full screen has it over the plot: a row under the chart would take the chart's height there. A wide chart of fixed height keeps the row.
  const setPriceButton = canSetPrice ? <SetPriceButton symbol={accountSymbol} kind={setKind} onKind={setSetKind} ready={!!ctx} /> : null;
  const setPriceRow = canSetPrice && !phone && !full ? <SetPriceRow symbol={accountSymbol} kind={setKind} onKind={setSetKind} ready={!!ctx} /> : null;
  const setPriceLayer = ctx && canSetPrice ? <SetPriceLayer chart={ctx.chart} series={ctx.series} symbol={accountSymbol} kind={setKind} mode={settings.theme} colourBlind={colourBlind} onExit={() => setSetKind(null)} /> : null;
  const tradeLines = ctx && settings.tradeLines && accountSymbol ? <TradeLines chart={ctx.chart} series={ctx.series} symbol={accountSymbol} last={accountLast} mode={settings.theme} colourBlind={colourBlind} phone={!!phone} shares={accountShares !== false} /> : null;

  // Opening the property bar below the chart pushes the page content under it down; the browser's scroll anchoring would answer by
  // scrolling the page to keep that content still, which moves the chart under the finger. Anchoring is turned off on the page's
  // scroller while the chart is here.
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    let n: HTMLElement | null = root.current;
    while (n) {
      const s = getComputedStyle(n);
      if (s.overflowY === "auto" || s.overflowY === "scroll") break;
      n = n.parentElement;
    }
    const scroller = n ?? document.documentElement;
    const before = scroller.style.overflowAnchor;
    scroller.style.overflowAnchor = "none";
    return () => {
      scroller.style.overflowAnchor = before;
    };
  }, []);

  const onBars = useCallback((b: DisplayBar[], real: TimedCandle[]) => {
    setBars(b);
    setRealBars(real);
  }, []);
  const onChart = useCallback((chart: IChartApi | null, series: ISeriesApi<SeriesType> | null) => setCtx(chart && series ? { chart, series } : null), []);
  const cloneBy = useCallback((d: Drawing) => cloneOffset(d, times), [times]);

  if (phone) {
    const controls = { symbol: chartProps.symbol, fullscreen, settings, update, feed, bars: realBars, sizingRequest, studies: studiesApi, prefs, studyRequest, onStudyMenuClosed: () => setStudyRequest(null) };
    const hasStudies = studyState.results.length > 0;
    const quickShown = drawable && (api.tool !== "select" || !!api.selectedId);
    const zoomActive = zoomOn && api.tool === "select";
    return (
      <div
        ref={(el) => {
          root.current = el;
          stage.current = el;
        }}
        className={(full ? "fixed inset-0 z-[60] " : "h-full ") + "flex min-h-0 flex-col " + (settings.theme === "dark" ? "zx-dark" : "zx-light bg-surface")}
        data-testid="chart-with-tools"
        data-phone={phone.mode}
        data-tool={api.tool}
        data-fullscreen={full ? "1" : "0"}
        data-landscape={landscape ? "1" : "0"}
        data-theme={settings.theme}
      >
        <PhoneTopBar p={controls} extras={phone.extras} lead={phone.lead} trail={phone.trail} tools={drawable ? { open: toolsOpen, inUse: api.tool !== "select" || zoomActive, toggle: () => update({ phoneTools: !settings.phoneTools }) } : undefined} setPrice={setPriceButton} />
        <div className="flex min-h-0 flex-1">
          <div className={"relative min-w-0 flex-1" + (feed.status === "loading" ? " opacity-60" : "")} aria-busy={feed.status === "loading"}>
            <TradeChart
              colourBlind={colourBlind}
              {...chartProps}
              studies={settings.studies}
              scale={settings.scale}
              grid={settings.grid}
              magnet={settings.magnet}
              invert={settings.invert}
              theme={settings.theme}
              onStudies={onStudies}
              chartType={chartType}
              renkoSize={renkoSize}
              pivots={pivotLines}
              onChart={onChart}
              onBars={onBars}
              onReset={onReset}
              onAuto={setScaleAuto}
              phone
              layer={
                <>
                  {toolsOpen && (
                    <div data-testid="tool-overlay" className="absolute inset-y-0 left-0 z-[45] flex shadow-[3px_0_10px_rgba(0,0,0,0.22)]">
                      <PhoneRail
                        api={api}
                        zoomOn={zoomActive}
                        onZoom={() => {
                          api.setTool("select");
                          setZoomOn((v) => !v);
                          update({ phoneTools: false });
                        }}
                        // a tool is chosen: the overlay gets out of the way so the chart can be drawn on
                        onPick={() => {
                          setZoomOn(false);
                          update({ phoneTools: false });
                        }}
                        favs={settings.favTools}
                        onToggleFav={(id) => update((prev) => ({ favTools: toggleFavourite(prev.favTools, id) }))}
                      />
                    </div>
                  )}
                  {(hasStudies || pivotState.kind === "ready" || pivotState.kind === "hidden") && (
                    <div className="pointer-events-none absolute left-1 top-1 z-20 flex max-w-[58%] flex-col items-start gap-1">
                      {hasStudies && <LegendCorner results={studyState.results} bars={bars} chart={ctx?.chart ?? null} type={chartProps.type} onOpen={() => setStudyRequest({ uid: studyState.results[0].instance.uid, n: (studyRequest?.n ?? 0) + 1 })} />}
                      <PivotChip api={studiesApi.pivots} onOpen={() => setStudyRequest({ uid: 0, n: (studyRequest?.n ?? 0) + 1 })} />
                    </div>
                  )}
                  {tradeLines}
                  {setPriceLayer}
                  {ctx ? <CrosshairReadout chart={ctx.chart} series={ctx.series} bars={bars} type={chartProps.type} intraday={chartProps.intraday} left="left-1" /> : null}
                  {drawable && ctx && api.loaded ? (
                    <DrawingLayer
                      ownsTouch
                      chart={ctx.chart}
                      series={ctx.series}
                      bars={bars}
                      drawings={api.drawings}
                      selectedId={api.selectedId}
                      tool={api.tool}
                      magnet={api.magnet}
                      hidden={api.hidden}
                      alerted={alerted}
                      lot={lot}
                      isIndex={chartProps.type === "index"}
                      assetType={chartProps.type}
                      onAdd={api.add}
                      onSelect={api.select}
                      onLive={api.setLive}
                      onCommitLive={api.commitLive}
                      onUpdate={api.update}
                    />
                  ) : null}
                  {zoomActive && <ZoomLayer chart={ctx?.chart ?? null} onDone={() => setZoomOn(false)} />}
                  {/* notes, the quick bar and the style bar of a selected drawing, stacked at the foot of the plot and clear of the price axis */}
                  <div className="pointer-events-none absolute bottom-2 left-1 right-[72px] z-30 flex flex-col items-center gap-1" data-testid="chart-notes">
                    {feed.status !== "idle" && feed.status !== "ready" && (
                      <div className="pointer-events-auto rounded-xl bg-surface/95 px-3 shadow ring-1 ring-slate-200">
                        <FeedStatus {...controls} />
                      </div>
                    )}
                    {fsNote && (
                      <p role="status" data-testid="landscape-note" className="pointer-events-auto rounded-xl bg-surface/95 px-3 py-2 text-[11.5px] text-slate-600 shadow ring-1 ring-slate-200">
                        {fsNote}
                      </p>
                    )}
                    {!drawable && (
                      <p data-testid="drawings-off-note" className="rounded-xl bg-surface/95 px-3 py-2 text-[11.5px] text-slate-500 shadow ring-1 ring-slate-200">
                        The drawing tools are off on {chartType === "renko" ? "Renko" : "Line Break"} charts: bricks are not drawn on a time axis. Switch to another chart type to draw.
                      </p>
                    )}
                    {chartType === "renko" && renkoSize === null && (
                      <p data-testid="renko-needs-size" className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 px-3 py-1 text-[11.5px] text-amber-800 shadow ring-1 ring-amber-200">
                        Renko needs a brick size for {chartProps.symbol}.
                        <button type="button" onClick={() => setSizingRequest((n) => n + 1)} className="min-h-[44px] rounded-lg border border-amber-300 bg-surface px-3 font-medium">
                          Set brick size
                        </button>
                      </p>
                    )}
                    {quickShown && <QuickBar api={api} flow minimal />}
                    {drawable && api.selected && (
                      <div className="pointer-events-auto max-h-[45vh] w-full overflow-y-auto rounded-xl bg-surface shadow-lg ring-1 ring-slate-200" data-testid="properties-overlay">
                        <ChartProperties api={api} cloneBy={cloneBy} levelAlert={api.selected?.kind === "hline" ? viewFor(api.selected) : undefined} />
                      </div>
                    )}
                  </div>
                </>
              }
            />
          </div>
        </div>
        <StatusBar feed={feed} settings={settings} update={update} reset={() => resetView.current?.()} auto={scaleAuto} />
        <PhoneAttribution right={phone.footer} />
      </div>
    );
  }

  return (
    <div
      ref={(el) => {
        root.current = el;
        stage.current = el;
      }}
      className={(full ? "fixed inset-0 z-[60] flex flex-col overflow-y-auto p-2 " + (settings.theme === "dark" ? "" : "zx-light bg-surface") : "flex flex-col") + (settings.theme === "dark" ? " zx-dark" + (full ? "" : " rounded-lg p-2") : appDark && !full ? " zx-light rounded-lg bg-surface p-2" : "")} data-testid="chart-with-tools"
      data-tool={api.tool}
      data-fullscreen={full ? "1" : "0"}
      data-landscape={landscape ? "1" : "0"}
      data-theme={settings.theme}
    >
      {onTrade && (
        <div className="mb-1.5 flex items-center justify-end gap-1.5" data-testid="chart-trade-buttons">
          <button type="button" data-testid="chart-buy" onClick={() => onTrade("buy")} className="min-h-[44px] rounded-md bg-up-500 px-4 text-[13px] font-semibold text-white">
            {PAPER_BUY}
          </button>
          <button type="button" data-testid="chart-sell" onClick={() => onTrade("sell")} className="min-h-[44px] rounded-md bg-down-500 px-4 text-[13px] font-semibold text-white">
            {PAPER_SELL}
          </button>
        </div>
      )}
      <ChartControls symbol={chartProps.symbol} fullscreen={fullscreen} settings={settings} update={update} feed={feed} bars={realBars} sizingRequest={sizingRequest} studies={studiesApi} prefs={prefs} studyRequest={studyRequest} onStudyMenuClosed={() => setStudyRequest(null)} />
      {(pivotState.kind === "ready" || pivotState.kind === "hidden") && (
        <div className="mb-1.5 flex">
          <PivotChip api={studiesApi.pivots} onOpen={() => setStudyRequest({ uid: 0, n: (studyRequest?.n ?? 0) + 1 })} />
        </div>
      )}
      <StudyLegend results={studyState.results} bars={bars} chart={ctx?.chart ?? null} type={chartProps.type} onEdit={(uid) => setStudyRequest({ uid, n: (studyRequest?.n ?? 0) + 1 })} onRemove={studiesApi.remove} />
      {drawable ? (
        <ChartToolbox api={api} />
      ) : (
        <p data-testid="drawings-off-note" className="mb-2 rounded-lg bg-slate-50 px-3 py-2 text-[11.5px] text-slate-500">
          The drawing tools are off on {chartType === "renko" ? "Renko" : "Line Break"} charts: bricks are not drawn on a time axis. Switch to another chart type to draw.
        </p>
      )}
      {chartType === "renko" && renkoSize === null && (
        <p data-testid="renko-needs-size" className="mb-2 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[11.5px] text-amber-800">
          Renko needs a brick size for {chartProps.symbol}.
          <button type="button" onClick={() => setSizingRequest((n) => n + 1)} className="min-h-[44px] rounded-lg border border-amber-300 bg-surface px-3 font-medium">
            Set brick size
          </button>
        </p>
      )}
      <div
        className={(full ? "min-h-[240px] flex-1" : "h-[var(--chart-h)] md:h-[var(--chart-h-wide)]") + (feed.status === "loading" ? " opacity-60" : "")}
        style={{ "--chart-h": `${BASE_PX.phone + paneCount * PANE_PX}px`, "--chart-h-wide": `${BASE_PX.wide + paneCount * PANE_PX}px` } as React.CSSProperties}
        aria-busy={feed.status === "loading"}
      >
        <TradeChart
          colourBlind={colourBlind}
          {...chartProps}
          studies={settings.studies}
          scale={settings.scale}
          grid={settings.grid}
          magnet={settings.magnet}
          invert={settings.invert}
          theme={settings.theme}
          onStudies={onStudies}
          chartType={chartType}
          renkoSize={renkoSize}
          pivots={pivotLines}
          onChart={onChart}
          onBars={onBars}
          layer={
            <>
              {drawable && <ToolRail api={api} open={railOpen} onToggle={() => setRailOpen((v) => !v)} favs={settings.favTools} onToggleFav={(id) => update((prev) => ({ favTools: toggleFavourite(prev.favTools, id) }))} />}
              {drawable && <QuickBar api={api} />}
              {tradeLines}
              {setPriceLayer}
              {full && setPriceButton && <div className="absolute right-20 top-1 z-30" data-testid="set-price-corner">{setPriceButton}</div>}
              {ctx ? <CrosshairReadout chart={ctx.chart} series={ctx.series} bars={bars} type={chartProps.type} intraday={chartProps.intraday} /> : null}
              {drawable && ctx && api.loaded ? (
              <DrawingLayer
                chart={ctx.chart}
                series={ctx.series}
                bars={bars}
                drawings={api.drawings}
                selectedId={api.selectedId}
                tool={api.tool}
                magnet={api.magnet}
                hidden={api.hidden}
                alerted={alerted}
                lot={lot}
                isIndex={chartProps.type === "index"}
                assetType={chartProps.type}
                onAdd={api.add}
                onSelect={api.select}
                onLive={api.setLive}
                onCommitLive={api.commitLive}
                onUpdate={api.update}
              />
              ) : null}
            </>
          }
        />
      </div>
      {setPriceRow}
      <ChartProperties api={api} cloneBy={cloneBy} levelAlert={api.selected?.kind === "hline" ? viewFor(api.selected) : undefined} />
    </div>
  );
}
