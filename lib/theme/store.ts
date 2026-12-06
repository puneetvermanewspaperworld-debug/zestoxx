"use client";

import { useCallback, useSyncExternalStore } from "react";
import { DEFAULT_PREFS, THEME_KEY, accentVars, chartTheme, parsePrefs, resolveMode, samePrefs, serialize, type ChartPref, type ModePref, type ThemePrefs } from "./prefs";
import { checkAccent, MIN_TEXT_CONTRAST, type AccentCheck } from "./accent";
import type { Mode } from "./tokens";

/**
 * The theme on this device. The choices live in localStorage (so they are there before React starts: see PRE_PAINT_SCRIPT), and this small
 * store lets every screen read them and re-render when they change, here or in another tab. Changing a choice also re-colours the page at once.
 */

const listeners = new Set<() => void>();
let cached: { raw: string | null; prefs: ThemePrefs } = { raw: null, prefs: DEFAULT_PREFS };

const storage = (): Storage | null => {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null; // blocked site data: the theme lasts until the page is closed
  }
};

let memory: ThemePrefs | null = null; // used when storage is blocked

export function readPrefs(): ThemePrefs {
  const raw = (() => {
    try {
      return storage()?.getItem(THEME_KEY) ?? null;
    } catch {
      return null;
    }
  })();
  if (raw === null) return memory ?? DEFAULT_PREFS;
  if (raw !== cached.raw) cached = { raw, prefs: parsePrefs(raw) };
  return cached.prefs;
}

const systemDark = (): boolean => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;

/** Put the choices on the page: the same attributes and properties the pre-paint script sets. */
export function applyPrefs(p: ThemePrefs): void {
  if (typeof document === "undefined") return;
  const d = document.documentElement;
  d.setAttribute("data-theme", resolveMode(p.mode, systemDark()));
  if (p.colourBlind) d.setAttribute("data-cb", "1");
  else d.removeAttribute("data-cb");
  if (p.chart) d.setAttribute("data-chart", p.chart);
  else d.removeAttribute("data-chart");
  for (const k of [...d.style].filter((n) => n.startsWith("--accent-"))) d.style.removeProperty(k);
  for (const [k, v] of Object.entries(accentVars(p))) d.style.setProperty(k, v);
}

export function writePrefs(next: ThemePrefs): void {
  const prev = readPrefs();
  if (samePrefs(prev, next)) return;
  memory = next;
  try {
    storage()?.setItem(THEME_KEY, serialize(next));
  } catch {
    /* storage full or blocked: kept in memory for this visit */
  }
  cached = { raw: null, prefs: next };
  applyPrefs(next);
  listeners.forEach((l) => l());
}

let started = false;
function start(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  window.addEventListener("storage", (e) => {
    if (e.key === THEME_KEY) {
      applyPrefs(readPrefs());
      listeners.forEach((l) => l());
    }
  });
  // "Device" follows the system: when it switches, so does the page
  const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
  mq?.addEventListener?.("change", () => {
    if (readPrefs().mode === "device") {
      applyPrefs(readPrefs());
      listeners.forEach((l) => l());
    }
  });
}

function subscribe(l: () => void): () => void {
  start();
  listeners.add(l);
  return () => listeners.delete(l);
}

export interface ThemeApi {
  prefs: ThemePrefs;
  /** light or dark, with "device" resolved */
  mode: Mode;
  setMode(m: ModePref): void;
  setAccentId(id: string): void;
  /** try a custom colour: it is used (after the readability check) or refused with the reason; the result says which and what colour it became */
  setAccentHex(hex: string): AccentCheck;
  setColourBlind(on: boolean): void;
  setChart(c: ChartPref): void;
  reset(): void;
}

const serverSnapshot = (): ThemePrefs => DEFAULT_PREFS;
const resolvedSnapshot = (): Mode => resolveMode(readPrefs().mode, systemDark());
const resolvedServer = (): Mode => resolveMode(DEFAULT_PREFS.mode, false);

export function useTheme(): ThemeApi {
  const prefs = useSyncExternalStore(subscribe, readPrefs, serverSnapshot);
  const mode = useSyncExternalStore(subscribe, resolvedSnapshot, resolvedServer);
  const set = useCallback((patch: Partial<ThemePrefs>) => writePrefs({ ...readPrefs(), ...patch }), []);
  return {
    prefs,
    mode,
    setMode: (m) => set({ mode: m }),
    setAccentId: (id) => set({ accent: { id } }),
    setAccentHex: (hex) => {
      const c = checkAccent(hex);
      if (c.ok) set({ accent: { hex: c.hex } });
      return c;
    },
    setColourBlind: (on) => set({ colourBlind: on }),
    setChart: (c) => set({ chart: c }),
    reset: () => writePrefs({ ...DEFAULT_PREFS }),
  };
}

export { MIN_TEXT_CONTRAST };

/** The theme the chart uses: its own setting until a choice is made in Account, then the app's mode ("match") or the one chosen. */
export function useChartTheme(own: Mode): Mode {
  const { prefs, mode } = useTheme();
  return chartTheme(prefs.chart, mode, own);
}
