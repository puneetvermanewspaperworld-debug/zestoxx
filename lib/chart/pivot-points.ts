import { fmtDay } from "../technicals/freshness";
import type { Candle } from "../types";

/**
 * Pivot points on the Trade chart: seven price levels (a pivot PP, three resistances R1 to R3 and three supports S1 to S3) worked out from the HIGH, LOW and CLOSE of the
 * previous finished session, week or month. Pure: no chart library, no DOM, no clock of its own (the caller says what time it is). Three ways to work them out:
 *
 *   Classic    PP = (H + L + C) / 3; R1 = 2 PP - L; S1 = 2 PP - H; R2 = PP + (H - L); S2 = PP - (H - L); R3 = R1 + (H - L); S3 = S1 - (H - L)
 *   Fibonacci  PP = (H + L + C) / 3; R1, R2, R3 = PP + 0.382, 0.618, 1.000 x (H - L); S1, S2, S3 = PP - the same
 *   Camarilla  PP = (H + L + C) / 3; R1, R2, R3 = C + 1.1 x (H - L) / 12, / 6, / 4; S1, S2, S3 = C - the same   (the outer R4 and S4 are not drawn)
 *
 * They are levels many traders watch, worked out from the past. They are not a forecast and not a recommendation, and the page says so.
 * The session being worked from is never the one still forming; it is named with its date, the way the Technicals page names its own.
 */
export type PivotType = "classic" | "fibonacci" | "camarilla";
export type PivotPeriod = "daily" | "weekly" | "monthly";

export interface PivotSetting {
  on: boolean;
  type: PivotType;
  period: PivotPeriod;
}
/** Off until the reader switches them on; Classic and Daily when they do. */
export const DEFAULT_PIVOTS: PivotSetting = { on: false, type: "classic", period: "daily" };

export const PIVOT_TYPES: readonly { id: PivotType; label: string; formula: string }[] = [
  { id: "classic", label: "Classic", formula: "Classic: PP = (High + Low + Close) ÷ 3. R1 = 2 × PP − Low, S1 = 2 × PP − High. R2 = PP + range, S2 = PP − range. R3 = R1 + range, S3 = S1 − range. Range = High − Low." },
  { id: "fibonacci", label: "Fibonacci", formula: "Fibonacci: PP = (High + Low + Close) ÷ 3. R1, R2, R3 = PP + 0.382, 0.618 and 1.000 × range. S1, S2, S3 = PP − the same. Range = High − Low." },
  { id: "camarilla", label: "Camarilla", formula: "Camarilla: PP = (High + Low + Close) ÷ 3. R1, R2, R3 = Close + 1.1 × range ÷ 12, ÷ 6 and ÷ 4. S1, S2, S3 = Close − the same. Range = High − Low. The outer R4 and S4 are not drawn." },
];
export const PIVOT_PERIODS: readonly { id: PivotPeriod; label: string; noun: string }[] = [
  { id: "daily", label: "Daily", noun: "session" },
  { id: "weekly", label: "Weekly", noun: "week" },
  { id: "monthly", label: "Monthly", noun: "month" },
];
const typeInfo = (t: PivotType) => PIVOT_TYPES.find((x) => x.id === t) ?? PIVOT_TYPES[0];
const periodInfo = (p: PivotPeriod) => PIVOT_PERIODS.find((x) => x.id === p) ?? PIVOT_PERIODS[0];
export const pivotTypeLabel = (t: PivotType): string => typeInfo(t).label;
export const pivotPeriodLabel = (p: PivotPeriod): string => periodInfo(p).label;
export const pivotFormula = (t: PivotType): string => typeInfo(t).formula;

/** The words that go with every set of levels, wherever they are shown. */
export const PIVOT_DISCLAIMER = "Levels from the previous session, not a recommendation";

const isType = (v: unknown): v is PivotType => PIVOT_TYPES.some((x) => x.id === v);
const isPeriod = (v: unknown): v is PivotPeriod => PIVOT_PERIODS.some((x) => x.id === v);

/** What was saved, read back: each part that is valid is kept and every other part falls back to its default (a save from before pivots existed has none: they are off). */
export function parsePivots(raw: unknown): PivotSetting {
  const o = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return { on: typeof o.on === "boolean" ? o.on : DEFAULT_PIVOTS.on, type: isType(o.type) ? o.type : DEFAULT_PIVOTS.type, period: isPeriod(o.period) ? o.period : DEFAULT_PIVOTS.period };
}

/* ------------------------------------------------------------------------------------------- the maths -- */

export type LevelName = "PP" | "R1" | "R2" | "R3" | "S1" | "S2" | "S3";
export type Levels = Record<LevelName, number>;
/** From the highest to the lowest, for a list. */
export const LEVEL_ORDER: readonly LevelName[] = ["R3", "R2", "R1", "PP", "S1", "S2", "S3"];
/** In order of importance, for the price tags: when two lie close together the first one's tag carries the name. */
export const TAG_ORDER: readonly LevelName[] = ["PP", "R1", "S1", "R2", "S2", "R3", "S3"];

const cents = (x: number): number => Math.round(x * 100) / 100;
const FIB = [0.382, 0.618, 1] as const;
const CAM = [12, 6, 4] as const;

/** The seven levels from a period's high, low and close, to the paisa; null when they are not real prices (not finite, not above zero, or a high below the low). */
export function pivotLevels(type: PivotType, high: number, low: number, close: number): Levels | null {
  if (![high, low, close].every((x) => Number.isFinite(x) && x > 0) || high < low) return null;
  const range = high - low;
  const pp = (high + low + close) / 3;
  let r: [number, number, number];
  let s: [number, number, number];
  if (type === "classic") {
    const r1 = 2 * pp - low;
    const s1 = 2 * pp - high;
    r = [r1, pp + range, r1 + range];
    s = [s1, pp - range, s1 - range];
  } else if (type === "fibonacci") {
    r = [pp + FIB[0] * range, pp + FIB[1] * range, pp + FIB[2] * range];
    s = [pp - FIB[0] * range, pp - FIB[1] * range, pp - FIB[2] * range];
  } else {
    r = [close + (1.1 * range) / CAM[0], close + (1.1 * range) / CAM[1], close + (1.1 * range) / CAM[2]];
    s = [close - (1.1 * range) / CAM[0], close - (1.1 * range) / CAM[1], close - (1.1 * range) / CAM[2]];
  }
  return { PP: cents(pp), R1: cents(r[0]), R2: cents(r[1]), R3: cents(r[2]), S1: cents(s[0]), S2: cents(s[1]), S3: cents(s[2]) };
}

/* ------------------------------------------------------------------------ which session to work from -- */

/** One trading day: its Indian calendar date, highest high, lowest low and last close. */
export interface DayBar {
  date: string;
  high: number;
  low: number;
  close: number;
}

/** The date ("2026-12-10") of a bar's time, which the candle feed gives on the Indian clock already (seconds since the epoch, shifted to IST). */
const dateOfChartTime = (t: number): string => new Date(t * 1000).toISOString().slice(0, 10);

/**
 * The candles as trading days, oldest first: bars with no time, or with prices that are not real, are left out, and bars of the same day (an intraday series) are
 * folded into one (highest high, lowest low, last close).
 */
export function dayBars(candles: readonly Candle[]): DayBar[] {
  const out: DayBar[] = [];
  const sorted = candles.filter((c) => typeof c.t === "number" && Number.isFinite(c.t) && [c.high, c.low, c.close].every((x) => Number.isFinite(x) && x > 0) && c.high >= c.low).sort((a, b) => (a.t as number) - (b.t as number));
  for (const c of sorted) {
    const date = dateOfChartTime(c.t as number);
    const last = out[out.length - 1];
    if (last && last.date === date) {
      last.high = Math.max(last.high, c.high);
      last.low = Math.min(last.low, c.low);
      last.close = c.close;
    } else out.push({ date, high: c.high, low: c.low, close: c.close });
  }
  return out;
}

/** The moment the levels are worked at: the Indian date and the minutes since midnight, and whether the market is open. */
export interface PivotNow {
  date: string;
  minutes: number;
  open: boolean;
}
/** A session's candles are whole from this minute of the Indian day (the close, 15:30). */
export const SESSION_END_MIN = 15 * 60 + 30;

const dayMs = (d: string): number => Date.parse(`${d}T00:00:00Z`);
const addDays = (d: string, n: number): string => new Date(dayMs(d) + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (d: string): number => new Date(dayMs(d)).getUTCDay();
const weekStart = (d: string): string => addDays(d, -((weekdayOf(d) + 6) % 7));
const monthEnd = (d: string): string => {
  const [y, m] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const keyOf = (d: string, p: PivotPeriod): string => (p === "daily" ? d : p === "weekly" ? weekStart(d) : d.slice(0, 7));
const endOf = (key: string, p: PivotPeriod): string => (p === "daily" ? key : p === "weekly" ? addDays(key, 6) : monthEnd(`${key}-01`));
/** Weekdays only, when the caller has no calendar. */
const weekdayOnly = (d: string): boolean => ![0, 6].includes(weekdayOf(d));

export interface PivotSource {
  period: PivotPeriod;
  /** the first and last trading day the levels come from */
  from: string;
  to: string;
  high: number;
  low: number;
  close: number;
  /** "next": the session (week, month) these levels come from has just finished and they are for the next one; "current": they are for the one in progress */
  for: "next" | "current";
}

/** The most days between the end of the period worked from and today, beyond which it is not "the previous one" any more (a long break in the candles). */
const STALE_DAYS: Record<PivotPeriod, number> = { daily: 7, weekly: 14, monthly: 45 };

export type PivotChoice = { ok: true; source: PivotSource } | { ok: false; note: string };

/**
 * The finished period to work from. Never the one still forming:
 *  - a day counts once it is over: before today, or today after the close (15:30). While the market is open, or before the close, today's bar is partial and is left out;
 *  - a week or a month counts once it is over: it is before the current one, or it is the current one and no trading day is left in it (the last Friday after the close, or a
 *    weekend, or a holiday that ends the month), and its levels are then for the next one.
 * `tradingDay` says whether a date is a trading day (the app's market calendar); with none, weekdays are.
 */
export function chooseSource(days: readonly DayBar[], period: PivotPeriod, now: PivotNow, tradingDay: (date: string) => boolean = weekdayOnly): PivotChoice {
  const none = (note: string): PivotChoice => ({ ok: false, note });
  if (days.length === 0) return none("No daily candles to work from.");
  const dayDone = now.minutes >= SESSION_END_MIN || !tradingDay(now.date);
  // a day that is over
  const finished = days.filter((d) => d.date < now.date || (d.date === now.date && dayDone && !now.open));
  if (finished.length === 0) return none("No finished session in the candles yet.");

  const currentKey = keyOf(now.date, period);
  // whether anything is left to trade in the period that today is in
  let remaining = false;
  for (let d = addDays(now.date, 1); d <= endOf(currentKey, period); d = addDays(d, 1)) if (tradingDay(d)) remaining = true;
  const currentOver = period === "daily" ? dayDone && !now.open : dayDone && !now.open && !remaining;

  // group the finished days by period, oldest first
  const groups: { key: string; days: DayBar[] }[] = [];
  for (const d of finished) {
    const k = keyOf(d.date, period);
    const g = groups[groups.length - 1];
    if (g && g.key === k) g.days.push(d);
    else groups.push({ key: k, days: [d] });
  }
  const eligible = groups.filter((g) => g.key < currentKey || (g.key === currentKey && currentOver));
  const g = eligible[eligible.length - 1];
  const noun = periodInfo(period).noun;
  if (!g) return none(`No finished ${noun} in the candles yet.`);

  const to = g.days[g.days.length - 1].date;
  if ((dayMs(now.date) - dayMs(to)) / 86_400_000 > STALE_DAYS[period]) return none(`The last ${noun} in the candles is too old to work from.`);
  const forNext = period === "daily" ? !now.open : g.key === currentKey;
  return {
    ok: true,
    source: { period, from: g.days[0].date, to, high: Math.max(...g.days.map((d) => d.high)), low: Math.min(...g.days.map((d) => d.low)), close: g.days[g.days.length - 1].close, for: forNext ? "next" : "current" },
  };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** What the levels are for and which period they come from, in the Technicals page's words ("Levels for the next session, from 13 Nov 2026"). */
export function pivotBasisText(s: PivotSource): string {
  if (s.period === "daily") return s.for === "next" ? `Levels for the next session, from ${fmtDay(s.to)}` : `Levels for today's session, from ${fmtDay(s.to)}`;
  if (s.period === "weekly") return `Levels for ${s.for === "next" ? "next" : "this"} week, from the week of ${fmtDay(weekStart(s.to))}`;
  const [y, m] = s.to.split("-").map(Number);
  return `Levels for ${s.for === "next" ? "next" : "this"} month, from ${MONTHS[m - 1]} ${y}`;
}

/* ------------------------------------------------------------------------------------------ the lines -- */

export type LineStyleName = "solid" | "dotted" | "dashed";
export interface PivotLine {
  name: LevelName;
  price: number;
  /** PP is thin and solid and grey; the resistances are dotted and take the "up" colour, the supports are dashed and take the "down" colour: never colour alone */
  style: LineStyleName;
  side: "pivot" | "resistance" | "support";
}
export const lineFor = (name: LevelName, price: number): PivotLine =>
  name === "PP" ? { name, price, style: "solid", side: "pivot" } : name.startsWith("R") ? { name, price, style: "dotted", side: "resistance" } : { name, price, style: "dashed", side: "support" };
/** The lines for a set of levels, in the order of importance of their tags. */
export const pivotLines = (levels: Levels): PivotLine[] => TAG_ORDER.map((n) => lineFor(n, levels[n]));

export const fmtLevel = (price: number): string => price.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** The words on a price tag: "R1 24,950.25". */
export const levelTitle = (name: LevelName, price: number): string => `${name} ${fmtLevel(price)}`;

/* ---------------------------------------------------------------------- what the chart does with them -- */

/** Whether pivot points can be drawn on a chart of this interval and kind of symbol; the note says why not. */
export function pivotEligibility(opts: { interval: string; crypto: boolean }): { ok: true } | { ok: false; note: string } {
  if (opts.interval === "1W" || opts.interval === "1M") return { ok: false, note: "Pivot points are hidden on weekly and monthly charts: their candles are longer than the periods the levels come from." };
  if (opts.crypto) return { ok: false, note: "Pivot points are for the Indian market's sessions; they are not drawn for crypto." };
  return { ok: true };
}

export type PivotState =
  | { kind: "off" }
  | { kind: "hidden"; note: string }
  | { kind: "loading" }
  | { kind: "ready"; setting: PivotSetting; levels: Levels; lines: PivotLine[]; source: PivotSource; basis: string; formula: string; summary: string };

/** What the chart shows for the setting: nothing, a short note on why not, or the lines. `status` and `daily` are the daily candles' feed. */
export function pivotState(opts: {
  setting: PivotSetting;
  interval: string;
  crypto: boolean;
  /** the daily candles (about three months) */
  daily: { status: "idle" | "loading" | "ready" | "error"; bars: readonly Candle[] };
  now: PivotNow;
  tradingDay?: (date: string) => boolean;
}): PivotState {
  const { setting } = opts;
  if (!setting.on) return { kind: "off" };
  const eligible = pivotEligibility(opts);
  if (!eligible.ok) return { kind: "hidden", note: eligible.note };
  if (opts.daily.status === "idle" || opts.daily.status === "loading") return { kind: "loading" };
  if (opts.daily.status === "error") return { kind: "hidden", note: "The daily candles did not load, so the pivot points are hidden." };
  const choice = chooseSource(dayBars(opts.daily.bars), setting.period, opts.now, opts.tradingDay);
  if (!choice.ok) return { kind: "hidden", note: `${choice.note} The pivot points are hidden.` };
  const levels = pivotLevels(setting.type, choice.source.high, choice.source.low, choice.source.close);
  if (!levels) return { kind: "hidden", note: "The last period's prices are not usable, so the pivot points are hidden." };
  const lines = pivotLines(levels);
  const basis = pivotBasisText(choice.source);
  const formula = pivotFormula(setting.type);
  return { kind: "ready", setting, levels, lines, source: choice.source, basis, formula, summary: pivotSummary(setting, levels, basis, formula) };
}

/** In plain words, for the chart's text summary and a screen reader. */
export function pivotSummary(setting: PivotSetting, levels: Levels, basis: string, formula: string): string {
  const list = LEVEL_ORDER.map((n) => levelTitle(n, levels[n])).join(", ");
  return `Pivot points, ${pivotTypeLabel(setting.type)}, ${pivotPeriodLabel(setting.period)}: ${list}. ${basis}. ${PIVOT_DISCLAIMER}. ${formula}`;
}
