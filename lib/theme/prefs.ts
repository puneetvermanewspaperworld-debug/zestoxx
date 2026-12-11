import { checkAccent, swatchById, DEFAULT_ACCENT_ID, SWATCHES } from "./accent";
import { STEPS, isHex } from "./color";
import type { Mode } from "./tokens";

/**
 * What a person chose, how it is stored on the device, and what it turns into on the page. Pure (no DOM): the browser side is store.ts, and
 * the few lines that run before the first paint are PRE_PAINT_SCRIPT below, which reads what `serialize` wrote.
 */

export type ModePref = "light" | "dark" | "device";
/**
 * The chart's setting: follow the app, or always dark / always light. null is only what an older saved record can hold ("not chosen": the chart
 * did what it always did, its own switch); a device with nothing saved gets "match".
 */
export type ChartPref = "match" | "dark" | "light" | null;

export interface ThemePrefs {
  mode: ModePref;
  /** a swatch's id, or a custom colour (stored as the colour the accent actually is, after the readability check) */
  accent: { id: string } | { hex: string };
  /** "Colour-blind friendly": up is blue and down is orange, everywhere */
  colourBlind: boolean;
  chart: ChartPref;
}

export const THEME_KEY = "zestoxx:theme:v1";
/**
 * What a device with nothing saved gets: light, the default blue, normal up and down colours, and the chart following the app. A device that already
 * saved its appearance keeps every part of it, the mode and the chart setting included (parsePrefs only fills what is missing or invalid).
 */
export const DEFAULT_PREFS: ThemePrefs = { mode: "light", accent: { id: DEFAULT_ACCENT_ID }, colourBlind: false, chart: "match" };

const isModePref = (v: unknown): v is ModePref => v === "light" || v === "dark" || v === "device";

/** Whatever was stored, made safe: anything that is not valid falls back to the default for that part. */
export function parsePrefs(raw: unknown): ThemePrefs {
  let o: Record<string, unknown> | null = null;
  if (typeof raw === "string") {
    try {
      const j: unknown = JSON.parse(raw);
      if (j && typeof j === "object") o = j as Record<string, unknown>;
    } catch {
      /* not JSON: the default */
    }
  } else if (raw && typeof raw === "object") o = raw as Record<string, unknown>;
  if (!o) return { ...DEFAULT_PREFS };
  const out: ThemePrefs = { ...DEFAULT_PREFS };
  if (isModePref(o.mode)) out.mode = o.mode;
  const a = o.accent as { id?: unknown; hex?: unknown } | undefined;
  if (a && typeof a === "object") {
    if (swatchById(a.id)) out.accent = { id: a.id as string };
    else if (isHex(a.hex) && checkAccent(a.hex).ok) out.accent = { hex: a.hex.toLowerCase() };
  }
  if (o.colourBlind === true) out.colourBlind = true;
  if (o.chart === "match" || o.chart === "dark" || o.chart === "light") out.chart = o.chart;
  else if (o.chart === null) out.chart = null; // saved before the chart setting had a default: "not chosen" stays what it was for that device
  return out;
}

export const samePrefs = (a: ThemePrefs, b: ThemePrefs): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The accent as a colour (the swatch's, or the custom one). */
export const accentHex = (p: ThemePrefs): string => ("id" in p.accent ? swatchById(p.accent.id)?.hex ?? SWATCHES[0].hex : p.accent.hex);
export const isDefaultAccent = (p: ThemePrefs): boolean => "id" in p.accent && p.accent.id === DEFAULT_ACCENT_ID;

/** The custom properties an accent sets on the page (none for the default Zest orange, which is what the style sheet already has). */
export function accentVars(p: ThemePrefs): Record<string, string> {
  if (isDefaultAccent(p)) return {};
  const c = checkAccent(accentHex(p));
  if (!c.ok) return {};
  const out: Record<string, string> = { "--accent-solid": c.tokens.solid, "--accent-solid-hover": c.tokens.solidHover, "--accent-on": c.tokens.on };
  for (const s of STEPS) {
    out[`--accent-l-${s}`] = c.tokens.light[s];
    out[`--accent-d-${s}`] = c.tokens.dark[s];
  }
  return out;
}

export function resolveMode(pref: ModePref, systemDark: boolean): Mode {
  return pref === "device" ? (systemDark ? "dark" : "light") : pref;
}

/** The chart's theme: its own setting while nothing was chosen here, the app's mode for "match", or the one chosen. */
export function chartTheme(pref: ChartPref, resolved: Mode, own: Mode): Mode {
  return pref === null ? own : pref === "match" ? resolved : pref;
}

/** What goes into storage: the choices, plus the accent's properties so the page can be coloured before React runs. */
export function serialize(p: ThemePrefs): string {
  return JSON.stringify({ v: 1, mode: p.mode, accent: p.accent, cb: p.colourBlind, colourBlind: p.colourBlind, chart: p.chart, vars: accentVars(p) });
}

/**
 * The script placed in <head>, so the page has its theme before anything is painted (no flash of the wrong one). It sets data-theme on <html>
 * ("dark" or "light"), data-cb for the colour-blind look, data-chart for the chart's setting, and the accent's --accent-* properties.
 * With nothing stored (or storage blocked) it sets the defaults, light and "match", first; a saved record then overrides them part by part,
 * the same way parsePrefs does. It only accepts --accent-* names with #rrggbb values, whatever is in storage.
 */
export const PRE_PAINT_SCRIPT = `(function(){var d=document.documentElement;d.setAttribute("data-theme","light");d.setAttribute("data-chart","match");try{var s=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(!s)return;var p=JSON.parse(s);var m=p.mode==="light"||p.mode==="dark"||p.mode==="device"?p.mode:"light";var dark=m==="dark"||(m==="device"&&window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches);d.setAttribute("data-theme",dark?"dark":"light");if(p.cb===true)d.setAttribute("data-cb","1");if(p.chart==="match"||p.chart==="dark"||p.chart==="light")d.setAttribute("data-chart",p.chart);else if(p.chart===null)d.removeAttribute("data-chart");var v=p.vars;if(v&&typeof v==="object")for(var k in v)if(/^--accent-[a-z0-9-]+$/.test(k)&&/^#[0-9a-fA-F]{6}$/.test(v[k]))d.style.setProperty(k,v[k])}catch(e){}})();`;
