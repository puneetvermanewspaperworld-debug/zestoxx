/**
 * Colour arithmetic for the themes: hex <-> OKLCH, WCAG contrast, and building a ramp of one hue. Pure: no DOM, no Tailwind.
 * OKLCH is used because its lightness is even across hues, so "the same step" of a ramp looks equally light in blue, green or red.
 */

export type Rgb = [number, number, number]; // 0..255

export const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);

export function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: Rgb): string {
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

const toLinear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** WCAG relative luminance of a #rrggbb colour. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/** WCAG contrast ratio between two #rrggbb colours (1 to 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The text colour (white or near-black) that reads best on a background. */
/** A #rrggbb colour as rgba(), for a chart library that takes no CSS variables (the fills under a line, a faded candle). */
export const withAlpha = (hex: string, a: number): string => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

export const readableOn = (bg: string): string => (contrast("#ffffff", bg) >= contrast("#0b1220", bg) ? "#ffffff" : "#0b1220");

export interface Oklch {
  l: number; // 0..1
  c: number; // chroma, 0 .. about 0.37
  h: number; // hue in degrees
}

export function hexToOklch(hex: string): Oklch {
  const [r, g, b] = hexToRgb(hex).map(toLinear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const c = Math.hypot(A, B);
  const h = c < 1e-4 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return { l: L, c, h };
}

function oklchToLinear({ l, c, h }: Oklch): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_, -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_, -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_];
}

const inGamut = (rgb: Rgb) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/** An OKLCH colour as #rrggbb; one that falls outside the screen's colours keeps its lightness and hue and loses chroma until it fits. */
export function oklchToHex(color: Oklch): string {
  let c = Math.max(0, color.c);
  let lin = oklchToLinear({ ...color, c });
  for (let i = 0; i < 40 && !inGamut(lin); i++) {
    c *= 0.93;
    lin = oklchToLinear({ ...color, c });
  }
  return rgbToHex(lin.map((v) => fromLinear(Math.max(0, Math.min(1, v)))) as Rgb);
}

/** The ramp's steps, as Tailwind names them. */
export const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
export type Step = (typeof STEPS)[number];
export type Ramp = Record<Step, string>;

/** "oklch(54.6% 0.245 262.881)" (as Tailwind writes its colours) as #rrggbb. */
export function oklchToHexFromString(s: string): string {
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s; // a colour already written as hex (the brand's own ramps) is itself
  const m = s.match(/^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/);
  if (!m) throw new Error(`not an oklch colour: ${s}`);
  return oklchToHex({ l: Number(m[1]) / 100, c: Number(m[2]), h: Number(m[3]) });
}
