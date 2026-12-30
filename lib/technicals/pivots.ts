import type { TBar } from "./indicators";

/**
 * Classic pivot levels: seven price levels worked out from the previous period's high, low and close. Pure.
 *
 *   P  = (high + low + close) / 3
 *   R1 = 2P − low        S1 = 2P − high
 *   R2 = P + (high − low)  S2 = P − (high − low)
 *   R3 = high + 2(P − low)  S3 = low − 2(high − P)
 */
export interface Pivots {
  p: number;
  r1: number;
  r2: number;
  r3: number;
  s1: number;
  s2: number;
  s3: number;
}

export function classicPivots(high: number, low: number, close: number): Pivots | null {
  if (![high, low, close].every((x) => Number.isFinite(x) && x > 0) || high < low) return null;
  const p = (high + low + close) / 3;
  return {
    p,
    r1: 2 * p - low,
    s1: 2 * p - high,
    r2: p + (high - low),
    s2: p - (high - low),
    r3: high + 2 * (p - low),
    s3: low - 2 * (high - p),
  };
}

export type PivotName = "S3" | "S2" | "S1" | "P" | "R1" | "R2" | "R3";
/** the levels from the lowest to the highest */
export const PIVOT_ORDER: PivotName[] = ["S3", "S2", "S1", "P", "R1", "R2", "R3"];
export const pivotValue = (v: Pivots, name: PivotName): number => v[name.toLowerCase() as keyof Pivots];

/** The Indian calendar date ("2026-11-12") of a time. */
export const istDay = (ms: number): string => new Date(ms + 19_800_000).toISOString().slice(0, 10);

export interface Period {
  /** the Indian calendar date of the period */
  date: string;
  high: number;
  low: number;
  close: number;
}

/** The bars grouped by Indian calendar day, oldest first: for a daily bar each is a day of its own. */
export function sessionsOf(bars: readonly TBar[]): { date: string; bars: TBar[] }[] {
  const out: { date: string; bars: TBar[] }[] = [];
  for (const b of bars) {
    const date = istDay(b.t);
    const last = out[out.length - 1];
    if (last && last.date === date) last.bars.push(b);
    else out.push({ date, bars: [b] });
  }
  return out;
}

/**
 * The day before the latest one in the bars: its highest high, lowest low and last close. For daily bars that is the bar before the last. Null when the bars
 * hold only one day (there is no previous period to work from).
 */
export function previousPeriod(bars: readonly TBar[]): Period | null {
  const days = sessionsOf(bars);
  if (days.length < 2) return null;
  const prev = days[days.length - 2];
  let high = -Infinity;
  let low = Infinity;
  for (const b of prev.bars) {
    if (b.h > high) high = b.h;
    if (b.l < low) low = b.l;
  }
  return { date: prev.date, high, low, close: prev.bars[prev.bars.length - 1].c };
}

/** One day's highest high, lowest low and last close. */
export function periodOfDay(d: { date: string; bars: readonly TBar[] }): Period {
  let high = -Infinity;
  let low = Infinity;
  for (const b of d.bars) {
    if (b.h > high) high = b.h;
    if (b.l < low) low = b.l;
  }
  return { date: d.date, high, low, close: d.bars[d.bars.length - 1].c };
}

/**
 * The newest whole day in the bars that is BEFORE the given Indian date (today, while the market is open). Unlike previousPeriod this does not assume the newest
 * candle is today's: before today's daily candle has arrived, the newest candle is yesterday's and is the one to use. Null when no day is before `date`.
 */
export function periodBefore(bars: readonly TBar[], date: string): Period | null {
  const days = sessionsOf(bars).filter((d) => d.date < date);
  const d = days[days.length - 1];
  return d ? periodOfDay(d) : null;
}

/** The latest day in the bars, whole: its highest high, lowest low and last close. Null for no bars. */
export function lastPeriod(bars: readonly TBar[]): Period | null {
  const days = sessionsOf(bars);
  const d = days[days.length - 1];
  if (!d) return null;
  let high = -Infinity;
  let low = Infinity;
  for (const b of d.bars) {
    if (b.h > high) high = b.h;
    if (b.l < low) low = b.l;
  }
  return { date: d.date, high, low, close: d.bars[d.bars.length - 1].c };
}
