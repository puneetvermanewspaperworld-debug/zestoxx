import { rsi, sma, type TBar } from "./indicators";

/**
 * The readings behind the "Indicators at a glance" counts, the average crossovers and the RSI zone. Every reading is worked out from CLOSED bars only (the
 * caller leaves out a bar still forming), and says in words what it saw. A reading that needs more bars than there are is `null`: it is not counted, and
 * the page shows '--' and how many bars it needs. Nothing here adds the readings up into one verdict: they are only counted.
 */
export type Dir = "up" | "flat" | "down";

/** two values within this share of each other (0.1 %) are called level */
export const FLAT_BAND = 0.001;
export const RSI_PERIOD = 14;
/** RSI at or above this leans up, at or below this leans down, in between is the middle */
export const RSI_UP = 55;
export const RSI_DOWN = 45;
export const RSI_HIGH = 70;
export const RSI_LOW = 30;
export const MOMENTUM_BARS = 10;

export interface Read {
  id: string;
  label: string;
  dir: Dir | null;
  /** what it saw, in words; or why there is nothing ("needs 200 bars, has 130") */
  detail: string;
}

const num = (n: number): string => n.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const need = (n: number, has: number): string => `needs ${n} bars, has ${has}`;

/** `a` against `b`: up when above by more than 0.1 %, down when below by more than that, otherwise level. */
export function compare(a: number, b: number): Dir {
  const d = (a - b) / b;
  return d > FLAT_BAND ? "up" : d < -FLAT_BAND ? "down" : "flat";
}

const POINTS: Record<Dir, string> = { up: "above", down: "below", flat: "level with" };

export interface RsiZone {
  id: "high" | "leaning-up" | "middle" | "leaning-down" | "low";
  text: string;
}

/** The zone of an RSI value, in plain words. */
export function rsiZone(v: number): RsiZone {
  if (v >= RSI_HIGH) return { id: "high", text: "70 or above: the price has risen fast" };
  if (v >= RSI_UP) return { id: "leaning-up", text: "55 to 70: leaning up" };
  if (v > RSI_DOWN) return { id: "middle", text: "45 to 55: the middle" };
  if (v > RSI_LOW) return { id: "leaning-down", text: "30 to 45: leaning down" };
  return { id: "low", text: "30 or below: the price has fallen fast" };
}

export interface MaState {
  fast: number | null;
  slow: number | null;
  /** the fast average against the slow one; null when either has too few bars */
  dir: Dir | null;
  text: string;
}

/** Where the `fastN`-bar average stands against the `slowN`-bar average of the closes. */
export function maState(closes: readonly number[], fastN: number, slowN: number): MaState {
  const f = sma(closes, fastN)[closes.length - 1] ?? null;
  const s = sma(closes, slowN)[closes.length - 1] ?? null;
  if (f === null || s === null) return { fast: f, slow: s, dir: null, text: `--  (${need(f === null ? fastN : slowN, closes.length)})` };
  const dir = compare(f, s);
  return { fast: f, slow: s, dir, text: `The ${fastN}-bar average (${num(f)}) is ${POINTS[dir]} the ${slowN}-bar average (${num(s)}).` };
}

export interface Counts {
  up: number;
  flat: number;
  down: number;
  /** readings with too few bars to work out */
  unavailable: number;
}

export function indicatorReads(closed: readonly TBar[]): { reads: Read[]; counts: Counts } {
  const closes = closed.map((b) => b.c);
  const n = closes.length;
  const last = n > 0 ? closes[n - 1] : null;
  const reads: Read[] = [];

  for (const len of [5, 20, 50, 200]) {
    const m = sma(closes, len)[n - 1] ?? null;
    if (m === null || last === null) reads.push({ id: `price-sma${len}`, label: `Price against the ${len}-bar average`, dir: null, detail: need(len, n) });
    else {
      const dir = compare(last, m);
      reads.push({ id: `price-sma${len}`, label: `Price against the ${len}-bar average`, dir, detail: `The close (${num(last)}) is ${POINTS[dir]} the ${len}-bar average (${num(m)}).` });
    }
  }
  for (const [f, s] of [[5, 20], [50, 200]]) {
    const st = maState(closes, f, s);
    reads.push({ id: `sma${f}-${s}`, label: `${f}-bar average against the ${s}-bar average`, dir: st.dir, detail: st.dir ? st.text : need(s, n) });
  }
  const r = rsi(closes, RSI_PERIOD)[n - 1] ?? null;
  if (r === null) reads.push({ id: "rsi", label: "RSI (14)", dir: null, detail: need(RSI_PERIOD + 1, n) });
  else reads.push({ id: "rsi", label: "RSI (14)", dir: r >= RSI_UP ? "up" : r <= RSI_DOWN ? "down" : "flat", detail: `RSI is ${r.toFixed(1)}: ${rsiZone(r).text}.` });
  if (n <= MOMENTUM_BARS || last === null) reads.push({ id: "momentum", label: `Change over ${MOMENTUM_BARS} bars`, dir: null, detail: need(MOMENTUM_BARS + 1, n) });
  else {
    const was = closes[n - 1 - MOMENTUM_BARS];
    const change = (last - was) / was;
    reads.push({
      id: "momentum",
      label: `Change over ${MOMENTUM_BARS} bars`,
      dir: change > FLAT_BAND ? "up" : change < -FLAT_BAND ? "down" : "flat",
      detail: `The close is ${(change * 100).toFixed(2)}% from the close ${MOMENTUM_BARS} bars ago (${num(was)}).`,
    });
  }

  const counts: Counts = { up: 0, flat: 0, down: 0, unavailable: 0 };
  for (const x of reads) {
    if (x.dir === null) counts.unavailable++;
    else counts[x.dir]++;
  }
  return { reads, counts };
}
