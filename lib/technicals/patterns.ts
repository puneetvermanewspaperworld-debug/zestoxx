import { quadraticFit, type TBar } from "./indicators";

/**
 * Candle shapes, by this app's own definitions (written out in `how`, which the page shows when an event is tapped). They describe how a bar or a few bars
 * looked; they say nothing about what comes next, and every name here is a "possible" one. Pure.
 */
export type PatternKind = "doji" | "hammer" | "engulfing-up" | "engulfing-down" | "rounding-bottom";

export interface PatternHit {
  kind: PatternKind;
  /** the index of the bar that completes the pattern */
  index: number;
  how: string;
}

const px = (n: number): string => n.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });

/** the doji's body may be at most this share of the bar's range */
export const DOJI_BODY = 0.1;
/** the hammer's lower shadow is at least this many bodies long, its upper shadow at most this share of the range, and its body at most this share of the range */
export const HAMMER_LOWER_BODIES = 2;
export const HAMMER_UPPER_SHARE = 0.25;
export const HAMMER_BODY_SHARE = 0.35;
/** a hammer needs the five bars before it to have fallen */
export const HAMMER_LOOKBACK = 5;
/** the rounding bottom is looked for in this many bars */
export const ROUND_WINDOW = 30;
/** its fit must explain at least this share of the movement, bottom out in the middle half of the window, and be this deep (share of the bottom's price) */
export const ROUND_R2 = 0.7;
export const ROUND_DEPTH = 0.015;

const body = (b: TBar): number => Math.abs(b.c - b.o);
const range = (b: TBar): number => b.h - b.l;

/** A bar whose open and close are nearly the same: the body is at most a tenth of the range. Not a hammer (a hammer is its own shape). */
export function isDoji(b: TBar): boolean {
  return range(b) > 0 && body(b) <= DOJI_BODY * range(b);
}

/**
 * A small body at the top of the bar with a long lower shadow, after a fall: the lower shadow at least twice the body, the upper shadow at most a quarter
 * of the range, the body at most 35 % of the range, and the close five bars earlier above the close just before the bar.
 */
export function isHammer(bars: readonly TBar[], i: number): boolean {
  const b = bars[i];
  if (!b || i < HAMMER_LOOKBACK + 1 || !(range(b) > 0)) return false;
  const lower = Math.min(b.o, b.c) - b.l;
  const upper = b.h - Math.max(b.o, b.c);
  if (!(lower >= HAMMER_LOWER_BODIES * Math.max(body(b), range(b) * 0.001))) return false;
  if (upper > HAMMER_UPPER_SHARE * range(b)) return false;
  if (body(b) > HAMMER_BODY_SHARE * range(b)) return false;
  return bars[i - 1].c < bars[i - 1 - HAMMER_LOOKBACK].c;
}

/** A bar whose body covers the whole body of the bar before it, the two of opposite colours (a fall then a rise: "up"; a rise then a fall: "down"). */
export function engulfing(bars: readonly TBar[], i: number): "up" | "down" | null {
  if (i < 1) return null;
  const a = bars[i - 1];
  const b = bars[i];
  if (body(a) === 0 || body(b) <= body(a)) return null;
  if (a.c < a.o && b.c > b.o && b.o <= a.c && b.c >= a.o) return "up";
  if (a.c > a.o && b.c < b.o && b.o >= a.c && b.c <= a.o) return "down";
  return null;
}

/**
 * A rounding bottom: over the last 30 closes a downward-then-upward curve. The closes are fitted with a parabola (least squares); it counts when the curve
 * opens upward, its lowest point is in the middle half of the 30 bars, it explains at least 70 % of the movement (R²) and the ends sit at least 1.5 %
 * above the bottom.
 */
export function roundingBottom(bars: readonly TBar[], end: number): { depth: number; r2: number } | null {
  if (end + 1 < ROUND_WINDOW) return null;
  const closes = bars.slice(end + 1 - ROUND_WINDOW, end + 1).map((b) => b.c);
  const fit = quadraticFit(closes);
  if (!fit || !(fit.a > 0) || fit.r2 < ROUND_R2) return null;
  const quarter = ROUND_WINDOW / 4;
  if (!(fit.vertex >= quarter && fit.vertex <= ROUND_WINDOW - 1 - quarter)) return null;
  const mid = (ROUND_WINDOW - 1) / 2;
  const bottom = fit.c - (fit.b * fit.b) / (4 * fit.a); // the curve's lowest value
  const ends = fit.a * mid * mid + fit.c; // the curve at either end of the window (the linear term cancels)
  if (!(bottom > 0) || (ends - bottom) / bottom < ROUND_DEPTH) return null;
  return { depth: (ends - bottom) / bottom, r2: fit.r2 };
}

/** Every pattern in `bars[from..]` (closed bars only: the caller leaves out the one in progress). A rounding bottom is reported once, not on each bar that still fits. */
export function findPatterns(bars: readonly TBar[], from = 0): PatternHit[] {
  const hits: PatternHit[] = [];
  let lastRound = -Infinity;
  for (let i = Math.max(from, 0); i < bars.length; i++) {
    const b = bars[i];
    if (isHammer(bars, i)) {
      hits.push({
        kind: "hammer",
        index: i,
        how: `A small body (open ${px(b.o)}, close ${px(b.c)}) near the top of the bar with a long lower shadow (low ${px(b.l)}), after the closes of the five bars before it had fallen. The lower shadow is at least twice the body, the upper shadow at most a quarter of the range.`,
      });
    } else if (isDoji(b)) {
      hits.push({
        kind: "doji",
        index: i,
        how: `The open (${px(b.o)}) and the close (${px(b.c)}) are almost the same: the body is at most a tenth of the bar's range (${px(b.l)} to ${px(b.h)}).`,
      });
    }
    const e = engulfing(bars, i);
    if (e) {
      const a = bars[i - 1];
      hits.push({
        kind: e === "up" ? "engulfing-up" : "engulfing-down",
        index: i,
        how:
          e === "up"
            ? `A falling bar (open ${px(a.o)}, close ${px(a.c)}) was followed by a rising bar (open ${px(b.o)}, close ${px(b.c)}) whose body covers all of the one before.`
            : `A rising bar (open ${px(a.o)}, close ${px(a.c)}) was followed by a falling bar (open ${px(b.o)}, close ${px(b.c)}) whose body covers all of the one before.`,
      });
    }
    const r = i - lastRound >= ROUND_WINDOW / 2 ? roundingBottom(bars, i) : null;
    if (r) {
      lastRound = i;
      hits.push({
        kind: "rounding-bottom",
        index: i,
        how: `The last ${ROUND_WINDOW} closes follow a curve that falls and then rises (a parabola fitted to them explains ${Math.round(r.r2 * 100)}% of their movement), with its low in the middle of the window and the ends ${(r.depth * 100).toFixed(1)}% above it.`,
      });
    }
  }
  return hits;
}
