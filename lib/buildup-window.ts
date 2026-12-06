import type { ChainRow, OptionLeg } from "./options";

/**
 * Buildup over a chosen intraday window, from per-minute option candles.
 *
 * Each 1-minute bar carries the contract's close and its open interest at that minute, so
 * the premium change and OI change between any two times fall straight out of two bars.
 * The result is expressed as synthetic `OptionLeg`s (`prevClose`/`prevOi` = the state at the
 * window start, `ltp`/`oi` = the state at the end), which lets the existing classifier,
 * breakdown and heatmap run unchanged on a window instead of "since previous close".
 *
 * Times are minutes after midnight IST. A bar starting at minute `m` covers [m, m+1).
 */

export interface MinuteBar {
  /** YYYY-MM-DD (IST) */
  date: string;
  /** start of the bar, minutes after midnight IST */
  m: number;
  o: number;
  c: number;
  v: number;
  /** open interest at the bar's close */
  oi: number;
}

export const SESSION_OPEN = 9 * 60 + 15;
export const SESSION_CLOSE = 15 * 60 + 30;

export const toHHMM = (min: number): string =>
  `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** "09:45" → 585, or null if it isn't a valid HH:MM. */
export function fromHHMM(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  return h < 24 && mm < 60 ? h * 60 + mm : null;
}

/** Parse Upstox's "2026-10-29T15:39:00+05:30" candle stamp (already IST wall-clock). */
export function barTime(stamp: string): { date: string; m: number } | null {
  const d = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(stamp);
  return d ? { date: d[1], m: Number(d[2]) * 60 + Number(d[3]) } : null;
}

export interface WindowQuery {
  /** "the last N minutes of the session so far" */
  back?: number;
  from?: number;
  to?: number;
}

/**
 * Concrete [from, to) in minutes for a query, clamped to the span the session's bars cover (`first` is the first bar's minute, `last` the minute
 * after the last bar). Null when the query is empty or inverted.
 */
export function resolveSpan(first: number, last: number, q: WindowQuery): { from: number; to: number } | null {
  let from: number;
  let to: number;
  if (q.back != null) {
    if (!(q.back >= 1)) return null;
    to = last;
    from = Math.max(first, to - Math.floor(q.back));
  } else {
    if (q.from == null || q.to == null) return null;
    from = Math.max(first, q.from);
    to = Math.min(last, q.to);
  }
  return from < to ? { from, to } : null;
}

/** The same from bars sorted ascending; null when there are none. */
export function resolveWindow(bars: MinuteBar[], q: WindowQuery): { from: number; to: number } | null {
  if (bars.length === 0) return null;
  return resolveSpan(bars[0].m, bars[bars.length - 1].m + 1, q);
}

/**
 * The contract's state over [from, to) as a synthetic leg, or null if it has no bar by `to`.
 *
 * Baseline at `from` is the last bar completed by then; for a window that starts before the
 * first bar it is that first bar's open price and its OI (the OI change during the opening
 * minute is therefore not counted). `volume` is what traded inside the window — a contract
 * that didn't trade in it isn't classified.
 */
export function legInWindow(bars: MinuteBar[], from: number, to: number): OptionLeg | null {
  let end = -1;
  let start = -1;
  let volume = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (b.m + 1 <= to) end = i;
    if (b.m + 1 <= from) start = i;
    if (b.m >= from && b.m + 1 <= to) volume += b.v;
  }
  if (end < 0) return null;
  const baseline = start >= 0 ? { price: bars[start].c, oi: bars[start].oi } : { price: bars[0].o, oi: bars[0].oi };
  return {
    ltp: bars[end].c,
    prevClose: baseline.price,
    oi: bars[end].oi,
    prevOi: baseline.oi,
    volume,
    iv: 0,
  };
}

/* ---------------------------------------------------------------- shapes ---- */

export interface BuildupWindowData {
  source: "live";
  /** the trading day these bars belong to */
  date: string;
  /** true when the day is still in progress (bars up to "now") */
  liveSession: boolean;
  /** first and last minute the bars cover */
  firstMin: number;
  lastMin: number;
  /** the window actually used */
  from: number;
  to: number;
  /** strikes classified over the window (a band around the money, not the whole chain) */
  rows: ChainRow[];
  /** true if Upstox throttled us mid-way and only the strikes nearest the money are included */
  partial: boolean;
}

export type BuildupWindowResponse = BuildupWindowData | { source: "unavailable"; reason: string };

/* ------------------------------------------------- a whole session's bars ---- */

/**
 * One contract's bars for the session, as parallel arrays (about a third of the size of one object per bar, and they compress well): `t` is each bar's
 * start minute, the first absolute and the rest as the gap from the one before (mostly 1); `c`, `v` and `oi` are the close, the volume and the open
 * interest; `o0` is the first bar's open (the baseline for a window that starts before it). Only the first bar's open is kept: nothing else reads one.
 */
export interface PackedBars {
  o0: number;
  t: number[];
  c: number[];
  v: number[];
  oi: number[];
}

/** Null for a contract with no bars. `bars` must be sorted ascending. */
export function packBars(bars: MinuteBar[]): PackedBars | null {
  if (bars.length === 0) return null;
  return {
    o0: bars[0].o,
    t: bars.map((b, i) => (i === 0 ? b.m : b.m - bars[i - 1].m)),
    c: bars.map((b) => b.c),
    v: bars.map((b) => b.v),
    oi: bars.map((b) => b.oi),
  };
}

export function unpackBars(p: PackedBars, date: string): MinuteBar[] {
  const out: MinuteBar[] = [];
  let m = 0;
  for (let i = 0; i < p.t.length; i++) {
    m += p.t[i];
    out.push({ date, m, o: i === 0 ? p.o0 : p.c[i], c: p.c[i], v: p.v[i], oi: p.oi[i] });
  }
  return out;
}

/**
 * Everything the Buildup page needs to compute any window in the browser: the whole session's per-minute bars for the strikes around the money.
 * Answered once by /api/buildup-bars and cached (by the CDN and by the page), so choosing a window is arithmetic, not a request.
 */
export interface BuildupBarsData {
  source: "live";
  /** the trading day these bars belong to */
  date: string;
  /** true when the day is still in progress (bars up to "now") */
  liveSession: boolean;
  /** first and last minute the bars cover (from the contract nearest the money) */
  firstMin: number;
  lastMin: number;
  /** when the server assembled this, ISO */
  asOf: string;
  /** true if Upstox throttled us mid-way and only the strikes nearest the money have bars */
  partial: boolean;
  /** the band of strikes around the money, lowest strike first; a side with no bars is null */
  strikes: { strike: number; call: PackedBars | null; put: PackedBars | null }[];
}

export type BuildupBarsResponse = BuildupBarsData | { source: "unavailable"; reason: string };

const EMPTY_LEG: OptionLeg = { ltp: 0, prevClose: 0, oi: 0, prevOi: 0, volume: 0, iv: 0 };
const unpacked = new WeakMap<PackedBars, MinuteBar[]>();

/**
 * The buildup window for a query, computed from a session's bars: the same strikes as synthetic legs that /api/buildup-window answers with.
 * Null when the window is empty. Cheap (a pass over each contract's bars), so it can run on every change of the window.
 */
export function windowFromBars(data: BuildupBarsData, q: WindowQuery): BuildupWindowData | null {
  const span = resolveSpan(data.firstMin, data.lastMin, q);
  if (!span) return null;
  const leg = (p: PackedBars | null): OptionLeg => {
    if (!p) return EMPTY_LEG;
    let bars = unpacked.get(p);
    if (!bars) unpacked.set(p, (bars = unpackBars(p, data.date)));
    return legInWindow(bars, span.from, span.to) ?? EMPTY_LEG;
  };
  return {
    source: "live",
    date: data.date,
    liveSession: data.liveSession,
    firstMin: data.firstMin,
    lastMin: data.lastMin,
    from: span.from,
    to: span.to,
    rows: data.strikes.map((s) => ({ strike: s.strike, call: leg(s.call), put: leg(s.put) })),
    partial: data.partial,
  };
}
