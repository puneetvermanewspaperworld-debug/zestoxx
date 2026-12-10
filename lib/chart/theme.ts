/**
 * The chart's light and dark looks, in Zestoxx's own colours. The chart canvas takes these through the library's options; the controls
 * around it take the same palette through the .zx-dark rules in app/globals.css. Pure: no chart library, no DOM.
 */
import { BRAND, DARK_SLATE, LIGHT_SLATE, PAGE, SURFACE } from "../theme/tokens";

export type ThemeId = "light" | "dark";
export const THEME_IDS: ThemeId[] = ["light", "dark"];
export const isThemeId = (v: unknown): v is ThemeId => v === "light" || v === "dark";

export interface ThemePalette {
  /** the chart's own background (the page behind shows through in light) */
  background: string;
  text: string;
  /** secondary text */
  muted: string;
  grid: string;
  border: string;
  crosshair: string;
  crosshairLabel: string;
  /** panels, menus and fields around the chart */
  panel: string;
}

/** From the theme tokens (lib/theme/tokens.ts): the chart sits on a card, so its light background is the card colour, and its dark one is the charcoal page. */
export const THEMES: Record<ThemeId, ThemePalette> = {
  light: { background: SURFACE.light, text: LIGHT_SLATE[600], muted: LIGHT_SLATE[500], grid: LIGHT_SLATE[100], border: LIGHT_SLATE[200], crosshair: BRAND.grey, crosshairLabel: LIGHT_SLATE[700], panel: SURFACE.light },
  dark: { background: PAGE.dark, text: DARK_SLATE[700], muted: DARK_SLATE[500], grid: SURFACE.dark, border: DARK_SLATE[200], crosshair: DARK_SLATE[400], crosshairLabel: DARK_SLATE[300], panel: SURFACE.dark },
};

const channel = (v: number) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string): number => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
/** WCAG contrast ratio between two #rrggbb colours (1 to 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
