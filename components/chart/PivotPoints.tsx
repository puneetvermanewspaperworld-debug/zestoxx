"use client";

import React from "react";
import { Check } from "lucide-react";
import LearnMore from "@/components/LearnMore";
import { PIVOT_DISCLAIMER, PIVOT_PERIODS, PIVOT_TYPES, pivotPeriodLabel, pivotTypeLabel, type PivotSetting, type PivotState } from "@/lib/chart/pivot-points";

/** What the Studies sheet needs for the pivot points: the saved choice, what the chart is doing with it, and a way to change the choice. */
export interface PivotApi {
  setting: PivotSetting;
  state: PivotState;
  set: (patch: Partial<PivotSetting>) => void;
}

/** The words of a chip on the chart: what is drawn, or that it is hidden here. */
export function chipText(state: PivotState, setting: PivotSetting): string | null {
  if (state.kind === "ready") return `Pivots · ${pivotTypeLabel(setting.type)} · ${pivotPeriodLabel(setting.period)}`;
  if (state.kind === "hidden") return "Pivots hidden here";
  return null;
}

/** What a screen reader hears for the chip: the whole summary of the levels, or why they are hidden. */
export const chipLabel = (state: PivotState): string => (state.kind === "ready" ? state.summary : state.kind === "hidden" ? state.note : "Pivot points");

/** A small chip on the chart that says pivot points are on (and which), or hidden on this chart; a tap opens the Studies sheet where they are set. */
export function PivotChip({ api, onOpen }: { api: PivotApi; onOpen: () => void }) {
  const text = chipText(api.state, api.setting);
  if (!text) return null;
  const hidden = api.state.kind === "hidden";
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="pivot-chip"
      data-state={api.state.kind}
      aria-label={`${text}. ${chipLabel(api.state)}. Change in Studies.`}
      className={"pointer-events-auto flex min-h-[44px] max-w-full items-center rounded-lg border bg-surface/95 px-2.5 text-left text-[12px] font-medium " + (hidden ? "border-amber-200 text-amber-700" : "border-slate-200 text-slate-700")}
    >
      <span className="truncate">{text}</span>
    </button>
  );
}

const segment = (on: boolean) =>
  "flex min-h-[44px] flex-1 items-center justify-center gap-1 rounded-lg border px-2 text-[13px] " + (on ? "border-primary-300 bg-primary-50 font-semibold text-primary-700" : "border-slate-200 bg-surface text-slate-600 hover:text-slate-900");

/**
 * The "Pivot points" section at the top of the Studies sheet: on or off, how the levels are worked out (Classic, Fibonacci, Camarilla) and from which period (Daily, Weekly,
 * Monthly), the formula in words, what the levels on the chart come from, and why they are hidden when they are. Saved on this device with the chart's settings.
 */
export default function PivotSection({ api }: { api: PivotApi }) {
  const { setting, state } = api;
  return (
    <section aria-label="Pivot points" data-testid="pivot-section" className="mb-1 border-b border-slate-100 pb-2">
      <h3 className="px-3 pb-1 pt-2 text-[12px] font-semibold uppercase tracking-[0.1em] text-slate-400">Pivot points</h3>
      <button
        type="button"
        role="switch"
        aria-checked={setting.on}
        onClick={() => api.set({ on: !setting.on })}
        data-testid="pivot-toggle"
        className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-lg px-3 text-left text-[13px] text-slate-700 hover:bg-slate-50"
      >
        <span>Show pivot points on the chart</span>
        <span data-testid="pivot-toggle-state" className={"flex min-w-[3.25rem] items-center justify-center gap-1 rounded-full border px-2 py-1 text-[12px] font-semibold " + (setting.on ? "border-primary-300 bg-primary-50 text-primary-700" : "border-slate-200 text-slate-500")}>
          {setting.on && <Check size={13} aria-hidden />}
          {setting.on ? "On" : "Off"}
        </span>
      </button>
      <div role="radiogroup" aria-label="How the levels are worked out" data-testid="pivot-type" className="flex gap-1.5 px-3 pt-1">
        {PIVOT_TYPES.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={setting.type === t.id} onClick={() => api.set({ type: t.id })} data-testid={`pivot-type-${t.id}`} className={segment(setting.type === t.id)}>
            {setting.type === t.id && <Check size={13} aria-hidden />}
            {t.label}
          </button>
        ))}
      </div>
      <div role="radiogroup" aria-label="The period the levels are worked from" data-testid="pivot-period" className="flex gap-1.5 px-3 pt-1.5">
        {PIVOT_PERIODS.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={setting.period === p.id} onClick={() => api.set({ period: p.id })} data-testid={`pivot-period-${p.id}`} className={segment(setting.period === p.id)}>
            {setting.period === p.id && <Check size={13} aria-hidden />}
            {p.label}
          </button>
        ))}
      </div>
      {setting.on && state.kind === "ready" && (
        <p data-testid="pivot-basis" className="px-3 pt-2 text-[12px] leading-relaxed text-slate-600">
          {state.basis}.
        </p>
      )}
      {setting.on && state.kind === "loading" && (
        <p data-testid="pivot-loading" role="status" className="px-3 pt-2 text-[12px] text-slate-500">
          Reading the daily candles…
        </p>
      )}
      {setting.on && state.kind === "hidden" && (
        <p data-testid="pivot-note" role="status" className="px-3 pt-2 text-[12px] leading-relaxed text-amber-700">
          {state.note}
        </p>
      )}
      <p data-testid="pivot-formula" className="px-3 pt-2 text-[12px] leading-relaxed text-slate-500">
        {pivotTypeLabel(setting.type)} pivots are worked out from one session&apos;s high, low and close. <LearnMore id="pivots" />
      </p>
      <p data-testid="pivot-disclaimer" className="px-3 pt-1 text-[12px] font-medium text-slate-600">
        {PIVOT_DISCLAIMER}.
      </p>
    </section>
  );
}
