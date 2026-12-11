import { STEPS, contrast, hexToOklch, isHex, oklchToHex, type Ramp, type Step } from "./color";
import { BRAND, PAGE as PAGE_COLOURS, THEME, ZEST_DARK, ZEST_LIGHT } from "./tokens";

/**
 * The accent: one hue that colours buttons, links, the active tab and highlights, and nothing else (the up and down colours never take it).
 * The app's accent classes are the `primary` ramp (Zest orange unless another is chosen), so an accent is a ramp of its own hue with the same lightness
 * steps. The default, Zest orange, is the brand's own: its button colour is the bright #FF6B1A and carries CHARCOAL text (white on it is 2.85:1), and
 * its ramp is written out by hand in tokens.ts. Any other accent keeps the older rule: the button colour carries white text, and the link colour sits
 * on white, on the page and on its own light tint, and each of those pairs must reach 4.5:1. A colour that falls short is darkened until it does
 * (and the person is told); one that would have to move too far to be readable is refused.
 */

/** Tailwind's blue ramp, by lightness and by chroma relative to its 600 step: the shape every accent ramp is built from. */
const LIGHT_L: Record<Step, number> = { 50: 0.97, 100: 0.932, 200: 0.882, 300: 0.809, 400: 0.707, 500: 0.623, 600: 0.546, 700: 0.488, 800: 0.424, 900: 0.379, 950: 0.282 };
const LIGHT_C: Record<Step, number> = { 50: 0.057, 100: 0.131, 200: 0.241, 300: 0.429, 400: 0.673, 500: 0.873, 600: 1, 700: 0.992, 800: 0.812, 900: 0.596, 950: 0.371 };
/** The dark mode's ramp runs the other way: its tints are dark and its text steps are light, so text on the dark surfaces reads. */
const DARK_L: Record<Step, number> = { 50: 0.24, 100: 0.29, 200: 0.35, 300: 0.44, 400: 0.62, 500: 0.71, 600: 0.78, 700: 0.82, 800: 0.87, 900: 0.92, 950: 0.96 };
const DARK_C: Record<Step, number> = { 50: 0.45, 100: 0.5, 200: 0.55, 300: 0.6, 400: 0.75, 500: 0.85, 600: 0.8, 700: 0.7, 800: 0.55, 900: 0.4, 950: 0.3 };

/** The colours the accent sits on in light mode: white cards, the page (slate-50) and the accent's own tint. */
const WHITE = "#ffffff";
const PAGE = PAGE_COLOURS.light;
/** Chroma of Tailwind's blue-600: the most a ramp is asked to carry (a stronger pick is held to it). */
const MAX_C = 0.245;
/** How far (in OKLCH lightness) a colour may be moved to become readable before it is refused instead. */
export const MAX_ADJUST = 0.24;
/** The solid button colour never gets so dark that it stops looking like an accent next to the dark surfaces. */
const MIN_SOLID_L = 0.46;
export const MIN_TEXT_CONTRAST = 4.5;

export interface AccentTokens {
  /** the filled colour (buttons, the active tab's fill): its label colour (`on`) reaches 4.5:1 on it */
  solid: string;
  /** the same, pressed or hovered */
  solidHover: string;
  /** the label colour on the solid: charcoal on Zest orange, white on every other accent */
  on: string;
  /** the ramp used in light mode (text steps dark, tints light) and in dark mode (text steps light, tints dark) */
  light: Ramp;
  dark: Ramp;
}

export type AccentCheck =
  | { ok: true; /** the colour that was asked for */ asked: string; /** the colour the accent actually is */ hex: string; adjusted: boolean; tokens: AccentTokens }
  | { ok: false; asked: string; reason: string };

const ramp = (h: number, c0: number, L: Record<Step, number>, C: Record<Step, number>): Ramp =>
  Object.fromEntries(STEPS.map((s) => [s, oklchToHex({ l: L[s], c: c0 * C[s], h })])) as Ramp;

/** A dark-mode ramp for a hue the app uses in a few small places (violet, sky and cyan tints): same shape as an accent's dark ramp. */
export const darkRampFor = (hue: number, chroma: number): Ramp => ramp(hue, chroma, DARK_L, DARK_C);

/** The weakest pair a ramp's text steps are used in, in light mode: the solid step with white, and the 600 and 700 steps on white, the page and the 50 tint. */
export function lightPairs(r: Ramp): { name: string; fg: string; bg: string }[] {
  return [
    { name: "white text on the solid button", fg: WHITE, bg: r[600] },
    { name: "600 text on a white card", fg: r[600], bg: WHITE },
    { name: "600 text on the page", fg: r[600], bg: PAGE },
    { name: "600 text on the 50 tint", fg: r[600], bg: r[50] },
    { name: "700 text on a white card", fg: r[700], bg: WHITE },
    { name: "700 text on the 50 tint", fg: r[700], bg: r[50] },
    { name: "700 text on the 100 tint", fg: r[700], bg: r[100] },
  ];
}

const worst = (r: Ramp) => Math.min(...lightPairs(r).map((p) => contrast(p.fg, p.bg)));

/** Build the accent for a picked colour, adjusting or refusing it so that text on it reads. */
export const ZEST_TOKENS: AccentTokens = { solid: BRAND.orange, solidHover: THEME.light.primaryHover, on: BRAND.charcoal, light: ZEST_LIGHT, dark: ZEST_DARK };

export function checkAccent(asked: string): AccentCheck {
  if (!isHex(asked)) return { ok: false, asked, reason: "That is not a colour (use six hex digits, such as #3b6cf6)." };
  if (asked.toLowerCase() === BRAND.orange.toLowerCase()) return { ok: true, asked, hex: BRAND.orange, adjusted: false, tokens: ZEST_TOKENS };
  const want = hexToOklch(asked);
  const c0 = Math.min(want.c, MAX_C);
  // the 600 step carries the white text: start from the picked lightness and darken until every pair reaches 4.5:1
  const start = Math.max(MIN_SOLID_L, Math.min(want.l, LIGHT_L[600] + 0.08));
  let l600 = start;
  const build = (l: number): Ramp => {
    const shift = l - LIGHT_L[600];
    const L = { ...LIGHT_L };
    for (const s of [600, 700, 800, 900, 950] as const) L[s] = Math.max(0.2, LIGHT_L[s] + shift);
    L[500] = Math.max(LIGHT_L[500], l + 0.06);
    L[400] = Math.max(LIGHT_L[400], L[500] + 0.07);
    return ramp(want.h, c0, L, LIGHT_C);
  };
  let light = build(l600);
  while (worst(light) < MIN_TEXT_CONTRAST && l600 > 0.2) {
    l600 -= 0.005;
    light = build(l600);
  }
  if (worst(light) < MIN_TEXT_CONTRAST) return { ok: false, asked, reason: "No version of that colour carries readable text." };
  if (want.l - l600 > MAX_ADJUST) return { ok: false, asked, reason: "That colour is too light to carry white text without changing it beyond recognition. Pick a deeper shade." };
  const dark = ramp(want.h, c0, DARK_L, DARK_C);
  const solidHover = light[700];
  const hex = light[600];
  const adjusted = Math.abs(want.l - l600) > 0.02 || want.c - c0 > 0.01;
  return { ok: true, asked, hex, adjusted, tokens: { solid: hex, solidHover, on: WHITE, light, dark } };
}

/** The curated swatches: names and starting colours. None is green or red, so the accent is never taken for a price direction. */
export interface Swatch {
  id: string;
  name: string;
  hex: string;
}
export const DEFAULT_ACCENT_ID = "zest";
export const SWATCHES: Swatch[] = [
  { id: "zest", name: "Zest orange", hex: BRAND.orange },
  { id: "blue", name: "Blue", hex: oklchToHex({ l: 0.546, c: 0.245, h: 262.881 }) },
  { id: "indigo", name: "Indigo", hex: "#4f46e5" },
  { id: "violet", name: "Violet", hex: "#7c3aed" },
  { id: "teal", name: "Teal", hex: "#0f766e" },
  { id: "cyan", name: "Cyan", hex: "#0e7490" },
  { id: "pink", name: "Pink", hex: "#be185d" },
  { id: "graphite", name: "Graphite", hex: "#475569" },
];

export const swatchById = (id: unknown): Swatch | undefined => SWATCHES.find((s) => s.id === id);
