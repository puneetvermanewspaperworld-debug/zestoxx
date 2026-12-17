import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PIVOTS,
  LEVEL_ORDER,
  PIVOT_DISCLAIMER,
  TAG_ORDER,
  chooseSource,
  dayBars,
  levelTitle,
  parsePivots,
  pivotBasisText,
  pivotEligibility,
  pivotFormula,
  pivotLevels,
  pivotLines,
  pivotState,
  type DayBar,
  type PivotNow,
  type PivotSetting,
} from "./chart/pivot-points";
import { DEFAULT_SETTINGS, SETTINGS_KEY, loadSettings, parseSettings, saveSettings, type StorageLike } from "./chart/settings";
import type { Candle } from "./types";

/**
 * Pivot points: the maths against a published worked example, the choice of the finished session (weekend, holiday, a partial day, the first minutes of a week or a
 * month), what the chart does for each setting, and what is saved on the device (and an older save that has none).
 *
 * The worked example is the one printed on the page https://algotest.in/blog/pivot-point-calculator.md (a third-party page, "fictional Nifty"): High 25,200, Low 24,900,
 * Close 25,140. Its Standard, Fibonacci and Camarilla tables are checked here value for value, and the formulas are the ones StockCharts' ChartSchool and Wikipedia print.
 */
const H = 25_200;
const L = 24_900;
const C = 25_140;

test("Classic: the published example (High 25,200, Low 24,900, Close 25,140)", () => {
  assert.deepEqual(pivotLevels("classic", H, L, C), { PP: 25_080, R1: 25_260, R2: 25_380, R3: 25_560, S1: 24_960, S2: 24_780, S3: 24_660 });
});
test("Fibonacci: the published example", () => {
  assert.deepEqual(pivotLevels("fibonacci", H, L, C), { PP: 25_080, R1: 25_194.6, R2: 25_265.4, R3: 25_380, S1: 24_965.4, S2: 24_894.6, S3: 24_780 });
});
test("Camarilla: the published example (R1 to R3 and S1 to S3 only; PP is the usual (H + L + C) / 3)", () => {
  assert.deepEqual(pivotLevels("camarilla", H, L, C), { PP: 25_080, R1: 25_167.5, R2: 25_195, R3: 25_222.5, S1: 25_112.5, S2: 25_085, S3: 25_057.5 });
  assert.equal(Object.keys(pivotLevels("camarilla", H, L, C)!).length, 7); // no R4, no S4
});
test("the Classic levels are the ones the Technicals page already works out", async () => {
  const { classicPivots } = await import("./technicals/pivots");
  const t = classicPivots(H, L, C)!;
  const c = pivotLevels("classic", H, L, C)!;
  assert.deepEqual([c.PP, c.R1, c.R2, c.R3, c.S1, c.S2, c.S3], [t.p, t.r1, t.r2, t.r3, t.s1, t.s2, t.s3].map((x) => Math.round(x * 100) / 100));
});
test("levels are in order, and rounded to the paisa", () => {
  for (const type of ["classic", "fibonacci", "camarilla"] as const) {
    const v = pivotLevels(type, 2512.35, 2461.8, 2490.15)!;
    const list = LEVEL_ORDER.map((n) => v[n]);
    for (let i = 1; i < list.length; i++) assert.ok(list[i - 1] > list[i], `${type}: ${LEVEL_ORDER[i - 1]} is above ${LEVEL_ORDER[i]}`);
    for (const x of list) assert.equal(Math.round(x * 100) / 100, x);
  }
});
test("prices that are not real give no levels", () => {
  for (const type of ["classic", "fibonacci", "camarilla"] as const) {
    assert.equal(pivotLevels(type, 100, 110, 105), null); // high below low
    assert.equal(pivotLevels(type, NaN, 100, 100), null);
    assert.equal(pivotLevels(type, 100, 0, 100), null);
    assert.equal(pivotLevels(type, Infinity, 100, 100), null);
    assert.notEqual(pivotLevels(type, 100, 100, 100), null); // a flat day has a (flat) set of levels
  }
});
test("the lines: PP thin and solid, resistances dotted, supports dashed, in the order of importance of their tags", () => {
  const lines = pivotLines(pivotLevels("classic", H, L, C)!);
  assert.deepEqual(lines.map((l) => l.name), [...TAG_ORDER]);
  assert.deepEqual(lines.map((l) => [l.name, l.style, l.side]), [
    ["PP", "solid", "pivot"],
    ["R1", "dotted", "resistance"],
    ["S1", "dashed", "support"],
    ["R2", "dotted", "resistance"],
    ["S2", "dashed", "support"],
    ["R3", "dotted", "resistance"],
    ["S3", "dashed", "support"],
  ]);
  assert.equal(levelTitle("R1", 24_950.25), "R1 24,950.25");
  assert.equal(levelTitle("S3", 24_660), "S3 24,660.00");
});

/* ------------------------------------------------------------------------------ which session to work from -- */

// December 2026: Mon 14, Tue 15, Wed 16, Thu 17, Fri 18, Sat 19, Sun 20; Mon 7 .. Fri 11; Mon 30 Nov .. Fri 4 Dec; Thu 31 Dec; Mon 28 Dec
const day = (date: string, high: number, low: number, close: number): DayBar => ({ date, high, low, close });
const week = [
  day("2026-12-07", 110, 100, 105),
  day("2026-12-08", 112, 101, 108),
  day("2026-12-09", 115, 104, 110),
  day("2026-12-10", 118, 106, 112),
  day("2026-12-11", 120, 108, 116), // Fri
  day("2026-12-14", 122, 110, 118), // Mon
  day("2026-12-15", 124, 112, 120),
  day("2026-12-16", 126, 114, 122),
  day("2026-12-17", 130, 116, 128), // Thu: the day in progress in several tests
];
const at = (date: string, hhmm: string, open: boolean): PivotNow => ({ date, minutes: Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), open });
const ok = (r: ReturnType<typeof chooseSource>) => {
  assert.ok(r.ok, r.ok ? "" : r.note);
  return r.source;
};

test("daily, market open: today's partial bar is left out; the levels are from the day before and are for today's session", () => {
  const s = ok(chooseSource(week, "daily", at("2026-12-17", "11:00", true)));
  assert.deepEqual([s.to, s.high, s.low, s.close, s.for], ["2026-12-16", 126, 114, 122, "current"]);
  assert.equal(pivotBasisText(s), "Levels for today's session, from 16 Dec 2026");
});
test("daily, market shut after the close with today's whole day in: the levels are from today and are for the next session", () => {
  const s = ok(chooseSource(week, "daily", at("2026-12-17", "16:10", false)));
  assert.deepEqual([s.to, s.high, s.low, s.close, s.for], ["2026-12-17", 130, 116, 128, "next"]);
  assert.equal(pivotBasisText(s), "Levels for the next session, from 17 Dec 2026");
});
test("daily, a partial day: before the close a bar for today is never used, market open or not (a stale or early read)", () => {
  const early = ok(chooseSource(week, "daily", at("2026-12-17", "08:30", false))); // before the open, and a bar for today is in the candles
  assert.equal(early.to, "2026-12-16");
  assert.equal(early.for, "next"); // shut: they are for the coming session
  const between = ok(chooseSource(week, "daily", at("2026-12-17", "15:10", false))); // shut early (not open) but the day is not over by the clock
  assert.equal(between.to, "2026-12-16");
});
test("daily, a weekend: the Friday is the session, and the levels are for the next one", () => {
  const withFri = week.slice(0, 5);
  for (const date of ["2026-12-12", "2026-12-13"]) {
    const s = ok(chooseSource(withFri, "daily", at(date, "12:00", false)));
    assert.deepEqual([s.to, s.for], ["2026-12-11", "next"]);
  }
});
test("daily, a holiday in the middle of the week: the day before it is the session (the candles have no bar for the holiday)", () => {
  const holiday = new Set(["2026-12-16"]);
  const tradingDay = (d: string) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) && !holiday.has(d);
  const candles = week.filter((d) => d.date !== "2026-12-16" && d.date !== "2026-12-17");
  const s = ok(chooseSource(candles, "daily", at("2026-12-16", "11:00", false), tradingDay));
  assert.deepEqual([s.to, s.for], ["2026-12-15", "next"]);
  // the next morning the market is open and the day before is the holiday's: still the 15th
  const t = ok(chooseSource(candles, "daily", at("2026-12-17", "10:00", true), tradingDay));
  assert.deepEqual([t.to, t.for], ["2026-12-15", "current"]);
});
test("daily: no candles, only today's partial bar, or a break of more than a week in the candles give no levels (and say why)", () => {
  assert.equal(chooseSource([], "daily", at("2026-12-17", "11:00", true)).ok, false);
  const onlyToday = chooseSource([day("2026-12-17", 130, 116, 128)], "daily", at("2026-12-17", "11:00", true));
  assert.deepEqual(onlyToday, { ok: false, note: "No finished session in the candles yet." });
  const old = chooseSource([day("2026-11-27", 100, 90, 95)], "daily", at("2026-12-17", "11:00", true));
  assert.equal(old.ok, false);
  assert.match(old.ok ? "" : old.note, /too old/);
});

test("weekly: midweek the levels are from the whole week before and are for this week; the Friday close makes the week itself the source, for the next", () => {
  const mid = ok(chooseSource(week, "weekly", at("2026-12-16", "11:00", true)));
  assert.deepEqual([mid.from, mid.to, mid.high, mid.low, mid.close, mid.for], ["2026-12-07", "2026-12-11", 120, 100, 116, "current"]);
  assert.equal(pivotBasisText(mid), "Levels for this week, from the week of 7 Dec 2026");
  // Friday 18th, before the close: the week of the 14th is still forming
  const friday = [...week, day("2026-12-18", 132, 118, 130)];
  const before = ok(chooseSource(friday, "weekly", at("2026-12-18", "14:00", true)));
  assert.equal(before.from, "2026-12-07");
  // Friday after the close: that week is over, and its levels are for next week
  const after = ok(chooseSource(friday, "weekly", at("2026-12-18", "15:45", false)));
  assert.deepEqual([after.from, after.to, after.high, after.low, after.close, after.for], ["2026-12-14", "2026-12-18", 132, 110, 130, "next"]);
  assert.equal(pivotBasisText(after), "Levels for next week, from the week of 14 Dec 2026");
  // the weekend: the same
  const sat = ok(chooseSource(friday, "weekly", at("2026-12-19", "10:00", false)));
  assert.deepEqual([sat.from, sat.for], ["2026-12-14", "next"]);
});
test("weekly: a Friday holiday ends the week on the Thursday", () => {
  const holiday = new Set(["2026-12-18"]);
  const tradingDay = (d: string) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) && !holiday.has(d);
  const s = ok(chooseSource(week, "weekly", at("2026-12-17", "16:00", false), tradingDay));
  assert.deepEqual([s.from, s.to, s.for], ["2026-12-14", "2026-12-17", "next"]);
  const wed = ok(chooseSource(week.slice(0, 8), "weekly", at("2026-12-16", "16:00", false), tradingDay));
  assert.equal(wed.from, "2026-12-07"); // Wednesday evening: Thursday is still to come
});

const nov = [day("2026-11-27", 100, 90, 95), day("2026-11-30", 104, 92, 101)];
test("monthly: the month before, and the month itself once its last trading day is over (for the next month)", () => {
  const all = [...nov, ...week];
  const s = ok(chooseSource(all, "monthly", at("2026-12-17", "11:00", true)));
  assert.deepEqual([s.from, s.to, s.high, s.low, s.close, s.for], ["2026-11-27", "2026-11-30", 104, 90, 101, "current"]);
  assert.equal(pivotBasisText(s), "Levels for this month, from November 2026");
  const dec = [...all, day("2026-12-18", 132, 118, 130), day("2026-12-21", 133, 119, 131), day("2026-12-22", 134, 120, 132), day("2026-12-23", 135, 121, 133), day("2026-12-24", 136, 122, 134), day("2026-12-28", 137, 123, 135), day("2026-12-29", 138, 124, 136), day("2026-12-30", 139, 125, 137), day("2026-12-31", 140, 126, 138)];
  const during = ok(chooseSource(dec, "monthly", at("2026-12-31", "11:00", true)));
  assert.equal(during.to, "2026-11-30");
  const over = ok(chooseSource(dec, "monthly", at("2026-12-31", "16:00", false)));
  assert.deepEqual([over.from, over.to, over.high, over.low, over.close, over.for], ["2026-12-07", "2026-12-31", 140, 100, 138, "next"]);
  assert.equal(pivotBasisText(over), "Levels for next month, from December 2026");
});
test("monthly: at the very start of a month the month before is finished and is the source", () => {
  const s = ok(chooseSource([...nov, day("2026-12-01", 106, 98, 103)], "monthly", at("2026-12-01", "10:00", true)));
  assert.deepEqual([s.to, s.for], ["2026-11-30", "current"]);
});
test("a period with no finished period before it gives a note, not a guess", () => {
  const r = chooseSource(week, "monthly", at("2026-12-17", "11:00", true));
  assert.deepEqual(r, { ok: false, note: "No finished month in the candles yet." });
});

test("dayBars: candles are grouped by Indian date, oldest first; bars that are not real are left out", () => {
  const t = (iso: string) => Date.parse(`${iso}Z`) / 1000; // the candle feed's times are on the Indian clock already
  const candles: Candle[] = [
    { t: t("2026-12-16T00:00:00"), open: 1, high: 12, low: 9, close: 10, volume: 1 },
    { t: t("2026-12-15T00:00:00"), open: 1, high: 11, low: 8, close: 9, volume: 1 },
    { t: t("2026-12-16T09:15:00"), open: 1, high: 14, low: 10, close: 13, volume: 1 }, // the same day: folded in
    { t: t("2026-12-17T00:00:00"), open: 1, high: 5, low: 6, close: 5, volume: 1 }, // a high below the low
    { open: 1, high: 5, low: 4, close: 5, volume: 1 }, // no time
    { t: t("2026-12-18T00:00:00"), open: 1, high: NaN, low: 4, close: 5, volume: 1 },
  ];
  assert.deepEqual(dayBars(candles), [
    { date: "2026-12-15", high: 11, low: 8, close: 9 },
    { date: "2026-12-16", high: 14, low: 9, close: 13 },
  ]);
});

/* ----------------------------------------------------------------------------- what the chart does -- */

const dailyCandles = (days: DayBar[]): Candle[] => days.map((d) => ({ t: Date.parse(`${d.date}T00:00:00Z`) / 1000, open: d.close, high: d.high, low: d.low, close: d.close, volume: 1000 }));
const on = (o: Partial<PivotSetting> = {}): PivotSetting => ({ on: true, type: "classic", period: "daily", ...o });
const state = (setting: PivotSetting, over: Partial<Parameters<typeof pivotState>[0]> = {}) =>
  pivotState({ setting, interval: "5m", crypto: false, daily: { status: "ready", bars: dailyCandles(week) }, now: at("2026-12-17", "11:00", true), ...over });

test("off draws nothing and says nothing", () => assert.deepEqual(state(DEFAULT_PIVOTS), { kind: "off" }));
test("on, with daily candles: seven lines, the basis, the formula named, and the words that they are not a recommendation", () => {
  const s = state(on({ type: "fibonacci" }));
  assert.equal(s.kind, "ready");
  if (s.kind !== "ready") return;
  assert.equal(s.lines.length, 7);
  assert.equal(s.basis, "Levels for today's session, from 16 Dec 2026");
  assert.deepEqual(s.levels, pivotLevels("fibonacci", 126, 114, 122));
  assert.match(s.formula, /^Fibonacci: PP = \(High \+ Low \+ Close\) ÷ 3/);
  assert.ok(s.summary.includes(PIVOT_DISCLAIMER));
  assert.ok(s.summary.includes(pivotFormula("fibonacci")));
  assert.ok(s.summary.includes("Pivot points, Fibonacci, Daily: R3 "));
  assert.ok(s.summary.includes(levelTitle("PP", s.levels.PP)));
  assert.equal(PIVOT_DISCLAIMER, "Levels from the previous session, not a recommendation");
});
test("Weekly and Monthly are worked from the daily candles too", () => {
  const w = state(on({ period: "weekly" }));
  assert.ok(w.kind === "ready" && w.basis.startsWith("Levels for this week"));
  const m = state(on({ period: "monthly" }), { daily: { status: "ready", bars: dailyCandles([...nov, ...week]) } });
  assert.ok(m.kind === "ready" && m.basis === "Levels for this month, from November 2026");
});
test("on a weekly or monthly chart they are hidden, with a note", () => {
  for (const interval of ["1W", "1M"]) {
    const s = state(on(), { interval });
    assert.equal(s.kind, "hidden");
    assert.match(s.kind === "hidden" ? s.note : "", /hidden on weekly and monthly charts/);
  }
  for (const interval of ["1m", "5m", "15m", "30m", "1h", "1D"]) assert.deepEqual(pivotEligibility({ interval, crypto: false }), { ok: true });
});
test("crypto has no sessions: hidden, with a note", () => {
  const s = state(on(), { crypto: true });
  assert.equal(s.kind, "hidden");
});
test("while the daily candles load: loading; when they fail or are empty or too old: hidden, with the reason", () => {
  assert.deepEqual(state(on(), { daily: { status: "loading", bars: [] } }), { kind: "loading" });
  assert.deepEqual(state(on(), { daily: { status: "idle", bars: [] } }), { kind: "loading" });
  const failed = state(on(), { daily: { status: "error", bars: [] } });
  assert.deepEqual(failed, { kind: "hidden", note: "The daily candles did not load, so the pivot points are hidden." });
  const empty = state(on(), { daily: { status: "ready", bars: [] } });
  assert.deepEqual(empty, { kind: "hidden", note: "No daily candles to work from. The pivot points are hidden." });
  const stale = state(on(), { daily: { status: "ready", bars: dailyCandles([day("2026-11-20", 100, 90, 95)]) } });
  assert.equal(stale.kind, "hidden");
});
test("an option contract's thin candles: the levels are from the last session that has a candle, named by its date, or hidden when that is old", () => {
  const thin = dailyCandles([day("2026-12-10", 14, 9, 12), day("2026-12-14", 15, 10, 13)]); // no candle on the days it did not trade
  const s = state(on(), { daily: { status: "ready", bars: thin } });
  assert.ok(s.kind === "ready" && s.basis === "Levels for today's session, from 14 Dec 2026");
  const gone = state(on(), { daily: { status: "ready", bars: dailyCandles([day("2026-12-02", 14, 9, 12)]) } });
  assert.equal(gone.kind, "hidden");
});

/* ------------------------------------------------------------------------------- saved on the device -- */

test("pivots are off by default, and a save from before they existed still loads (with them off)", () => {
  assert.deepEqual(DEFAULT_SETTINGS.pivots, { on: false, type: "classic", period: "daily" });
  const old = parseSettings({ type: "line", scale: "log", interval: "5m", studies: [], grid: false });
  assert.deepEqual(old.pivots, DEFAULT_PIVOTS);
  assert.equal(old.type, "line");
  assert.equal(old.scale, "log");
  assert.equal(old.interval, "5m");
  assert.equal(old.grid, false);
});
test("a saved choice is read back; any part that is not valid is replaced by its default", () => {
  assert.deepEqual(parsePivots({ on: true, type: "camarilla", period: "monthly" }), { on: true, type: "camarilla", period: "monthly" });
  assert.deepEqual(parsePivots({ on: "yes", type: "woodie", period: 3 }), DEFAULT_PIVOTS);
  assert.deepEqual(parsePivots({ on: true, type: "fibonacci" }), { on: true, type: "fibonacci", period: "daily" });
  for (const bad of [null, undefined, "x", 7, [], [1]]) assert.deepEqual(parsePivots(bad), DEFAULT_PIVOTS);
  assert.deepEqual(parseSettings({ pivots: { on: true, type: "fibonacci", period: "weekly" } }).pivots, { on: true, type: "fibonacci", period: "weekly" });
});
test("saved with the chart settings under the same key, and loaded again", () => {
  const store = new Map<string, string>();
  const storage: StorageLike = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) };
  saveSettings(storage, { ...DEFAULT_SETTINGS, pivots: { on: true, type: "camarilla", period: "weekly" } });
  assert.deepEqual([...store.keys()], [SETTINGS_KEY]);
  assert.equal(SETTINGS_KEY, "zestoxx:chart-settings:v1");
  assert.deepEqual(loadSettings(storage).pivots, { on: true, type: "camarilla", period: "weekly" });
  store.set(SETTINGS_KEY, "{ not json");
  assert.deepEqual(loadSettings(storage).pivots, DEFAULT_PIVOTS);
});
