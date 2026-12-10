/**
 * The indicator arithmetic behind the Technicals page. Pure: numbers in, numbers out, no network, no clock, no chart. Every function returns an array
 * as long as its input, with `null` where there are too few bars to work the value out: a value is never guessed or padded.
 */

export interface TBar {
  /** the bar's start, ms since the epoch */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  /** traded quantity; 0 when the feed has none (an index) */
  v: number;
}

/** Simple moving average of `n` values: the mean of the latest `n`, from the n-th value on. */
export function sma(values: readonly number[], n: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (!Number.isInteger(n) || n < 1) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/**
 * Relative Strength Index with Wilder's smoothing. The first value, at index `n`, uses the plain average of the first `n` gains and losses; after that each
 * average is (previous × (n − 1) + latest) / n. 100 when there were no losses, 50 when the price did not move at all.
 */
export function rsi(closes: readonly number[], n = 14): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  if (!Number.isInteger(n) || n < 1 || closes.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= n;
  loss /= n;
  const at = (g: number, l: number): number => (g === 0 && l === 0 ? 50 : l === 0 ? 100 : 100 - 100 / (1 + g / l));
  out[n] = at(gain, loss);
  for (let i = n + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (n - 1) + (d > 0 ? d : 0)) / n;
    loss = (loss * (n - 1) + (d < 0 ? -d : 0)) / n;
    out[i] = at(gain, loss);
  }
  return out;
}

/**
 * Bollinger width: the distance between the bands (the average ± 2 standard deviations of the last `n` closes) as a fraction of the average, so it can be
 * compared from one time to another whatever the price. The standard deviation is the population one (divided by n).
 */
export function bandWidth(closes: readonly number[], n = 20, k = 2): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  if (!Number.isInteger(n) || n < 2) return out;
  for (let i = n - 1; i < closes.length; i++) {
    let sum = 0;
    for (let j = i - n + 1; j <= i; j++) sum += closes[j];
    const mean = sum / n;
    if (!(mean > 0)) continue;
    let sq = 0;
    for (let j = i - n + 1; j <= i; j++) sq += (closes[j] - mean) ** 2;
    out[i] = (2 * k * Math.sqrt(sq / n)) / mean;
  }
  return out;
}

/** The share of `window` (0 to 100) that is at or below `value`: 20 means the value is among the lowest fifth. */
export function percentRankAtOrBelow(window: readonly number[], value: number): number {
  if (window.length === 0) return Number.NaN;
  let n = 0;
  for (const x of window) if (x <= value) n++;
  return (100 * n) / window.length;
}

/** The highest high and the lowest low of `bars`; null for none. */
export function highLow(bars: readonly TBar[]): { high: number; low: number } | null {
  if (bars.length === 0) return null;
  let high = -Infinity;
  let low = Infinity;
  for (const b of bars) {
    if (b.h > high) high = b.h;
    if (b.l < low) low = b.l;
  }
  return { high, low };
}

/** The mean of the volumes of `bars`, or null when there is no volume to speak of (an index: the feed sends none). */
export function meanVolume(bars: readonly TBar[]): number | null {
  if (bars.length === 0) return null;
  let sum = 0;
  for (const b of bars) {
    if (!(b.v > 0)) return null; // one bar without a volume and the average is not an average of what was traded
    sum += b.v;
  }
  return sum / bars.length;
}

/** Whether the bars carry volume: most of the latest 20 do. An index has none. */
export function hasVolume(bars: readonly TBar[]): boolean {
  const last = bars.slice(-20);
  return last.length > 0 && last.filter((b) => b.v > 0).length >= Math.ceil(last.length / 2);
}

/** Least-squares quadratic through `y` at x = 0 … n−1: y ≈ a·x′² + b·x′ + c, with x′ = x − (n − 1) / 2. Also the fit's R², and the vertex's position in bars. */
export function quadraticFit(y: readonly number[]): { a: number; b: number; c: number; r2: number; vertex: number } | null {
  const n = y.length;
  if (n < 5) return null;
  const mid = (n - 1) / 2;
  let s2 = 0;
  let s4 = 0;
  let sy = 0;
  let sxy = 0;
  let sx2y = 0;
  for (let i = 0; i < n; i++) {
    const x = i - mid;
    s2 += x * x;
    s4 += x ** 4;
    sy += y[i];
    sxy += x * y[i];
    sx2y += x * x * y[i];
  }
  // x′ is centred, so its odd sums are zero and the normal equations split: b alone, and a with c
  const b = sxy / s2;
  const det = s4 * n - s2 * s2;
  if (det === 0) return null;
  const a = (sx2y * n - s2 * sy) / det;
  const c = (s4 * sy - s2 * sx2y) / det;
  const mean = sy / n;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const x = i - mid;
    ssTot += (y[i] - mean) ** 2;
    ssRes += (y[i] - (a * x * x + b * x + c)) ** 2;
  }
  const r2 = ssTot === 0 ? 0 : 1 - ssRes / ssTot;
  return { a, b, c, r2, vertex: a === 0 ? Number.NaN : mid - b / (2 * a) };
}
