"use client";

import React, { useState } from "react";
import { BarChart3, CandlestickChart, ChevronDown, Crosshair, Grid3x3, LineChart, Maximize2, Minimize2, Minus, Mountain, RefreshCw, Settings, Smartphone, TrendingUp, Waves } from "lucide-react";
import { CHART_TYPES, MAX_BRICKS, chartTypeInfo, suggestBrickSize, toRenko, type ChartType } from "@/lib/chart/charttypes";
import { INTERVALS, RANGES, intervalInfo, pickInterval, pickRange, type IntervalId, type RangeId, type Selection } from "@/lib/chart/intervals";
import type { TimedCandle } from "@/lib/chart/series";
import type { ChartSettings, ScaleMode } from "@/lib/chart/settings";
import Sheet, { Badge, controlBtn, rowClass } from "./Sheet";
import StudiesMenu, { type StudiesApi } from "./StudiesMenu";
import type { PrefsApi } from "./useChartPrefs";
import type { SettingsUpdate } from "./useChartSettings";
import { useTheme } from "@/lib/theme/store";

const TYPE_ICON: Record<ChartType, React.ComponentType<{ size?: number; "aria-hidden"?: boolean }>> = {
  candle: CandlestickChart,
  hollow: CandlestickChart,
  bar: BarChart3,
  line: LineChart,
  area: Mountain,
  baseline: Waves,
  ha: CandlestickChart,
  renko: BarChart3,
  linebreak: TrendingUp,
};

/** What the interval and range controls need to know about the data. */
export interface FeedInfo {
  selection: Selection;
  /** an interval or range was chosen (until then the chart shows the app's usual daily view) */
  explicit: boolean;
  /** each interval, and why it cannot be chosen now (null: it can) */
  intervals: { id: IntervalId; reason: string | null }[];
  /** the range buttons are for live Indian data only */
  showRanges: boolean;
  /** the ranges offered, when not all of them (a contract's candles start the day it was listed) */
  ranges?: RangeId[];
  /** what the interval list says about how far back the candles go, in place of the usual line (a contract's start the day it was listed) */
  intervalNote?: string;
  /** times are on the Indian clock */
  indian: boolean;
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  reload: () => void;
}

/** The chart's fullscreen and landscape state, owned by the chart wrapper. */
export interface FullscreenApi {
  on: boolean;
  toggle: () => void;
  /** phones: fullscreen and ask for landscape */
  landscape: boolean;
  toggleLandscape: () => void;
  /** a message when the screen could not be turned (this browser cannot lock rotation) */
  note: string | null;
}

export interface ChartControlsProps {
  symbol: string;
  fullscreen: FullscreenApi;
  feed: FeedInfo;
  settings: ChartSettings;
  update: SettingsUpdate;
  /** the real bars, for a brick size to be suggested and checked against */
  bars: TimedCandle[];
  /** open the type menu straight on the brick size (set from outside when Renko has no size yet) */
  sizingRequest: number;
  studies: StudiesApi;
  prefs: PrefsApi;
  /** open the Studies menu on this study's parameters (asked for by the legend) */
  studyRequest: { uid: number; n: number } | null;
  onStudyMenuClosed: () => void;
  /** no words beside the icons (the phone's single landscape row) */
  compact?: boolean;
}

/** The row of chart controls above the chart. */
export default function ChartControls(p: ChartControlsProps) {
  return (
    <div className="mb-2 space-y-1.5" data-testid="chart-controls">
      <div role="toolbar" aria-label="Chart controls" className="flex flex-wrap items-center gap-1.5">
        <TypeMenu {...p} />
        <IntervalMenu {...p} />
        <StudiesMenu api={p.studies} openFor={p.studyRequest} onClosed={p.onStudyMenuClosed} />
        <ViewControls {...p} />
        <SettingsMenu {...p} />
        {p.feed.indian && (
          <span data-testid="tz-note" className="text-[10.5px] text-slate-400">
            Times in IST
          </span>
        )}
      </div>
      {p.feed.showRanges && <RangeRow {...p} />}
      <FeedStatus {...p} />
      {p.fullscreen.note && (
        <p role="status" data-testid="landscape-note" className="text-[11.5px] text-slate-500">
          {p.fullscreen.note}
        </p>
      )}
    </div>
  );
}

const SCALE_LABEL: Record<ScaleMode, string> = { normal: "Linear", log: "Log", percent: "%" };

/** The price scale (linear, log, per cent), the grid, the magnet crosshair, fullscreen, and landscape on a phone. */
export function ViewControls({ settings, update, fullscreen }: ChartControlsProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={`Price scale: ${SCALE_LABEL[settings.scale]}`} data-testid="scale-button" className={controlBtn(settings.scale !== "normal")}>
        <span className="font-mono">{SCALE_LABEL[settings.scale]}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      <button type="button" aria-pressed={settings.grid} aria-label="Grid" title="Grid lines" onClick={() => update({ grid: !settings.grid })} data-testid="grid-button" className={controlBtn(settings.grid)}>
        <Grid3x3 size={18} aria-hidden />
      </button>
      <button type="button" aria-pressed={settings.magnet} aria-label="Magnet crosshair" title="Magnet crosshair: sticks to the open, high, low or close of the candle" onClick={() => update({ magnet: !settings.magnet })} data-testid="crosshair-magnet-button" className={controlBtn(settings.magnet)}>
        <Crosshair size={18} aria-hidden />
      </button>
      <button type="button" aria-pressed={settings.tradeLines} aria-label="Trade lines" title="Trade lines: your average price, open orders, stop-loss, target and GTT for this chart" onClick={() => update({ tradeLines: !settings.tradeLines })} data-testid="lines-button" className={controlBtn(settings.tradeLines)}>
        <Minus size={18} aria-hidden className="[stroke-dasharray:3_2]" /> Lines
      </button>
      <button type="button" aria-pressed={fullscreen.on} aria-label={fullscreen.on ? "Exit fullscreen" : "Fullscreen"} onClick={fullscreen.toggle} data-testid="fullscreen-button" className={controlBtn(fullscreen.on)}>
        {fullscreen.on ? <Minimize2 size={18} aria-hidden /> : <Maximize2 size={18} aria-hidden />}
      </button>
      <button type="button" aria-pressed={fullscreen.landscape} aria-label="Landscape" title="Landscape: fullscreen, turned sideways" onClick={fullscreen.toggleLandscape} data-testid="landscape-button" className={controlBtn(fullscreen.landscape) + " md:hidden"}>
        <Smartphone size={18} aria-hidden className="-rotate-90" />
      </button>
      {open && (
        <Sheet title="Price scale" onClose={() => setOpen(false)} testId="scale-sheet">
          <div role="radiogroup" aria-label="Price scale">
            {(
              [
                ["normal", "Linear", "Equal price steps"],
                ["log", "Logarithmic", "Equal per cent steps: better across big moves"],
                ["percent", "Per cent", "Moves as a per cent of the first bar in view"],
              ] as const
            ).map(([id, label, hint]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={settings.scale === id}
                data-testid={`scale-${id}`}
                onClick={() => {
                  update({ scale: id });
                  setOpen(false);
                }}
                className={rowClass(settings.scale === id)}
              >
                <span className="w-28 font-medium">{label}</span>
                <span className="flex-1 text-[11.5px] text-slate-400">{hint}</span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}

/** The chart settings: the theme, the inverted price scale, and saving or resetting preferences (all kept in this browser only). */
export function SettingsMenu({ settings, update, prefs }: ChartControlsProps) {
  const [open, setOpen] = useState(false);
  // which reset is waiting for a second tap to confirm it
  const [confirming, setConfirming] = useState<"saved" | "defaults" | null>(null);
  // when Account → Appearance → Chart has chosen (match the app, always dark or always light), that choice rules and this switch waits
  const accountDecides = useTheme().prefs.chart !== null;
  const when = prefs.savedAt ? new Date(prefs.savedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : null;
  const close = () => {
    setOpen(false);
    setConfirming(null);
  };
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label="Chart settings" title="Chart settings" data-testid="settings-button" className={controlBtn()}>
        <Settings size={18} aria-hidden />
      </button>
      {open && (
        <Sheet title="Chart settings" onClose={close} testId="settings-sheet">
          <section aria-label="Appearance">
            <h3 className="px-3 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-slate-400">Theme</h3>
            <div role="radiogroup" aria-label="Theme">
              {(["light", "dark"] as const).map((id) => (
                <button key={id} type="button" role="radio" aria-checked={settings.theme === id} disabled={accountDecides} data-testid={`theme-${id}`} onClick={() => update({ theme: id })} className={rowClass(settings.theme === id) + (accountDecides ? " opacity-60" : "")}>
                  <span className="flex-1 capitalize">{id}</span>
                </button>
              ))}
            </div>
            {accountDecides && <p data-testid="theme-account-note" className="px-3 pb-2 text-[11px] leading-snug text-slate-500">Set in Account → Appearance → Chart.</p>}
          </section>
          <section aria-label="Price scale" className="mt-1 border-t border-slate-100 pt-1">
            <h3 className="px-3 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-slate-400">Price scale</h3>
            <button type="button" role="switch" aria-checked={settings.invert} data-testid="invert-switch" onClick={() => update({ invert: !settings.invert })} className={rowClass(settings.invert)}>
              <span className="flex-1">
                Invert price scale
                <span className="block text-[11px] text-slate-400">Higher prices lower on the screen</span>
              </span>
              <span className="text-[12px] font-semibold">{settings.invert ? "On" : "Off"}</span>
            </button>
          </section>
          <section aria-label="Preferences" className="mt-1 border-t border-slate-100 pt-1">
            <h3 className="px-3 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-slate-400">Preferences</h3>
            <p data-testid="prefs-status" className="px-3 pb-1 text-[12px] text-slate-500">
              {when ? `Saved ${when}.` : "Nothing saved yet."}
            </p>
            <p className="px-3 pb-2 text-[11px] leading-relaxed text-slate-400">Chart type, interval and range, studies and their settings, price scale, grid, crosshair, theme and starred items. Kept in this browser only.</p>
            <div className="flex flex-wrap gap-2 px-3 pb-2">
              <button type="button" onClick={prefs.save} data-testid="prefs-save" className="min-h-[44px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-on-primary">
                Save preferences
              </button>
              {!confirming ? (
                <>
                  {when && (
                    <button type="button" onClick={() => setConfirming("saved")} data-testid="prefs-reset-saved" className="min-h-[44px] rounded-lg border border-slate-200 px-4 text-[13px] font-medium text-slate-700">
                      Reset to saved
                    </button>
                  )}
                  <button type="button" onClick={() => setConfirming("defaults")} data-testid="prefs-reset-defaults" className="min-h-[44px] rounded-lg border border-slate-200 px-4 text-[13px] font-medium text-slate-700">
                    Reset to defaults
                  </button>
                </>
              ) : (
                <span className="flex flex-wrap items-center gap-2" role="group" aria-label="Confirm reset">
                  <span className="text-[12px] text-slate-500" data-testid="prefs-reset-question">
                    {confirming === "saved" ? "Go back to the saved preferences?" : "Go back to the app's defaults?"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirming === "saved") prefs.resetToSaved();
                      else prefs.resetToDefaults();
                      setConfirming(null);
                    }}
                    data-testid="prefs-reset-confirm"
                    className="min-h-[44px] rounded-lg bg-down-600 px-4 text-[13px] font-semibold text-white"
                  >
                    {confirming === "saved" ? "Reset to saved" : "Reset to defaults"}
                  </button>
                  <button type="button" onClick={() => setConfirming(null)} data-testid="prefs-reset-cancel" className="min-h-[44px] rounded-lg border border-slate-200 px-4 text-[13px] text-slate-600">
                    Cancel
                  </button>
                </span>
              )}
              {when && (
                <button type="button" onClick={prefs.forget} data-testid="prefs-forget" className="min-h-[44px] rounded-lg px-3 text-[12.5px] text-slate-500 underline-offset-2 hover:underline">
                  Delete saved preferences
                </button>
              )}
            </div>
            {prefs.message && (
              <p role="status" data-testid="prefs-message" className="px-3 pb-2 text-[12px] text-emerald-600">
                {prefs.message}
              </p>
            )}
          </section>
        </Sheet>
      )}
    </>
  );
}

const pickIn = (feed: FeedInfo, interval: IntervalId): Selection => pickInterval(feed.selection, interval);

function IntervalMenu({ update, feed }: ChartControlsProps) {
  const [open, setOpen] = useState(false);
  const cur = feed.selection.interval;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={`Interval: ${intervalInfo(cur).label}`} data-testid="interval-button" className={controlBtn()}>
        <span className="font-mono">{cur}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      {open && <IntervalSheet update={update} feed={feed} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The list of every interval, in a sheet (the phone's interval bar opens it for the ones that have no button of their own). */
export function IntervalSheet({ update, feed, onClose }: { update: SettingsUpdate; feed: FeedInfo; onClose: () => void }) {
  const cur = feed.selection.interval;
  const setOpen = (v: boolean) => {
    if (!v) onClose();
  };
  return (
    <>
      {(
        <Sheet title="Interval" onClose={() => setOpen(false)} testId="interval-sheet">
          <div role="radiogroup" aria-label="Interval">
            {INTERVALS.map((i) => {
              const a = feed.intervals.find((x) => x.id === i.id);
              const off = !!a?.reason;
              return (
                <button
                  key={i.id}
                  type="button"
                  role="radio"
                  aria-checked={cur === i.id}
                  aria-disabled={off}
                  disabled={off}
                  data-testid={`interval-${i.id}`}
                  onClick={() => {
                    const next = pickIn(feed, i.id);
                    update({ interval: next.interval, range: next.range });
                    setOpen(false);
                  }}
                  className={rowClass(cur === i.id) + (off ? " opacity-50" : "")}
                >
                  <span className="w-10 font-mono">{i.id}</span>
                  <span className="flex-1">{i.label}</span>
                  {a?.reason && <span className="text-[11px] text-slate-400">{a.reason}</span>}
                </button>
              );
            })}
          </div>
          <p className="px-3 pb-2 pt-1 text-[11px] leading-relaxed text-slate-400">{feed.intervalNote ?? "Minute and hourly candles go back to January 2022; daily, weekly and monthly back to January 2000."} Times are Indian Standard Time.</p>
        </Sheet>
      )}
    </>
  );
}

export function RangeRow({ update, feed }: ChartControlsProps) {
  return (
    <div role="group" aria-label="Range" className="flex flex-wrap gap-1" data-testid="range-row">
      {RANGES.filter((r) => !feed.ranges || feed.ranges.includes(r.id)).map((r) => {
        const on = feed.explicit && feed.selection.range === r.id;
        return (
          <button
            key={r.id}
            type="button"
            aria-pressed={on}
            data-testid={`range-${r.id}`}
            onClick={() => {
              const next = pickRange(feed.selection, r.id as RangeId);
              update({ interval: next.interval, range: next.range });
            }}
            className={controlBtn(on) + " px-3"}
          >
            {r.label}
          </button>
        );
      })}
    </div>
  );
}

export function FeedStatus({ feed }: ChartControlsProps) {
  if (feed.status === "loading")
    return (
      <p role="status" data-testid="chart-loading" className="flex min-h-[28px] items-center gap-2 text-[12px] text-slate-500">
        <RefreshCw size={14} className="animate-spin" aria-hidden /> Loading {intervalInfo(feed.selection.interval).label} candles…
      </p>
    );
  if (feed.status === "error")
    return (
      <p role="alert" data-testid="chart-error" className="flex flex-wrap items-center gap-2 text-[12px] text-rose-600">
        {feed.error}
        <button type="button" onClick={feed.reload} data-testid="chart-retry" className="min-h-[44px] rounded-lg border border-slate-200 bg-surface px-3 font-medium text-slate-700">
          Try again
        </button>
      </p>
    );
  return null;
}

export function TypeMenu({ symbol, settings, update, bars, sizingRequest, compact }: ChartControlsProps) {
  const [open, setOpen] = useState(false);
  const [lastRequest, setLastRequest] = useState(sizingRequest);
  const [sizing, setSizing] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const current = chartTypeInfo(settings.type);
  const Icon = TYPE_ICON[settings.type];
  const stored = settings.renko[symbol];

  // asked from outside (Renko is on but this symbol has no brick size yet): open straight on the brick size
  if (sizingRequest !== lastRequest) {
    setLastRequest(sizingRequest);
    openSizing();
  }

  function openSizing() {
    const suggestion = stored ?? suggestBrickSize(bars);
    setText(suggestion ? String(suggestion) : "");
    setError(null);
    setSizing(true);
    setOpen(true);
  }
  const close = () => {
    setOpen(false);
    setSizing(false);
  };
  const choose = (id: ChartType) => {
    if (id === "renko") {
      if (stored) {
        update({ type: "renko" });
        close();
      } else openSizing();
      return;
    }
    update({ type: id });
    close();
  };
  const confirmSize = () => {
    const v = Number(text);
    if (!text.trim() || !Number.isFinite(v) || v <= 0) {
      setError("Brick size must be a number above 0.");
      return;
    }
    if (toRenko(bars, v).length >= MAX_BRICKS) {
      setError(`That size would make more than ${MAX_BRICKS} bricks for this data. Use a larger one.`);
      return;
    }
    update((prev) => ({ type: "renko", renko: { ...prev.renko, [symbol]: v } }));
    close();
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={`Chart type: ${current.label}`} data-testid="chart-type-button" className={controlBtn()}>
        <Icon size={18} aria-hidden />
        <span className={compact ? "hidden" : "hidden sm:inline"}>{current.label}</span>
        {!compact && <ChevronDown size={14} aria-hidden />}
      </button>
      {open && (
        <Sheet title={sizing ? "Renko brick size" : "Chart type"} onClose={close} testId="chart-type-sheet">
          {sizing ? (
            <div className="space-y-3 p-2" data-testid="renko-size-form">
              <p className="text-[12px] leading-relaxed text-slate-500">
                Each brick covers this much price. It is set once, here, and stays as you set it when new data comes in. A first value is suggested from the average true range of the bars on the chart now.
              </p>
              <label className="flex items-center gap-2 text-[12px] text-slate-600">
                Brick size for {symbol}
                <input
                  data-testid="renko-size"
                  inputMode="decimal"
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                    setError(null);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && confirmSize()}
                  className="min-h-[44px] w-32 rounded-md border border-slate-200 bg-surface px-2 font-mono text-[13px] outline-none focus:border-primary-400"
                />
              </label>
              {error && (
                <p role="alert" data-testid="renko-size-error" className="text-[12px] text-rose-500">
                  {error}
                </p>
              )}
              <div className="flex gap-2">
                <button type="button" onClick={confirmSize} data-testid="renko-size-save" className="min-h-[44px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-on-primary">
                  Use this size
                </button>
                <button type="button" onClick={() => setSizing(false)} className="min-h-[44px] rounded-lg border border-slate-200 px-4 text-[13px] text-slate-600">
                  Back
                </button>
              </div>
            </div>
          ) : (
            <div role="radiogroup" aria-label="Chart type">
              {(["standard", "aggregated"] as const).map((group) => (
                <div key={group}>
                  <div className="px-3 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-slate-400">{group === "standard" ? "Chart types" : "Aggregated types"}</div>
                  {CHART_TYPES.filter((t) => t.group === group).map((t) => {
                    const I = TYPE_ICON[t.id];
                    return (
                      <button key={t.id} type="button" role="radio" aria-checked={settings.type === t.id} data-testid={`type-${t.id}`} onClick={() => choose(t.id)} className={rowClass(settings.type === t.id)}>
                        <I size={20} aria-hidden />
                        <span className="flex-1">{t.label}</span>
                        {t.experimental && <Badge>Experimental</Badge>}
                      </button>
                    );
                  })}
                </div>
              ))}
              {settings.type === "renko" && (
                <button type="button" onClick={openSizing} data-testid="renko-change-size" className={rowClass()}>
                  <span className="flex-1">Brick size: {stored ?? "not set"}</span>
                  <span className="text-[12px] text-primary-600">Change</span>
                </button>
              )}
              <p className="px-3 pb-2 pt-1 text-[11px] leading-relaxed text-slate-400">Renko and Line Break are experimental: their rules are the usual ones but there is no published example to check them against. The drawing tools are off on them.</p>
            </div>
          )}
        </Sheet>
      )}
    </>
  );
}
