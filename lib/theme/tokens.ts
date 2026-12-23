import type { Ramp } from "./color";

/**
 * EVERY COLOUR THE APP DRAWS, IN ONE PLACE. app/theme.css is generated from this file (npm run theme:css) and a test fails when the two differ,
 * so no colour lives anywhere else: a component names a token (a class such as bg-primary, text-on-primary, text-gain), never a hex.
 *
 * THE BRAND (the palette the app is dressed in):
 *   Zest orange #FF6B1A   the main buttons, the logo, active states.   It carries CHARCOAL text (5.8:1); white on it is only 2.85:1.
 *   Fresh green #2EBD6B   confirmations and secondary buttons.         It carries CHARCOAL text (6.8:1).
 *   Golden yellow #FFC93C badges, offers, small highlights.            Always charcoal text.
 *   Charcoal #1E1E24      headings and body text; the dark-mode page.
 *   Warm white #FFF8F2    the light text on a dark fill, and the dark mode's text (the light-mode PAGE is plain white, see PAGE below).
 *   Grey #8A8A94          borders, dividers, disabled states: never small text (3.25:1 on the page).
 *   Error red #E5484D
 * Orange, green and red are too light to be TEXT on the warm page (2.7, 2.3, 3.7:1), so each has a text step that is darker (primaryText,
 * secondaryText, errorText), found by calculation: the lightest shade of the same hue that reaches 4.5:1 on the page, on a card and on its own tint.
 *
 * TRADING MEANING IS NOT THE BRAND: gain and loss (price up and down, P&L, candles, buy and sell sides) have tokens of their own, and so does the
 * colour-blind pair. Brand orange is never a price direction, and success green is not "up".
 *
 * HOW THE COMPONENTS USE IT: the classes are Tailwind's own names (bg-slate-50, text-emerald-600 ...) and each one reads a custom property, so
 * the dark mode, the colour-blind look and the user's chosen accent only change what those properties hold. The ramps below are what the
 * names mean: slate = the neutrals, primary = the accent (Zest orange unless another is chosen), emerald = gain, rose = loss, amber = golden.
 */

export type Mode = "light" | "dark";
export type Look = "light" | "dark" | "cbLight" | "cbDark";

/** The palette as the brand gives it. */
export const BRAND = {
  orange: "#FF6B1A",
  green: "#2EBD6B",
  gold: "#FFC93C",
  charcoal: "#1E1E24",
  warmWhite: "#FFF8F2",
  grey: "#8A8A94",
  error: "#E5484D",
  /** the dark mode's cards */
  card: "#2A2A32",
  /** logo, hero sections and the splash screen only */
  gradient: { from: "#FF6B1A", to: "#FFC93C" },
} as const;

/** What bg-white was: a card, a sheet, a menu. */
export const SURFACE: Record<Mode, string> = { light: "#FFFFFF", dark: BRAND.card };
/**
 * The page (slate-50) in each mode. The light look's page is plain white, and so is every surface in it (SURFACE.light): a card is told from the page by its thin
 * border, never by a tint. The neutrals around it (LIGHT_SLATE) are very light greys with no warm cast. This is the one place the light page is set.
 */
export const PAGE: Record<Mode, string> = { light: "#FFFFFF", dark: BRAND.charcoal };

/**
 * The semantic tokens, by the names the screens use. Every text token reaches 4.5:1 on the page, on a card and (where it is used on one) on its own
 * tint; the "on…" tokens are the label colour of a fill. A test (lib/theme-tokens.test.ts) computes every pair, so a colour that fails cannot be added.
 */
export interface SemanticTokens {
  /** the main buttons and highlights (a fill) */
  primary: string;
  primaryHover: string;
  primaryPressed: string;
  /** the label on a primary fill */
  onPrimary: string;
  /** primary as text or a small icon on the page (the active tab's label, a link) */
  primaryText: string;
  /** a light tint behind a primary chip or alert (10 to 15% of the fill) */
  primaryTint: string;
  secondary: string;
  secondaryHover: string;
  secondaryPressed: string;
  onSecondary: string;
  secondaryText: string;
  secondaryTint: string;
  /** golden yellow: badges and offers */
  accent: string;
  accentHover: string;
  accentPressed: string;
  onAccent: string;
  accentText: string;
  accentTint: string;
  background: string;
  surface: string;
  textPrimary: string;
  textSecondary: string;
  /** an outline of a control: 3:1 on the page, the minimum for a non-text part of an interface */
  border: string;
  /** a hairline between rows: decoration, not an outline */
  divider: string;
  /** a disabled control (exempt from contrast) */
  disabled: string;
  /** a confirmation: the fill (with onSecondary) and its text and tint */
  success: string;
  successText: string;
  successTint: string;
  /** an error: the colour for icons and outlines (3:1); errorText is its text and the fill that carries white */
  error: string;
  errorText: string;
  errorTint: string;
  /** price up and down: text, and the tint behind a cell */
  gain: string;
  gainTint: string;
  loss: string;
  lossTint: string;
}

export const THEME: Record<Mode, SemanticTokens> = {
  light: {
    primary: BRAND.orange, primaryHover: "#E76015", primaryPressed: "#E25B0A", onPrimary: BRAND.charcoal, primaryText: "#B74701", primaryTint: "#FFE7D8",
    secondary: BRAND.green, secondaryHover: "#1FA55B", secondaryPressed: "#209954", onSecondary: BRAND.charcoal, secondaryText: "#157B42", secondaryTint: "#E4F0E0",
    accent: BRAND.gold, accentHover: "#DFAE29", accentPressed: "#C29514", onAccent: BRAND.charcoal, accentText: "#876813", accentTint: "#FFEEC9",
    background: PAGE.light, surface: SURFACE.light, textPrimary: BRAND.charcoal, textSecondary: "#5B5B66",
    border: BRAND.grey, divider: "#E6E6EA", disabled: "#B9B9C0",
    success: BRAND.green, successText: "#157B42", successTint: "#E4F0E0",
    error: BRAND.error, errorText: "#C92A36", errorTint: "#FCE6E2",
    gain: "#047857", gainTint: "#E3F4EC", loss: "#BE123C", lossTint: "#FCE7EC",
  },
  dark: {
    primary: BRAND.orange, primaryHover: "#E76015", primaryPressed: "#E25B0A", onPrimary: BRAND.charcoal, primaryText: "#FF7A33", primaryTint: "#42291C",
    secondary: BRAND.green, secondaryHover: "#1FA55B", secondaryPressed: "#209954", onSecondary: BRAND.charcoal, secondaryText: BRAND.green, secondaryTint: "#1F3A2C",
    accent: BRAND.gold, accentHover: "#DFAE29", accentPressed: "#C29514", onAccent: BRAND.charcoal, accentText: BRAND.gold, accentTint: "#42340F",
    background: BRAND.charcoal, surface: BRAND.card, textPrimary: BRAND.warmWhite, textSecondary: "#C6C6CE",
    border: "#797986", divider: "#3F3F4A", disabled: "#5A5A66",
    success: BRAND.green, successText: BRAND.green, successTint: "#1F3A2C",
    error: BRAND.error, errorText: "#FC6A69", errorTint: "#3F2227",
    gain: "#34D399", gainTint: "#10291F", loss: "#FB7185", lossTint: "#341420",
  },
};

/** Light: plain white and very light neutral greys (no warm tint on a page, an input, a chip or a status area). 400 is the brand grey: borders and disabled, not small text. */
export const LIGHT_SLATE: Ramp = {
  50: PAGE.light, // the page
  100: "#F4F4F5", // hover tints, chips, the quiet row
  200: "#E6E6EA", // hairlines
  300: "#D3D3D9", // a stronger line
  400: BRAND.grey,
  500: "#62626D", // muted text
  600: "#55555F", // secondary text
  700: "#3F3F48", // body text
  800: "#2A2A32",
  900: BRAND.charcoal, // headings
  950: "#131317",
};

/** The dark greys: charcoal page, #2A2A32 cards, warm-white text. */
export const DARK_SLATE: Ramp = {
  50: BRAND.charcoal, // the page
  100: "#33333D", // hover tints, chips on a card
  200: "#3F3F4A", // hairlines and borders
  300: "#55555F", // a stronger line
  400: "#A3A3AE", // placeholder and the quietest text
  500: "#B0B0BA", // muted text
  600: "#C6C6CE", // secondary text
  700: "#DAD3CD", // body text
  800: "#EAE3DD",
  900: BRAND.warmWhite, // strong text
  950: "#FFFFFF",
};

/** The accent ramp (the `primary-*` classes): Zest orange. 500 is the brand fill; 600 and 700 are the text steps, deep enough for 4.5:1 on the page and on 100. */
export const ZEST_LIGHT: Ramp = {
  50: "#FFF3EA", 100: "#FFE7D8", 200: "#FFD0B3", 300: "#FFAF7D", 400: "#FF8A4C", 500: BRAND.orange, 600: "#B74701", 700: "#983A01", 800: "#7A3002", 900: "#5C2504", 950: "#3A1603",
};
/** The same in the dark mode: the tints are deep and the text steps are the bright brand orange and its lighter steps. */
export const ZEST_DARK: Ramp = {
  50: "#33221A", 100: "#42291C", 200: "#5E3720", 300: "#8A4A1C", 400: "#D9550F", 500: BRAND.orange, 600: "#FF7A33", 700: "#FF9A5C", 800: "#FFB88A", 900: "#FFD3B3", 950: "#FFE9D9",
};

/** Golden yellow, for notes, badges and highlights (the `amber-*` classes). 400 is the brand fill; 600 and up are text-safe on the page. */
export const LIGHT_AMBER: Ramp = {
  50: "#FFF8E1", 100: "#FFEEC9", 200: "#FFE08F", 300: "#FFD25F", 400: BRAND.gold, 500: "#B58900", 600: "#876813", 700: "#6F5410", 800: "#5A430E", 900: "#45340C", 950: "#2B2007",
};
export const DARK_AMBER: Ramp = {
  50: "#33290F", 100: "#42340F", 200: "#5C4813", 300: "#7D6215", 400: BRAND.gold, 500: BRAND.gold, 600: "#FFD25F", 700: "#FFDB82", 800: "#FFE6A8", 900: "#FFF0C8", 950: "#FFF8E1",
};

/** Gain (the `emerald-*` classes): text steps are bright in dark mode and the tints are deep. Light is Tailwind's own emerald, as it was. */
export const DARK_EMERALD: Ramp = {
  50: "#10291f", 100: "#133a2b", 200: "#1b5a43", 300: "#2a8a66", 400: "#4ade80", 500: "#34d399", 600: "#34d399", 700: "#6ee7b7", 800: "#a7f3d0", 900: "#d1fae5", 950: "#ecfdf5",
};
/** Loss (the `rose-*` classes). */
export const DARK_ROSE: Ramp = {
  50: "#341420", 100: "#4a1826", 200: "#6e2434", 300: "#a33a50", 400: "#fb7185", 500: "#fb7185", 600: "#fb7185", 700: "#fda4af", 800: "#fecdd3", 900: "#ffe4e6", 950: "#fff1f2",
};

/**
 * "Colour-blind friendly": up is BLUE and down is WINE (a deep rose-magenta), in place of green and red. They differ in lightness as well as hue, so a
 * person with protanopia, deuteranopia or tritanopia still sees two colours (colour distance 55 to 96 in a vision simulation, test: lib/theme-tokens.test.ts).
 * The pair replaces blue and orange: orange is the brand, and the brand is never a price direction. The text steps (500 to 800) all reach 4.5:1.
 */
export const CB_UP_LIGHT: Ramp = {
  50: "#F1F5FD", 100: "#E1EAFB", 200: "#B5CBF2", 300: "#7C9FE6", 400: "#5481DB", 500: "#2F5FD0", 600: "#2F5FD0", 700: "#244BAA", 800: "#1B3A86", 900: "#142C66", 950: "#0C1C42",
};
export const CB_DOWN_LIGHT: Ramp = {
  50: "#FBEAF1", 100: "#F6D0DF", 200: "#EBA3BF", 300: "#DC6F98", 400: "#C23D73", 500: "#7A0C3C", 600: "#7A0C3C", 700: "#640A32", 800: "#4F0828", 900: "#3B061E", 950: "#260413",
};
export const CB_UP_DARK: Ramp = {
  50: "#101F38", 100: "#14274A", 200: "#244680", 300: "#2F5FAF", 400: "#5AA3F8", 500: "#5AA3F8", 600: "#5AA3F8", 700: "#74B2FA", 800: "#A2CBFC", 900: "#CFE3FD", 950: "#E8F1FE",
};
export const CB_DOWN_DARK: Ramp = {
  50: "#3A1522", 100: "#4D1A2B", 200: "#702540", 300: "#A33B5E", 400: "#FF7A93", 500: "#FF7A93", 600: "#FF7A93", 700: "#FF9CAE", 800: "#FFBECB", 900: "#FFDDE4", 950: "#FFEFF3",
};

/**
 * Solid fills that carry white text (the Buy and Sell side buttons, the build-up tags): classes bg-up-500/600/700 and bg-down-500/600/700. In plain
 * light mode they are Tailwind's own emerald and rose steps (as before); in the dark and the colour-blind looks they are one deep colour each,
 * so the white label reaches 4.5:1 (the bright greens and reds that suit text on dark would not).
 */
export const FILL: Record<Exclude<Look, "light">, { up: string; down: string }> = {
  dark: { up: "#047857", down: "#be123c" },
  cbLight: { up: "#2F5FD0", down: "#7A0C3C" },
  cbDark: { up: "#2F5FD0", down: "#7A0C3C" },
};
export const LIGHT_FILL = {
  up: { 500: "oklch(69.6% 0.17 162.48)", 600: "oklch(50.8% 0.118 165.612)", 700: "oklch(50.8% 0.118 165.612)" },
  down: { 500: "oklch(64.5% 0.246 16.439)", 600: "oklch(58.6% 0.253 17.585)", 700: "oklch(51.4% 0.222 16.935)" },
} as const;

/**
 * What the phone layout (below 768px) shows for small text and fills: its own, darker values (every one reaches 4.5:1 on a card and on the
 * tinted rows), kept in light mode and given a matching value in each other look. app/globals.css reads these as --phone-*.
 */
export const PHONE: Record<Look, { quiet: string; up: string; down: string; warn: string; upFill: string; downFill: string }> = {
  light: { quiet: "#5B5B66", up: "#047857", down: "#be123c", warn: "#876813", upFill: "#047857", downFill: "#be123c" },
  dark: { quiet: "#A3A3AE", up: "#34d399", down: "#fb7185", warn: "#FFD25F", upFill: "#047857", downFill: "#be123c" },
  cbLight: { quiet: "#5B5B66", up: "#2F5FD0", down: "#7A0C3C", warn: "#876813", upFill: "#2F5FD0", downFill: "#7A0C3C" },
  cbDark: { quiet: "#A3A3AE", up: "#5AA3F8", down: "#FF7A93", warn: "#FFD25F", upFill: "#2F5FD0", downFill: "#7A0C3C" },
};

/** The option chain's own small up / down / quiet text (it uses these three in place of emerald, rose and slate), and the in-the-money shading. */
export const CHAIN: Record<Look, { up: string; down: string; quiet: string; itm: string }> = {
  light: { up: "#047857", down: "#be123c", quiet: "#62626D", itm: "#FDF3EA" },
  dark: { up: "#4ade80", down: "#fb7185", quiet: "#A3A3AE", itm: "#26262E" },
  cbLight: { up: "#2F5FD0", down: "#7A0C3C", quiet: "#62626D", itm: "#FDF3EA" },
  cbDark: { up: "#5AA3F8", down: "#FF7A93", quiet: "#A3A3AE", itm: "#26262E" },
};

/** The default accent's solid fill, as hex (the CSS keeps the user's accent as a variable on top of it). */
export const DEFAULT_ACCENT_HEX = BRAND.orange;

/**
 * The direction colours the canvas charts need as plain hex (a chart library does not read CSS variables): the candles, bars and baseline of the
 * Trade chart and the Technicals chart. Normal is the gain and loss tokens (deep enough to be a 3:1 graphic on a white chart); the colour-blind look is blue and wine, a deeper pair on a
 * light chart.
 */
export const DIRECTION: Record<"normal" | "cb", Record<Mode, { up: string; down: string }>> = {
  normal: { light: { up: THEME.light.gain, down: THEME.light.loss }, dark: { up: THEME.dark.gain, down: THEME.dark.loss } },
  cb: { light: { up: "#2F5FD0", down: "#7A0C3C" }, dark: { up: "#5AA3F8", down: "#FF7A93" } },
};

/**
 * The lines a chart draws over the candles (moving averages, bands, pivots, a compared symbol): six colours that stay apart from the candles and
 * from each other, in light, dark and the colour-blind look. They are mid-lightness on purpose, so one palette reads on the warm-white chart AND on
 * the charcoal one (3:1 or more on both: lib/theme-tokens.test.ts) and a line saved in a study keeps its meaning when the mode changes. Orange, violet,
 * teal, tan, orchid and magenta: no line is green like a gain or red like a loss, and none is blue or wine, so none is mistaken for the candles or the colour-blind pair.
 * They were found by a search over hue and lightness that required 3:1 on white, on charcoal and on the #2A2A32 card, a colour distance of 26 or more from every
 * candle colour in every look, and then the widest spread between the six, normally and under protanopia and deuteranopia (closest pair: 31 normally, 14 simulated).
 */
export const INDICATOR = ["#E66B19", "#AD33FF", "#338B99", "#C78457", "#CF6ECF", "#FF1FF0"] as const;
/** Which indicator colour each named line takes. */
export const CHART_LINES = {
  /** the 10 and 30 bar averages, the 20 bar exponential one, the bands, the custom line and the compared symbol (the Trade chart's drawn-in-SVG chart) */
  ma10: INDICATOR[3], ma30: INDICATOR[1], ema20: INDICATOR[0], bands: BRAND.grey, custom: INDICATOR[2], compare: INDICATOR[4],
  /** the Technicals chart's averages: 5, 20, 50 and 200 bars */
  avg5: INDICATOR[0], avg20: INDICATOR[2], avg50: INDICATOR[1], avg200: BRAND.grey,
  /** the volume bars, a pattern's mark, and a study's level line (reference lines): quiet greys, readable on both charts */
  volume: BRAND.grey, mark: BRAND.grey, level: BRAND.grey,
} as const;

/** The drawing tools' colours: what a person picks to draw in. Stored drawings keep the hex they were drawn in. */
export const DRAWING_COLORS = ["#E8590C", "#059669", "#E11D48", "#BB8300", "#8B5CF6", "#0891B2", "#7D7D8A", "#1E1E24"] as const;

/** The line colour of the payoff curve and other single-series charts (an SVG cannot use a ramp step that changes meaning with the mode, so it has its own). */
export const CHART_LINE: Record<Mode, string> = { light: "#C2410C", dark: "#FF8A4C" };

/** The few other hues used in small places (a sky or cyan highlight): hue and chroma, from which their dark ramps are made. */
export const OTHER_HUES: Record<string, { h: number; c: number }> = { violet: { h: 293, c: 0.17 }, sky: { h: 237, c: 0.13 }, cyan: { h: 215, c: 0.12 } };

/**
 * Tints of up and down laid over a table cell or a tile at a varying opacity (the markets heatmap, the payoff grids, the build-up bars). They are
 * colour channels ("r g b") so a screen writes rgb(var(--cell-up) / 0.3). "cell" is the grids' pair and "heat" the markets tiles' pair.
 */
export const HEAT: Record<Look, { cellUp: string; cellDown: string; heatUp: string; heatDown: string }> = {
  light: { cellUp: "16 185 129", cellDown: "244 63 94", heatUp: "52 211 153", heatDown: "248 113 113" },
  dark: { cellUp: "16 185 129", cellDown: "244 63 94", heatUp: "52 211 153", heatDown: "248 113 113" },
  cbLight: { cellUp: "47 95 208", cellDown: "122 12 60", heatUp: "47 95 208", heatDown: "122 12 60" },
  cbDark: { cellUp: "63 147 247", cellDown: "255 122 147", heatUp: "63 147 247", heatDown: "255 122 147" },
};

/**
 * The light palette as a region of it needs it (the chart's "always light" puts these back inside a dark page): the warm neutrals and the golden
 * ramp, and Tailwind's own emerald, rose, violet, sky and cyan (oklch, as Tailwind writes them).
 */
export const LIGHT_RAMPS: Record<string, Ramp> = {
  slate: LIGHT_SLATE,
  amber: LIGHT_AMBER,
  emerald: {
    50: "oklch(97.9% 0.021 166.113)", 100: "oklch(95% 0.052 163.051)", 200: "oklch(90.5% 0.093 164.15)", 300: "oklch(84.5% 0.143 164.978)", 400: "oklch(76.5% 0.177 163.223)", 500: "oklch(69.6% 0.17 162.48)",
    600: "oklch(59.6% 0.145 163.225)", 700: "oklch(50.8% 0.118 165.612)", 800: "oklch(43.2% 0.095 166.913)", 900: "oklch(37.8% 0.077 168.94)", 950: "oklch(26.2% 0.051 172.552)",
  },
  rose: {
    50: "oklch(96.9% 0.015 12.422)", 100: "oklch(94.1% 0.03 12.58)", 200: "oklch(89.2% 0.058 10.001)", 300: "oklch(81% 0.117 11.638)", 400: "oklch(71.2% 0.194 13.428)", 500: "oklch(64.5% 0.246 16.439)",
    600: "oklch(58.6% 0.253 17.585)", 700: "oklch(51.4% 0.222 16.935)", 800: "oklch(45.5% 0.188 13.697)", 900: "oklch(41% 0.159 10.272)", 950: "oklch(27.1% 0.105 12.094)",
  },
  violet: {
    50: "oklch(96.9% 0.016 293.756)", 100: "oklch(94.3% 0.029 294.588)", 200: "oklch(89.4% 0.057 293.283)", 300: "oklch(81.1% 0.111 293.571)", 400: "oklch(70.2% 0.183 293.541)", 500: "oklch(60.6% 0.25 292.717)",
    600: "oklch(54.1% 0.281 293.009)", 700: "oklch(49.1% 0.27 292.581)", 800: "oklch(43.2% 0.232 292.759)", 900: "oklch(38% 0.189 293.745)", 950: "oklch(28.3% 0.141 291.089)",
  },
  sky: {
    50: "oklch(97.7% 0.013 236.62)", 100: "oklch(95.1% 0.026 236.824)", 200: "oklch(90.1% 0.058 230.902)", 300: "oklch(82.8% 0.111 230.318)", 400: "oklch(74.6% 0.16 232.661)", 500: "oklch(68.5% 0.169 237.323)",
    600: "oklch(58.8% 0.158 241.966)", 700: "oklch(50% 0.134 242.749)", 800: "oklch(44.3% 0.11 240.79)", 900: "oklch(39.1% 0.09 240.876)", 950: "oklch(29.3% 0.066 243.157)",
  },
  cyan: {
    50: "oklch(98.4% 0.019 200.873)", 100: "oklch(95.6% 0.045 203.388)", 200: "oklch(91.7% 0.08 205.041)", 300: "oklch(86.5% 0.127 207.078)", 400: "oklch(78.9% 0.154 211.53)", 500: "oklch(71.5% 0.143 215.221)",
    600: "oklch(60.9% 0.126 221.723)", 700: "oklch(52% 0.105 223.128)", 800: "oklch(45% 0.085 224.283)", 900: "oklch(39.8% 0.07 227.392)", 950: "oklch(30.2% 0.056 229.695)",
  },
};
