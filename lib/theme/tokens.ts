import type { Ramp } from "./color";
import { oklchToHex } from "./color";

/**
 * EVERY COLOUR THE THEMES CHANGE, IN ONE PLACE. app/theme.css is generated from this file (npm run theme:css) and a test fails when the two
 * differ, so no theme colour lives anywhere else. Light mode is Tailwind's own palette, left exactly as it was (it is not listed here);
 * what is listed is what the dark mode and the colour-blind setting replace it with, and what the accent builds on.
 *
 * Naming follows the classes the components already use, so a screen needs no change to be themed:
 *  - slate-*: greys. Text steps are dark in light mode and light in dark mode; the low steps are the page, hover tints and hairlines.
 *  - emerald-*: price up.   rose-*: price down.   (never the accent)
 *  - amber-*: notes and warnings.
 *  - blue-*: the accent ramp (see accent.ts).
 *  - surface: the card colour that was bg-white.
 */

export type Mode = "light" | "dark";

/** What bg-white was: a card, a sheet, a menu. */
export const SURFACE: Record<Mode, string> = { light: "#ffffff", dark: "#152033" };
/** The page (slate-50) in each mode, for the contrast checks. */
export const PAGE: Record<Mode, string> = { light: "#f8fafc", dark: "#0e1626" };

/** The dark greys: the chart's dark palette (#0e1626 page, #152033 panels, #26354d lines) carried through the whole ramp. */
export const DARK_SLATE: Ramp = {
  50: "#0e1626", // the page
  100: "#1b2940", // hover tints, chips, the quiet row
  200: "#26354d", // hairlines and borders
  300: "#364a68", // a stronger line
  400: "#8396b0", // placeholder and the quietest text
  500: "#94a6bf", // muted text
  600: "#aab9cd", // secondary text
  700: "#c9d5e6", // body text
  800: "#dbe4f0",
  900: "#eef3fa", // strong text
  950: "#f8fafc",
};

/** Up (green): in dark mode the text steps are bright and the tints are deep. */
export const DARK_EMERALD: Ramp = {
  50: "#10291f", 100: "#133a2b", 200: "#1b5a43", 300: "#2a8a66", 400: "#4ade80", 500: "#34d399", 600: "#34d399", 700: "#6ee7b7", 800: "#a7f3d0", 900: "#d1fae5", 950: "#ecfdf5",
};
/** Down (red). */
export const DARK_ROSE: Ramp = {
  50: "#341420", 100: "#4a1826", 200: "#6e2434", 300: "#a33a50", 400: "#fb7185", 500: "#fb7185", 600: "#fb7185", 700: "#fda4af", 800: "#fecdd3", 900: "#ffe4e6", 950: "#fff1f2",
};
/** Notes and warnings. */
export const DARK_AMBER: Ramp = {
  50: "#2b2110", 100: "#3a2d12", 200: "#5a431a", 300: "#7a5a1c", 400: "#fbbf24", 500: "#fbbf24", 600: "#f3c46b", 700: "#f3c46b", 800: "#f8d58f", 900: "#fbe3b0", 950: "#fef3c7",
};

/**
 * "Colour-blind friendly": up is blue and down is orange (the pair that stays apart for red-green colour blindness), in place of green and red.
 * The text steps (500 to 800) all reach 4.5:1 on a white card and on its own 50 tint in light mode, and on the dark surfaces in dark mode.
 */
export const CB_UP_LIGHT: Ramp = {
  50: "#e8f2fa", 100: "#cfe5f5", 200: "#9fcbea", 300: "#62a9d8", 400: "#2e8bc6", 500: "#0b68a6", 600: "#0b68a6", 700: "#085389", 800: "#063f6b", 900: "#052f50", 950: "#031e34",
};
export const CB_DOWN_LIGHT: Ramp = {
  50: "#fdf1e7", 100: "#fbdcc2", 200: "#f6bd8e", 300: "#ee9958", 400: "#e2792a", 500: "#a63f00", 600: "#a63f00", 700: "#8d3700", 800: "#6d2b00", 900: "#521f00", 950: "#331300",
};
export const CB_UP_DARK: Ramp = {
  50: "#0d2433", 100: "#123248", 200: "#1a4a6b", 300: "#2b6c9c", 400: "#56b4e9", 500: "#56b4e9", 600: "#56b4e9", 700: "#8ccbf2", 800: "#b6dff7", 900: "#d9eefb", 950: "#eef8fd",
};
export const CB_DOWN_DARK: Ramp = {
  50: "#331a0a", 100: "#4a2610", 200: "#6b3a18", 300: "#a35a28", 400: "#ff8a3d", 500: "#ff8a3d", 600: "#ff8a3d", 700: "#ffb27a", 800: "#ffcfa8", 900: "#ffe4d0", 950: "#fff3ea",
};


export type Look = "light" | "dark" | "cbLight" | "cbDark";

/**
 * Solid fills that carry white text (the Buy and Sell buttons, the build-up tags): classes bg-up-500/600/700 and bg-down-500/600/700. In plain
 * light mode they are Tailwind's own emerald and rose steps (as before); in the dark and the colour-blind looks they are one deep colour each,
 * so the white label reaches 4.5:1 (the bright greens and reds that suit text on dark would not).
 */
export const FILL: Record<Exclude<Look, "light">, { up: string; down: string }> = {
  dark: { up: "#047857", down: "#be123c" },
  cbLight: { up: "#0b68a6", down: "#a63f00" },
  cbDark: { up: "#0b68a6", down: "#a63f00" },
};
export const LIGHT_FILL = {
  up: { 500: "oklch(69.6% 0.17 162.48)", 600: "oklch(50.8% 0.118 165.612)", 700: "oklch(50.8% 0.118 165.612)" },
  down: { 500: "oklch(64.5% 0.246 16.439)", 600: "oklch(58.6% 0.253 17.585)", 700: "oklch(51.4% 0.222 16.935)" },
} as const;

/**
 * What the phone layout (below 768px) shows for small text and fills: its own, darker values (every one reaches 4.5:1 on white and on the tinted
 * cards), kept as before in light mode and given a matching value in each other look. app/globals.css reads these as --phone-*.
 */
export const PHONE: Record<Look, { quiet: string; up: string; down: string; warn: string; upFill: string; downFill: string }> = {
  light: { quiet: "#556274", up: "#047857", down: "#be123c", warn: "#b45309", upFill: "#047857", downFill: "#be123c" },
  dark: { quiet: "#94a6bf", up: "#34d399", down: "#fb7185", warn: "#f3c46b", upFill: "#047857", downFill: "#be123c" },
  cbLight: { quiet: "#556274", up: "#0b68a6", down: "#a63f00", warn: "#b45309", upFill: "#0b68a6", downFill: "#a63f00" },
  cbDark: { quiet: "#94a6bf", up: "#56b4e9", down: "#ff8a3d", warn: "#f3c46b", upFill: "#0b68a6", downFill: "#a63f00" },
};

/** The option chain's own small up / down / quiet text (it uses these three in place of emerald, rose and slate): on white and in the dark. */
export const CHAIN: Record<"light" | "dark" | "cbLight" | "cbDark", { up: string; down: string; quiet: string; itm: string }> = {
  light: { up: "#047857", down: "#be123c", quiet: "#64748b", itm: "#f9fbfe" },
  dark: { up: "#4ade80", down: "#fb7185", quiet: "#94a6bf", itm: "#182338" },
  cbLight: { up: "#0b68a6", down: "#a63f00", quiet: "#64748b", itm: "#f9fbfe" },
  cbDark: { up: "#56b4e9", down: "#ff8a3d", quiet: "#94a6bf", itm: "#182338" },
};

/** The default accent, Tailwind's blue-600, as hex (the CSS keeps Tailwind's own oklch literal so light mode stays byte-for-byte as it was). */
export const DEFAULT_ACCENT_HEX = oklchToHex({ l: 0.546, c: 0.245, h: 262.881 });

/**
 * The direction colours the canvas charts need as plain hex (a chart library does not read CSS variables): the candles, bars and baseline of the
 * Trade chart. Normal is what the chart always used (the same on a light and a dark chart); the colour-blind look is blue and orange, a little
 * deeper on a light chart.
 */
export const DIRECTION: Record<"normal" | "cb", Record<Mode, { up: string; down: string }>> = {
  normal: { light: { up: "#34D399", down: "#F87171" }, dark: { up: "#34D399", down: "#F87171" } },
  cb: { light: { up: "#2e8bc6", down: "#e2792a" }, dark: { up: "#56b4e9", down: "#ff8a3d" } },
};

/** The few other hues used in small places (a violet tag, a sky or cyan highlight): hue and chroma, from which their dark ramps are made. */
export const OTHER_HUES: Record<string, { h: number; c: number }> = { violet: { h: 293, c: 0.17 }, sky: { h: 237, c: 0.13 }, cyan: { h: 215, c: 0.12 } };

/**
 * Tints of up and down laid over a table cell or a tile at a varying opacity (the markets heatmap, the payoff grids, the build-up bars). They are
 * colour channels ("r g b") so a screen writes rgb(var(--cell-up) / 0.3). "cell" is the grids' pair and "heat" the markets tiles' pair.
 */
export const HEAT: Record<Look, { cellUp: string; cellDown: string; heatUp: string; heatDown: string }> = {
  light: { cellUp: "16 185 129", cellDown: "244 63 94", heatUp: "52 211 153", heatDown: "248 113 113" },
  dark: { cellUp: "16 185 129", cellDown: "244 63 94", heatUp: "52 211 153", heatDown: "248 113 113" },
  cbLight: { cellUp: "46 139 198", cellDown: "226 121 42", heatUp: "46 139 198", heatDown: "226 121 42" },
  cbDark: { cellUp: "86 180 233", cellDown: "255 138 61", heatUp: "86 180 233", heatDown: "255 138 61" },
};

/** Tailwind's own light palette for the hues the themes change (oklch, as Tailwind writes them): what a light region (the chart's "always light") puts back inside a dark page. */
export const LIGHT_RAMPS: Record<string, Ramp> = {
  slate: {
    50: "oklch(98.4% 0.003 247.858)",
    100: "oklch(96.8% 0.007 247.896)",
    200: "oklch(92.9% 0.013 255.508)",
    300: "oklch(86.9% 0.022 252.894)",
    400: "oklch(70.4% 0.04 256.788)",
    500: "oklch(55.4% 0.046 257.417)",
    600: "oklch(44.6% 0.043 257.281)",
    700: "oklch(37.2% 0.044 257.287)",
    800: "oklch(27.9% 0.041 260.031)",
    900: "oklch(20.8% 0.042 265.755)",
    950: "oklch(12.9% 0.042 264.695)",
  },
  emerald: {
    50: "oklch(97.9% 0.021 166.113)",
    100: "oklch(95% 0.052 163.051)",
    200: "oklch(90.5% 0.093 164.15)",
    300: "oklch(84.5% 0.143 164.978)",
    400: "oklch(76.5% 0.177 163.223)",
    500: "oklch(69.6% 0.17 162.48)",
    600: "oklch(59.6% 0.145 163.225)",
    700: "oklch(50.8% 0.118 165.612)",
    800: "oklch(43.2% 0.095 166.913)",
    900: "oklch(37.8% 0.077 168.94)",
    950: "oklch(26.2% 0.051 172.552)",
  },
  rose: {
    50: "oklch(96.9% 0.015 12.422)",
    100: "oklch(94.1% 0.03 12.58)",
    200: "oklch(89.2% 0.058 10.001)",
    300: "oklch(81% 0.117 11.638)",
    400: "oklch(71.2% 0.194 13.428)",
    500: "oklch(64.5% 0.246 16.439)",
    600: "oklch(58.6% 0.253 17.585)",
    700: "oklch(51.4% 0.222 16.935)",
    800: "oklch(45.5% 0.188 13.697)",
    900: "oklch(41% 0.159 10.272)",
    950: "oklch(27.1% 0.105 12.094)",
  },
  amber: {
    50: "oklch(98.7% 0.022 95.277)",
    100: "oklch(96.2% 0.059 95.617)",
    200: "oklch(92.4% 0.12 95.746)",
    300: "oklch(87.9% 0.169 91.605)",
    400: "oklch(82.8% 0.189 84.429)",
    500: "oklch(76.9% 0.188 70.08)",
    600: "oklch(66.6% 0.179 58.318)",
    700: "oklch(55.5% 0.163 48.998)",
    800: "oklch(47.3% 0.137 46.201)",
    900: "oklch(41.4% 0.112 45.904)",
    950: "oklch(27.9% 0.077 45.635)",
  },
  violet: {
    50: "oklch(96.9% 0.016 293.756)",
    100: "oklch(94.3% 0.029 294.588)",
    200: "oklch(89.4% 0.057 293.283)",
    300: "oklch(81.1% 0.111 293.571)",
    400: "oklch(70.2% 0.183 293.541)",
    500: "oklch(60.6% 0.25 292.717)",
    600: "oklch(54.1% 0.281 293.009)",
    700: "oklch(49.1% 0.27 292.581)",
    800: "oklch(43.2% 0.232 292.759)",
    900: "oklch(38% 0.189 293.745)",
    950: "oklch(28.3% 0.141 291.089)",
  },
  sky: {
    50: "oklch(97.7% 0.013 236.62)",
    100: "oklch(95.1% 0.026 236.824)",
    200: "oklch(90.1% 0.058 230.902)",
    300: "oklch(82.8% 0.111 230.318)",
    400: "oklch(74.6% 0.16 232.661)",
    500: "oklch(68.5% 0.169 237.323)",
    600: "oklch(58.8% 0.158 241.966)",
    700: "oklch(50% 0.134 242.749)",
    800: "oklch(44.3% 0.11 240.79)",
    900: "oklch(39.1% 0.09 240.876)",
    950: "oklch(29.3% 0.066 243.157)",
  },
  cyan: {
    50: "oklch(98.4% 0.019 200.873)",
    100: "oklch(95.6% 0.045 203.388)",
    200: "oklch(91.7% 0.08 205.041)",
    300: "oklch(86.5% 0.127 207.078)",
    400: "oklch(78.9% 0.154 211.53)",
    500: "oklch(71.5% 0.143 215.221)",
    600: "oklch(60.9% 0.126 221.723)",
    700: "oklch(52% 0.105 223.128)",
    800: "oklch(45% 0.085 224.283)",
    900: "oklch(39.8% 0.07 227.392)",
    950: "oklch(30.2% 0.056 229.695)",
  },
};

/** Tailwind's own blue ramp: the light-mode accent when no other is chosen (kept as its oklch literals so light mode is exactly as before). */
export const TAILWIND_BLUE: Record<number, string> = {
  50: "oklch(97% 0.014 254.604)",
  100: "oklch(93.2% 0.032 255.585)",
  200: "oklch(88.2% 0.059 254.128)",
  300: "oklch(80.9% 0.105 251.813)",
  400: "oklch(70.7% 0.165 254.624)",
  500: "oklch(62.3% 0.214 259.815)",
  600: "oklch(54.6% 0.245 262.881)",
  700: "oklch(48.8% 0.243 264.376)",
  800: "oklch(42.4% 0.199 265.638)",
  900: "oklch(37.9% 0.146 265.522)",
  950: "oklch(28.2% 0.091 267.935)",
};

/** The line colour of the payoff curve and other single-series charts (an SVG cannot use a ramp step that changes meaning with the mode, so it has its own). */
export const CHART_LINE: Record<Mode, string> = { light: "#2563eb", dark: "#60a5fa" };
