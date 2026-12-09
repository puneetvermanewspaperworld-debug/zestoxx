import { bandWidth, hasVolume, highLow, meanVolume, percentRankAtOrBelow, rsi, sma, type TBar } from "./indicators";
import { PIVOT_ORDER, pivotValue, type PivotName, type Pivots } from "./pivots";
import { findPatterns } from "./patterns";
import { RSI_HIGH, RSI_LOW, RSI_PERIOD } from "./reads";

/**
 * Breakouts, the squeeze and the dated events. Everything is worked out from CLOSED bars (the caller leaves out a bar still forming), and every event says
 * in `how` exactly what was seen, with the numbers. Pure.
 */
export const BREAKOUT_BARS = 20;
export const BAND_PERIOD = 20;
export const SQUEEZE_WINDOW = 100;
/** the band width is "narrow" when it is among the lowest 20 % of the last 100 bars, "wide" among the highest 20 % */
export const SQUEEZE_RANK = 20;
/** a retest is looked for in the ten bars after a breakout, within a tenth of a per cent of the broken level */
export const RETEST_BARS = 10;
export const RETEST_TOL = 0.001;
export const MAX_EVENTS = 200;

const px = (n: number): string => n.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });

/* ---------------------------------------------------------------- breakouts ---- */

export interface Retest {
  /** the bar that came back to the broken level */
  index: number;
  /** held: closed on the right side of the level again; otherwise it closed back through it */
  held: boolean;
  text: string;
}

export interface Breakout {
  index: number;
  dir: "up" | "down";
  /** the prior-20-bar high (up) or low (down) the bar closed beyond */
  level: number;
  close: number;
  /** this bar's volume over the mean of the 20 before it; null when there is no volume to compare */
  volumeRatio: number | null;
  retest: Retest | null;
}

const volumeText = (ratio: number | null): string =>
  ratio === null ? "Volume is not available for this symbol." : `Volume was ${ratio.toFixed(2)} times the average of those 20 bars.`;

function retestOf(bars: readonly TBar[], j: number, dir: "up" | "down", level: number): Retest | null {
  for (let k = j + 1; k < bars.length && k <= j + RETEST_BARS; k++) {
    const b = bars[k];
    const touched = dir === "up" ? b.l <= level * (1 + RETEST_TOL) : b.h >= level * (1 - RETEST_TOL);
    if (!touched) continue;
    const held = dir === "up" ? b.c >= level * (1 - RETEST_TOL) : b.c <= level * (1 + RETEST_TOL);
    return {
      index: k,
      held,
      text: held
        ? `Possible retest: a later bar came back to the broken level (${px(level)}) and closed ${dir === "up" ? "above" : "below"} it.`
        : `A later bar came back to the broken level (${px(level)}) and closed back ${dir === "up" ? "below" : "above"} it.`,
    };
  }
  return null;
}

/** Every bar that CLOSED above the highest high, or below the lowest low, of the 20 bars before it. */
export function findBreakouts(closed: readonly TBar[]): Breakout[] {
  const out: Breakout[] = [];
  for (let i = BREAKOUT_BARS; i < closed.length; i++) {
    const prior = closed.slice(i - BREAKOUT_BARS, i);
    const hl = highLow(prior);
    if (!hl) continue;
    const b = closed[i];
    const dir = b.c > hl.high ? "up" : b.c < hl.low ? "down" : null;
    if (!dir) continue;
    const mean = meanVolume(prior);
    const level = dir === "up" ? hl.high : hl.low;
    out.push({ index: i, dir, level, close: b.c, volumeRatio: mean !== null && b.v > 0 ? b.v / mean : null, retest: retestOf(closed, i, dir, level) });
  }
  return out;
}

export interface BreakoutWatch {
  /** false when there are fewer than 20 closed bars */
  enough: boolean;
  bars: number;
  high: number | null;
  low: number | null;
  /** distance of the price from the 20-bar high / low, per cent of the price (positive: the price is below the high / above the low) */
  toHigh: number | null;
  toLow: number | null;
  /** the price is beyond a level now, with the bar still forming: not a close, so not a breakout yet */
  formingBeyond: "up" | "down" | null;
  volumeAvailable: boolean;
  /** the latest breakout, when it is within the last 20 bars */
  recent: Breakout | null;
}

export function breakoutWatch(closed: readonly TBar[], price: number | null, forming: boolean): BreakoutWatch {
  const hl = closed.length >= BREAKOUT_BARS ? highLow(closed.slice(-BREAKOUT_BARS)) : null;
  const all = findBreakouts(closed);
  const last = all[all.length - 1];
  return {
    enough: hl !== null,
    bars: closed.length,
    high: hl?.high ?? null,
    low: hl?.low ?? null,
    toHigh: hl && price ? ((hl.high - price) / price) * 100 : null,
    toLow: hl && price ? ((price - hl.low) / price) * 100 : null,
    formingBeyond: hl && forming && price ? (price > hl.high ? "up" : price < hl.low ? "down" : null) : null,
    volumeAvailable: hasVolume(closed),
    recent: last && last.index >= closed.length - BREAKOUT_BARS ? last : null,
  };
}

/* ----------------------------------------------------------------- squeeze ---- */

export interface Squeeze {
  /** the band width now, as a share of the average (0.05 is 5 %); null with too few bars */
  width: number | null;
  /** where it stands among the last 100 widths: 20 means among the lowest fifth */
  rank: number | null;
  state: "narrow" | "normal" | "wide" | null;
  bars: number;
  needed: number;
}

const squeezeNeeded = BAND_PERIOD + SQUEEZE_WINDOW - 1;

function squeezeAt(widths: readonly (number | null)[], i: number): { width: number; rank: number } | null {
  if (i < SQUEEZE_WINDOW - 1) return null;
  const window = widths.slice(i - SQUEEZE_WINDOW + 1, i + 1);
  if (window.some((x) => x === null)) return null;
  const w = widths[i] as number;
  return { width: w, rank: percentRankAtOrBelow(window as number[], w) };
}

export function squeezeState(closed: readonly TBar[]): Squeeze {
  const widths = bandWidth(closed.map((b) => b.c), BAND_PERIOD);
  const s = squeezeAt(widths, closed.length - 1);
  if (!s) return { width: null, rank: null, state: null, bars: closed.length, needed: squeezeNeeded };
  return { width: s.width, rank: s.rank, state: s.rank <= SQUEEZE_RANK ? "narrow" : s.rank >= 100 - SQUEEZE_RANK ? "wide" : "normal", bars: closed.length, needed: squeezeNeeded };
}

/* ------------------------------------------------------------------ events ---- */

export type EventGroup = "breakout" | "range" | "averages" | "rsi" | "candle" | "pivot";

export interface TEvent {
  id: string;
  group: EventGroup;
  kind: string;
  dir: "up" | "down" | "neutral";
  /** the bar (index into the bars) the event belongs to */
  index: number;
  t: number;
  title: string;
  /** how it was detected, in plain words, with the numbers */
  how: string;
}

export interface EventContext {
  /** the classic pivots and the index of the first bar of the latest day, for the crossings; omit for none */
  pivots?: { levels: Pivots; date: string; from: number } | null;
}

const PATTERN_TITLE: Record<string, [string, TEvent["dir"]]> = {
  doji: ["Possible doji", "neutral"],
  hammer: ["Possible hammer", "up"],
  "engulfing-up": ["Possible engulfing bar, rising", "up"],
  "engulfing-down": ["Possible engulfing bar, falling", "down"],
  "rounding-bottom": ["Possible rounding bottom", "up"],
};

export function buildEvents(closed: readonly TBar[], ctx: EventContext = {}): TEvent[] {
  const ev: TEvent[] = [];
  const closes = closed.map((b) => b.c);
  const push = (e: Omit<TEvent, "t" | "id">) => ev.push({ ...e, id: `${e.group}-${e.kind}-${e.index}`, t: closed[e.index].t });

  for (const b of findBreakouts(closed)) {
    const up = b.dir === "up";
    push({
      group: "breakout",
      kind: up ? "breakout-up" : "breakout-down",
      dir: b.dir,
      index: b.index,
      title: up ? "Possible breakout above the 20-bar high" : "Possible breakout below the 20-bar low",
      how: `The bar closed at ${px(b.close)}, ${up ? "above the highest high" : "below the lowest low"} (${px(b.level)}) of the 20 bars before it. A breakout is counted only when a bar closes beyond that level, not when it only trades through it. ${volumeText(b.volumeRatio)}${b.retest ? ` ${b.retest.text}` : ""}`,
    });
  }

  const widths = bandWidth(closes, BAND_PERIOD);
  let inside = false;
  for (let i = 0; i < closed.length; i++) {
    const s = squeezeAt(widths, i);
    if (!s) continue;
    const narrow = s.rank <= SQUEEZE_RANK;
    if (narrow && !inside) {
      push({
        group: "range",
        kind: "consolidation",
        dir: "neutral",
        index: i,
        title: "Possible consolidation: the range narrowed",
        how: `The Bollinger width (the distance between bands drawn 2 standard deviations either side of the 20-bar average, as a share of that average) fell to ${(s.width * 100).toFixed(2)}%, among the lowest 20% of the last 100 bars. Narrow ranges sometimes come before bigger moves, in either direction.`,
      });
    }
    inside = narrow;
  }

  for (const [f, sl] of [[5, 20], [50, 200]]) {
    const fast = sma(closes, f);
    const slow = sma(closes, sl);
    for (let i = 1; i < closed.length; i++) {
      const [a0, b0, a1, b1] = [fast[i - 1], slow[i - 1], fast[i], slow[i]];
      if (a0 === null || b0 === null || a1 === null || b1 === null) continue;
      const up = a0 <= b0 && a1 > b1;
      const down = a0 >= b0 && a1 < b1;
      if (!up && !down) continue;
      push({
        group: "averages",
        kind: `cross-${f}-${sl}-${up ? "up" : "down"}`,
        dir: up ? "up" : "down",
        index: i,
        title: `Possible shift: the ${f}-bar average moved ${up ? "above" : "below"} the ${sl}-bar average`,
        how: `On the bar before, the ${f}-bar average (${px(a0)}) was ${up ? "at or below" : "at or above"} the ${sl}-bar average (${px(b0)}); on this bar it is ${up ? "above" : "below"} it (${px(a1)} against ${px(b1)}). Averages lag the price: this describes what has already happened.`,
      });
    }
  }

  const r = rsi(closes, RSI_PERIOD);
  for (let i = RSI_PERIOD + 1; i < closed.length; i++) {
    const [p, c] = [r[i - 1], r[i]];
    if (p === null || c === null) continue;
    if (p < RSI_HIGH && c >= RSI_HIGH) {
      push({ group: "rsi", kind: "rsi-high", dir: "neutral", index: i, title: "Possible stretched rise: RSI reached 70 or above", how: `RSI (14) went from ${p.toFixed(1)} to ${c.toFixed(1)} on this bar. At 70 or above the price has risen fast over the last 14 bars; it can stay there for a while.` });
    } else if (p > RSI_LOW && c <= RSI_LOW) {
      push({ group: "rsi", kind: "rsi-low", dir: "neutral", index: i, title: "Possible stretched fall: RSI reached 30 or below", how: `RSI (14) went from ${p.toFixed(1)} to ${c.toFixed(1)} on this bar. At 30 or below the price has fallen fast over the last 14 bars; it can stay there for a while.` });
    }
  }

  for (const h of findPatterns(closed)) {
    const [title, dir] = PATTERN_TITLE[h.kind];
    push({ group: "candle", kind: h.kind, dir, index: h.index, title, how: h.how });
  }

  const pv = ctx.pivots;
  if (pv) {
    for (let i = Math.max(1, pv.from); i < closed.length; i++) {
      const [a, b] = [closed[i - 1].c, closed[i].c];
      for (const name of PIVOT_ORDER as PivotName[]) {
        const lv = pivotValue(pv.levels, name);
        const up = a < lv && b >= lv;
        const down = a > lv && b <= lv;
        if (!up && !down) continue;
        push({
          group: "pivot",
          kind: `pivot-${name}-${up ? "up" : "down"}`,
          dir: up ? "up" : "down",
          index: i,
          title: `Price closed ${up ? "above" : "below"} ${name === "P" ? "the pivot" : name}`,
          how: `The close went from ${px(a)} to ${px(b)}, through ${name === "P" ? "the pivot" : name} (${px(lv)}). The levels are classic pivots worked out from the high, low and close of ${pv.date}.`,
        });
      }
    }
  }

  return ev.sort((x, y) => y.index - x.index || x.id.localeCompare(y.id)).slice(0, MAX_EVENTS);
}
