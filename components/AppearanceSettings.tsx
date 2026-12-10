"use client";

import React, { useState } from "react";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import { DEFAULT_ACCENT_HEX } from "@/lib/theme/tokens";
import { readableOn } from "@/lib/theme/color";
import { MIN_TEXT_CONTRAST, SWATCHES, type AccentCheck } from "@/lib/theme/accent";
import { accentHex, type ChartPref, type ModePref } from "@/lib/theme/prefs";
import { useTheme } from "@/lib/theme/store";

/**
 * Account → Appearance: light, dark or the device's setting; an accent colour (eight swatches, or one of your own, checked so text on it stays
 * readable); the colour-blind look for up and down; and what the chart does. Everything is remembered on this device and applied at once.
 * The accent changes buttons, links, the active tab and highlights, and nothing else: the up and down colours never take it.
 */

const MODES: { id: ModePref; label: string; Icon: typeof Sun }[] = [
  { id: "light", label: "Light", Icon: Sun },
  { id: "dark", label: "Dark", Icon: Moon },
  { id: "device", label: "Device", Icon: Monitor },
];

const CHART_CHOICES: { id: Exclude<ChartPref, null>; label: string }[] = [
  { id: "match", label: "Match app" },
  { id: "dark", label: "Always dark" },
  { id: "light", label: "Always light" },
];

const radio = (on: boolean) =>
  "flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border px-2 text-[13px] font-medium " +
  (on ? "border-primary-600 bg-primary-50 text-primary-700" : "border-slate-200 bg-surface text-slate-700 hover:border-primary-300");

export default function AppearanceSettings() {
  const { prefs, setMode, setAccentId, setAccentHex, setColourBlind, setChart, reset } = useTheme();
  const current = accentHex(prefs);
  const [draft, setDraft] = useState<string>(DEFAULT_ACCENT_HEX);
  const [result, setResult] = useState<AccentCheck | null>(null);
  const isCustom = "hex" in prefs.accent;

  const useDraft = () => setResult(setAccentHex(draft.trim().startsWith("#") ? draft.trim() : `#${draft.trim()}`));

  return (
    <section className="rounded-xl border border-slate-200 bg-surface p-4" aria-label="Appearance" data-testid="appearance">
      <h2 className="mb-1 font-display text-[13px] font-semibold text-slate-900">Appearance</h2>
      <p className="text-[12px] leading-relaxed text-slate-500">Remembered on this device. Changes apply at once.</p>

      <h3 className="mt-3 text-[12px] font-semibold text-slate-900" id="appearance-mode">Mode</h3>
      <div role="radiogroup" aria-labelledby="appearance-mode" className="mt-1.5 flex gap-2">
        {MODES.map(({ id, label, Icon }) => (
          <button key={id} type="button" role="radio" aria-checked={prefs.mode === id} data-testid={`mode-${id}`} onClick={() => setMode(id)} className={radio(prefs.mode === id)}>
            <Icon size={15} aria-hidden />
            {label}
          </button>
        ))}
      </div>

      <h3 className="mt-4 text-[12px] font-semibold text-slate-900" id="appearance-accent">Accent colour</h3>
      <p className="text-[12px] leading-relaxed text-slate-500">Buttons, links, the active tab and highlights. Not the up and down colours.</p>
      <div role="radiogroup" aria-labelledby="appearance-accent" className="mt-1.5 flex flex-wrap gap-2">
        {SWATCHES.map((s) => {
          const on = !isCustom && "id" in prefs.accent && prefs.accent.id === s.id;
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={s.name}
              title={s.name}
              data-testid={`accent-${s.id}`}
              onClick={() => (setResult(null), setAccentId(s.id))}
              className={"flex h-11 w-11 items-center justify-center rounded-full border-2 " + (on ? "border-slate-900" : "border-transparent")}
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-full" style={{ background: s.hex, color: readableOn(s.hex) }}>
                {on && <Check size={15} aria-hidden />}
              </span>
            </button>
          );
        })}
        <span className="flex h-11 items-center gap-2 pl-1">
          <input
            type="color"
            aria-label="Pick a colour of your own"
            data-testid="accent-picker"
            value={/^#[0-9a-fA-F]{6}$/.test(draft) ? draft : DEFAULT_ACCENT_HEX}
            onChange={(e) => setDraft(e.target.value)}
            className="h-11 w-11 cursor-pointer rounded border border-slate-200 bg-transparent p-0"
          />
        </span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <input
          type="text"
          inputMode="text"
          autoCapitalize="off"
          spellCheck={false}
          aria-label="Custom accent colour, as #rrggbb"
          data-testid="accent-hex"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="min-h-[44px] w-28 rounded-lg border border-slate-200 bg-surface px-3 font-mono text-[16px] text-slate-900 focus:border-primary-400 focus:outline-none"
        />
        <button type="button" onClick={useDraft} data-testid="accent-use" className="min-h-[44px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-on-primary hover:bg-primary-hover">
          Use this colour
        </button>
      </div>
      <p data-testid="accent-note" role="status" className="mt-1.5 min-h-[18px] text-[12px] leading-snug text-slate-600">
        {result === null
          ? isCustom
            ? `Your colour ${current} is in use. Text on it reaches ${MIN_TEXT_CONTRAST}:1.`
            : "Text on every accent reaches 4.5:1."
          : result.ok
            ? result.adjusted
              ? `${result.asked} was too light for white text, so it is now ${result.hex}.`
              : `Using ${result.hex}.`
            : result.reason}
      </p>

      <button type="button" role="switch" aria-checked={prefs.colourBlind} onClick={() => setColourBlind(!prefs.colourBlind)} data-testid="cb-switch" className="mt-3 flex min-h-[44px] w-full items-center justify-between rounded-lg border border-slate-200 px-3 text-left text-[14px] font-medium text-slate-800">
        <span>
          Colour-blind friendly
          <span className="block text-[12px] font-normal leading-snug text-slate-500">Up is blue and down is wine, everywhere, including the option chain and the chart.</span>
        </span>
        <span className={"ml-3 shrink-0 rounded-full px-2.5 py-0.5 text-[12px] font-semibold " + (prefs.colourBlind ? "bg-primary text-on-primary" : "bg-slate-100 text-slate-600")}>{prefs.colourBlind ? "On" : "Off"}</span>
      </button>

      <h3 className="mt-4 text-[12px] font-semibold text-slate-900" id="appearance-chart">Chart</h3>
      <div role="radiogroup" aria-labelledby="appearance-chart" className="mt-1.5 flex gap-2">
        {CHART_CHOICES.map(({ id, label }) => (
          <button key={id} type="button" role="radio" aria-checked={prefs.chart === id} data-testid={`chart-pref-${id}`} onClick={() => setChart(id)} className={radio(prefs.chart === id)}>
            {label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-[12px] leading-snug text-slate-500" data-testid="chart-pref-note">
        {prefs.chart === null ? "Not chosen yet: the chart opens dark on a phone and light on a computer, and has its own switch in its settings." : "Set here, so the chart's own theme switch is off."}
      </p>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <span className="flex items-center gap-3 text-[13px]" aria-label="Preview" data-testid="appearance-preview">
          <span className="font-mono font-semibold text-emerald-600">▲ +1.2%</span>
          <span className="font-mono font-semibold text-rose-600">▼ −0.8%</span>
          <span className="font-medium text-primary-600">Link</span>
        </span>
        <button type="button" onClick={() => (setResult(null), reset())} data-testid="appearance-reset" className="min-h-[44px] rounded-lg border border-slate-200 px-3 text-[13px] font-medium text-slate-700">
          Reset appearance
        </button>
      </div>
    </section>
  );
}
