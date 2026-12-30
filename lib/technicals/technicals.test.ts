import { test } from "node:test";
import assert from "node:assert/strict";
import { bandWidth, hasVolume, meanVolume, percentRankAtOrBelow, quadraticFit, rsi, sma, type TBar } from "./indicators";
import { classicPivots, istDay, previousPeriod } from "./pivots";
import { compare, indicatorReads, maState, rsiZone } from "./reads";
import { breakoutWatch, buildEvents, findBreakouts, squeezeState } from "./events";
import { engulfing, findPatterns, isDoji, isHammer } from "./patterns";
import { freshness } from "./freshness";
import { frameOf } from "./frames";

const near = (a: number | null, b: number, eps = 1e-6) => assert.ok(a !== null && Math.abs(a - b) < eps, `${a} vs ${b}`);
const MIN = 60_000;
const T0 = Date.UTC(2026, 10, 11, 4, 0); // 09:30 IST on Wed 11 Nov 2026
const bar = (i: number, o: number, h: number, l: number, c: number, v = 1000, step = 5 * MIN): TBar => ({ t: T0 + i * step, o, h, l, c, v });
/** flat bars: open = close = 99, range 98 to 100 */
const flat = (n: number, v = 1000): TBar[] => Array.from({ length: n }, (_, i) => bar(i, 99, 100, 98, 99, v));

/* ----------------------------------------------------------------- SMA ---- */
test("sma: hand-worked values, null until n values", () => {
  assert.deepEqual(sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(sma([10], 1), [10]);
  assert.deepEqual(sma([1, 2], 3), [null, null]);
  assert.deepEqual(sma([], 3), []);
  assert.deepEqual(sma([1, 2, 3], 0), [null, null, null]);
});

/* ----------------------------------------------------------------- RSI ---- */
test("rsi: Wilder smoothing on a three-period example worked by hand", () => {
  // changes +1 +1 -1 -1 +1, period 3. first: gain 2/3, loss 1/3, RS 2, RSI 66.667
  // then gain (2/3*2+0)/3 = 4/9, loss (1/3*2+1)/3 = 5/9, RS 0.8, RSI 44.444
  // then gain (4/9*2+1)/3 = 17/27, loss (5/9*2)/3 = 10/27, RS 1.7, RSI 62.963
  const r = rsi([10, 11, 12, 11, 10, 11], 3);
  assert.deepEqual(r.slice(0, 3), [null, null, null]);
  near(r[3], 100 - 100 / 3);
  near(r[4], 100 - 100 / 1.8);
  near(r[5], 100 - 100 / 2.7);
});
test("rsi: all rises is 100, no movement is 50, too few bars is null", () => {
  assert.equal(rsi([1, 2, 3, 4, 5], 3)[4], 100);
  assert.equal(rsi([5, 5, 5, 5, 5], 3)[4], 50);
  assert.deepEqual(rsi([1, 2, 3], 3), [null, null, null]);
});

/* -------------------------------------------------------- band width, rank ---- */
test("bandWidth: [1,3] with period 2 is 4 x 1 / 2 = 2; steady closes have none", () => {
  assert.deepEqual(bandWidth([1, 3], 2), [null, 2]);
  assert.deepEqual(bandWidth([7, 7, 7], 2), [null, 0, 0]);
});
test("percentRankAtOrBelow: share at or below", () => {
  assert.equal(percentRankAtOrBelow([1, 2, 3, 4, 5], 1), 20);
  assert.equal(percentRankAtOrBelow([1, 2, 3, 4, 5], 3), 60);
  assert.equal(percentRankAtOrBelow([1, 2, 3, 4, 5], 5), 100);
});
test("quadraticFit: finds y = (x-4)^2 + 2 exactly, vertex at 4", () => {
  const y = Array.from({ length: 9 }, (_, i) => (i - 4) ** 2 + 2);
  const f = quadraticFit(y);
  assert.ok(f);
  near(f.a, 1);
  near(f.vertex, 4);
  near(f.r2, 1);
});

/* --------------------------------------------------------------- pivots ---- */
test("classicPivots: symmetric example 110 / 90 / 100", () => {
  const p = classicPivots(110, 90, 100);
  assert.ok(p);
  assert.deepEqual([p.s3, p.s2, p.s1, p.p, p.r1, p.r2, p.r3], [70, 80, 90, 100, 110, 120, 130]);
});
test("classicPivots: 105 / 95 / 102 worked by hand", () => {
  // P = 302/3 = 100.6667, R1 = 2P - 95 = 106.3333, S1 = 2P - 105 = 96.3333, R2 = P + 10, S2 = P - 10, R3 = 105 + 2(P - 95), S3 = 95 - 2(105 - P)
  const p = classicPivots(105, 95, 102);
  assert.ok(p);
  near(p.p, 302 / 3);
  near(p.r1, 2 * (302 / 3) - 95);
  near(p.s1, 2 * (302 / 3) - 105);
  near(p.r2, 302 / 3 + 10);
  near(p.s2, 302 / 3 - 10);
  near(p.r3, 105 + 2 * (302 / 3 - 95));
  near(p.s3, 95 - 2 * (105 - 302 / 3));
});
test("classicPivots: refuses nonsense", () => {
  assert.equal(classicPivots(90, 110, 100), null);
  assert.equal(classicPivots(0, 0, 0), null);
  assert.equal(classicPivots(NaN, 1, 1), null);
});
test("previousPeriod: the day before the latest, by Indian date; one day alone has none", () => {
  const day1 = [bar(0, 100, 106, 99, 104, 1, 15 * MIN), bar(1, 104, 108, 103, 105, 1, 15 * MIN)];
  const nextDay = Date.UTC(2026, 10, 12, 4, 0);
  const day2 = [{ t: nextDay, o: 105, h: 107, l: 104, c: 106, v: 1 }];
  assert.equal(previousPeriod(day1), null);
  const p = previousPeriod([...day1, ...day2]);
  assert.deepEqual(p, { date: "2026-11-11", high: 108, low: 99, close: 105 });
  assert.equal(istDay(Date.UTC(2026, 10, 11, 19, 0)), "2026-11-12"); // 00:30 IST next day
});

/* ---------------------------------------------------------------- reads ---- */
test("compare: within 0.1 % is level", () => {
  assert.equal(compare(100.05, 100), "flat");
  assert.equal(compare(100.2, 100), "up");
  assert.equal(compare(99.8, 100), "down");
});
test("rsiZone: edges", () => {
  assert.equal(rsiZone(70).id, "high");
  assert.equal(rsiZone(69.9).id, "leaning-up");
  assert.equal(rsiZone(55).id, "leaning-up");
  assert.equal(rsiZone(50).id, "middle");
  assert.equal(rsiZone(45).id, "leaning-down");
  assert.equal(rsiZone(30).id, "low");
});
test("maState: '--' with too few bars, never a guess", () => {
  const s = maState([1, 2, 3], 5, 20);
  assert.equal(s.dir, null);
  assert.match(s.text, /^--/);
  assert.match(s.text, /needs 5 bars|needs 20 bars/);
  const up = maState(Array.from({ length: 30 }, (_, i) => 100 + i), 5, 20);
  assert.equal(up.dir, "up");
});
test("indicatorReads: counts add up; with 12 bars only some readings exist and the rest are unavailable", () => {
  const closes = Array.from({ length: 12 }, (_, i) => 100 + i);
  const { reads, counts } = indicatorReads(closes.map((c, i) => bar(i, c, c + 1, c - 1, c)));
  assert.equal(reads.length, 8);
  assert.equal(counts.up + counts.flat + counts.down + counts.unavailable, 8);
  assert.ok(counts.unavailable >= 4, "the 20, 50 and 200 averages and both crossovers lack bars");
  assert.equal(reads.find((r) => r.id === "price-sma200")?.dir, null);
  assert.equal(reads.find((r) => r.id === "price-sma5")?.dir, "up");
  assert.equal(indicatorReads([]).counts.unavailable, 8);
});

/* ------------------------------------------------------------- breakouts ---- */
test("findBreakouts: only a bar that CLOSES beyond the prior 20-bar high counts", () => {
  const bars = [...flat(20), bar(20, 99, 102, 98, 101, 2500)];
  const b = findBreakouts(bars);
  assert.equal(b.length, 1);
  assert.equal(b[0].dir, "up");
  assert.equal(b[0].level, 100);
  near(b[0].volumeRatio, 2.5);
  // trades through 100 but closes below it: no breakout
  assert.equal(findBreakouts([...flat(20), bar(20, 99, 103, 98, 99.5, 3000)]).length, 0);
  // exactly 100 is not above 100
  assert.equal(findBreakouts([...flat(20), bar(20, 99, 101, 98, 100)]).length, 0);
});
test("findBreakouts: downward, and an index with no volume says no ratio", () => {
  const bars = [...flat(20, 0), bar(20, 99, 99.5, 96, 97, 0)];
  const b = findBreakouts(bars);
  assert.equal(b[0].dir, "down");
  assert.equal(b[0].level, 98);
  assert.equal(b[0].volumeRatio, null);
});
test("findBreakouts: fewer than 21 bars cannot break out", () => {
  assert.deepEqual(findBreakouts([...flat(19), bar(19, 99, 105, 98, 104)]), []);
});
test("retest: a later bar back at the broken level that closes above it is a possible retest", () => {
  const bars = [...flat(20), bar(20, 99, 102, 98, 101, 2500), bar(21, 101, 102, 100.05, 101.5, 900)];
  const b = findBreakouts(bars)[0];
  assert.ok(b.retest);
  assert.equal(b.retest.index, 21);
  assert.equal(b.retest.held, true);
  assert.match(b.retest.text, /^Possible retest/);
  const failed = findBreakouts([...flat(20), bar(20, 99, 102, 98, 101, 2500), bar(21, 101, 101, 99, 99.5, 900)])[0];
  assert.equal(failed.retest?.held, false);
});
test("breakoutWatch: highest high and lowest low of the last 20 closed bars and the distance from the price", () => {
  const w = breakoutWatch(flat(25), 99, false);
  assert.equal(w.enough, true);
  assert.equal(w.high, 100);
  assert.equal(w.low, 98);
  near(w.toHigh, (1 / 99) * 100);
  near(w.toLow, (1 / 99) * 100);
  assert.equal(w.recent, null);
  assert.equal(w.volumeAvailable, true);
  assert.equal(breakoutWatch(flat(10), 99, false).enough, false);
  assert.equal(breakoutWatch(flat(25, 0), 99, false).volumeAvailable, false);
});
test("breakoutWatch: a price beyond the level with the bar still forming is not a breakout", () => {
  const w = breakoutWatch(flat(25), 101, true);
  assert.equal(w.formingBeyond, "up");
  assert.equal(w.recent, null);
});

/* -------------------------------------------------------------- squeeze ---- */
test("squeezeState: needs 119 bars; a calm stretch after wide swings is narrow", () => {
  assert.equal(squeezeState(flat(50)).state, null);
  const closes: number[] = [];
  for (let i = 0; i < 100; i++) closes.push(100 + (i % 2 === 0 ? 5 : -5)); // wide
  for (let i = 0; i < 25; i++) closes.push(100 + (i % 2 === 0 ? 0.1 : -0.1)); // calm
  const bars = closes.map((c, i) => bar(i, c, c + 0.2, c - 0.2, c));
  const s = squeezeState(bars);
  assert.equal(s.state, "narrow");
  assert.ok(s.rank !== null && s.rank <= 20);
  const ev = buildEvents(bars);
  assert.ok(ev.some((e) => e.kind === "consolidation"));
});

/* ------------------------------------------------------------- patterns ---- */
test("isDoji: body at most a tenth of the range", () => {
  assert.equal(isDoji(bar(0, 100, 102, 98, 100.3)), true); // body .3, range 4
  assert.equal(isDoji(bar(0, 100, 102, 98, 101)), false);
  assert.equal(isDoji(bar(0, 100, 100, 100, 100)), false); // no range
});
test("isHammer: small body high up, long lower shadow, after a fall", () => {
  const fall = Array.from({ length: 8 }, (_, i) => bar(i, 110 - i, 111 - i, 109 - i, 109.5 - i));
  const h = bar(8, 101.2, 101.6, 98, 101.5); // body .3, lower shadow 3.2, upper .1, range 3.6
  assert.equal(isHammer([...fall, h], 8), true);
  // the same bar after a rise is not counted
  const rise = Array.from({ length: 8 }, (_, i) => bar(i, 100 + i, 101 + i, 99 + i, 100.5 + i));
  assert.equal(isHammer([...rise, bar(8, 108.2, 108.6, 105, 108.5)], 8), false);
});
test("engulfing: the second body covers the first, opposite colours", () => {
  assert.equal(engulfing([bar(0, 102, 102.5, 99.5, 100), bar(1, 99.8, 103.5, 99.5, 103)], 1), "up");
  assert.equal(engulfing([bar(0, 100, 102.5, 99.5, 102), bar(1, 102.2, 102.5, 98.5, 99)], 1), "down");
  assert.equal(engulfing([bar(0, 100, 103, 99, 102), bar(1, 101.5, 102, 100, 101.8)], 1), null);
});
test("findPatterns: says 'possible' and explains itself", () => {
  const bars = [bar(0, 100, 102, 98, 100.3)];
  const hits = findPatterns(bars);
  assert.equal(hits[0].kind, "doji");
  assert.match(hits[0].how, /tenth of the bar's range/);
  const ev = buildEvents(bars);
  assert.match(ev[0].title, /^Possible doji/);
});
test("rounding bottom: a smooth bowl over 30 closes is found, once", () => {
  const bars = Array.from({ length: 40 }, (_, i) => {
    const c = i < 10 ? 120 - i : 100 + ((i - 20) * (i - 20)) / 25; // fall into 10..20, curve up
    return bar(i, c, c + 0.3, c - 0.3, c);
  });
  const hits = findPatterns(bars).filter((h) => h.kind === "rounding-bottom");
  assert.ok(hits.length >= 1 && hits.length <= 2);
  assert.match(hits[0].how, /parabola/);
});

/* ---------------------------------------------------------------- events ---- */
test("buildEvents: a breakout is listed with how it was detected, newest first", () => {
  const bars = [...flat(20), bar(20, 99, 102, 98, 101, 2500)];
  const ev = buildEvents(bars);
  const b = ev.find((e) => e.kind === "breakout-up");
  assert.ok(b);
  assert.match(b.title, /^Possible breakout above the 20-bar high/);
  assert.match(b.how, /closed at 101\.00/);
  assert.match(b.how, /2\.50 times the average/);
  assert.equal(b.t, bars[20].t);
  for (let i = 1; i < ev.length; i++) assert.ok(ev[i - 1].index >= ev[i].index);
});
test("buildEvents: averages crossing and RSI extremes get plain-words titles", () => {
  const closes = [...Array.from({ length: 30 }, () => 100), ...Array.from({ length: 12 }, (_, i) => 101 + i * 2)];
  const bars = closes.map((c, i) => bar(i, c, c + 0.5, c - 0.5, c));
  const ev = buildEvents(bars);
  assert.ok(ev.some((e) => e.kind === "cross-5-20-up" && /moved above/.test(e.title)));
  assert.ok(ev.some((e) => e.kind === "rsi-high" && /70 or above/.test(e.title)));
});
test("buildEvents: pivot crossings use the closes of the latest day only", () => {
  const levels = classicPivots(105, 95, 100)!;
  const bars = [bar(0, 99, 100, 98, 99.5), bar(1, 99.5, 101.5, 99, 101)]; // 100 is the pivot: crossed upward
  const ev = buildEvents(bars, { pivots: { levels, date: "2026-11-10", from: 1 } });
  assert.ok(ev.some((e) => e.group === "pivot" && /above the pivot/.test(e.title)));
});

/* ----------------------------------------------------------- freshness ---- */
test("freshness: a shut market is 'Last session', never live", () => {
  const f = freshness(flat(5), frameOf("5m"), T0 + 24 * 3600_000, { open: false, label: "Market closed" });
  assert.equal(f.state, "last-session");
  assert.equal(f.forming, false);
});
test("freshness: open market, current bar is forming; an old last bar is delayed", () => {
  const bars = flat(5);
  const during = bars[4].t + 2 * MIN;
  const live = freshness(bars, frameOf("5m"), during, { open: true, label: "Market open" });
  assert.equal(live.state, "live");
  assert.equal(live.forming, true);
  const late = freshness(bars, frameOf("5m"), bars[4].t + 40 * MIN, { open: true, label: "Market open" });
  assert.equal(late.state, "delayed");
  assert.equal(freshness([], frameOf("5m"), T0, { open: true, label: "" }).state, "none");
});
test("freshness: daily frame, today's bar forming; yesterday's last bar is delayed", () => {
  const today = [{ t: Date.UTC(2026, 10, 11, 3, 45), o: 1, h: 2, l: 1, c: 1.5, v: 1 }];
  const now = Date.UTC(2026, 10, 11, 6, 0);
  assert.equal(freshness(today, frameOf("1D"), now, { open: true, label: "" }).forming, true);
  const yday = [{ t: Date.UTC(2026, 10, 10, 3, 45), o: 1, h: 2, l: 1, c: 1.5, v: 1 }];
  assert.equal(freshness(yday, frameOf("1D"), now, { open: true, label: "" }).state, "delayed");
});

test("freshness: after the close the daily candles are still the last session's, and say so while the day's own bar is missing", () => {
  const yday = [{ t: Date.UTC(2026, 10, 10, 3, 45), o: 1, h: 2, l: 1, c: 1.5, v: 1 }];
  const evening = Date.UTC(2026, 10, 11, 10, 6); // 15:36 IST on 11 Nov 2026, the market shut, the day's bar not in
  const waiting = freshness(yday, frameOf("1D"), evening, { open: false, label: "Market Closed" });
  assert.equal(waiting.state, "last-session");
  assert.equal(waiting.label, "Last session");
  assert.match(waiting.detail, /The bar for 11 Nov 2026 is not in yet\./);
  const today = [...yday, { t: Date.UTC(2026, 10, 11, 3, 45), o: 1, h: 2, l: 1, c: 1.2, v: 1 }];
  const done = freshness(today, frameOf("1D"), evening, { open: false, label: "Market Closed" });
  assert.equal(done.label, "Last session", "the wording stays");
  assert.match(done.detail, /up to 11 Nov 2026/);
  assert.doesNotMatch(done.detail, /not in yet/);
  // a Sunday: the last session is Friday's, and it is there
  const fri = [{ t: Date.UTC(2026, 10, 13, 3, 45), o: 1, h: 2, l: 1, c: 1.5, v: 1 }];
  assert.doesNotMatch(freshness(fri, frameOf("1D"), Date.UTC(2026, 10, 15, 6, 30), { open: false, label: "Market Closed" }).detail, /not in yet/);
  // before the open on a trading day the last session is yesterday's: nothing is missing
  assert.doesNotMatch(freshness(yday, frameOf("1D"), Date.UTC(2026, 10, 11, 2, 0), { open: false, label: "Market Closed" }).detail, /not in yet/);
});

/* ---------------------------------------------------------------- volume ---- */
test("meanVolume and hasVolume: an index has none", () => {
  assert.equal(meanVolume(flat(5, 0)), null);
  assert.equal(meanVolume(flat(4, 10)), 10);
  assert.equal(hasVolume(flat(20, 0)), false);
  assert.equal(hasVolume(flat(20, 5)), true);
});

/* --------------------------------------------------------------- analyze ---- */
import { analyze } from "./analyze";
test("analyze: the bar still forming is left out of the closes and of the breakout test", () => {
  const bars = [...flat(20), bar(20, 99, 102, 98, 101, 2500)];
  const now = bars[20].t + 2 * MIN; // inside the last 5-minute bar
  const a = analyze(bars, frameOf("5m"), now, { open: true, label: "Market open" });
  assert.equal(a.fresh.forming, true);
  assert.equal(a.closed.length, 20);
  assert.equal(a.price, 101);
  assert.equal(a.events.some((e) => e.kind === "breakout-up"), false);
  assert.equal(a.watch.formingBeyond, "up");
  // the same bars after it has finished: now it is a close, and a breakout
  const later = analyze(bars, frameOf("5m"), bars[20].t + 6 * MIN, { open: true, label: "Market open" });
  assert.equal(later.closed.length, 21);
  assert.equal(later.events.some((e) => e.kind === "breakout-up"), true);
});
test("analyze: 8 bars gives counts of what can be worked out and '--' for the rest; no pivots from one day", () => {
  const a = analyze(flat(8), frameOf("5m"), T0 + 3600_000, { open: false, label: "Market closed" });
  assert.equal(a.sma50v200.dir, null);
  assert.equal(a.rsi, null); // RSI(14) needs 15 bars
  assert.equal(a.pivots, null);
  assert.equal(a.watch.enough, false);
  assert.equal(a.squeeze.state, null);
  assert.equal(a.fresh.state, "last-session");
});
test("analyze: no candles at all", () => {
  const a = analyze([], frameOf("1D"), T0, { open: true, label: "" });
  assert.equal(a.fresh.state, "none");
  assert.equal(a.price, null);
  assert.equal(a.rsi, null);
  assert.deepEqual(a.events, []);
});

/* ------------------------------------------------------------- wording ---- */
import fs from "node:fs";
import path from "node:path";
test("wording: the Technicals code says nothing of buying, selling, entries, targets or scores, and names no broker app", () => {
  const files = [
    ...fs.readdirSync("lib/technicals").filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => path.join("lib/technicals", f)),
    ...fs.readdirSync("components/technicals").map((f) => path.join("components/technicals", f)),
    "components/views/TechnicalsView.tsx",
  ];
  const bad: string[] = [];
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    // user-facing words: string literals and JSX text. Code comments are not shown to anyone, but they are held to the same rule so the code reads the same.
    for (const m of src.matchAll(/\b(buy|sell|entry|entries|target|targets|score|recommend(?:ed|ation)?s?)\b/gi)) {
      const around = src.slice(Math.max(0, m.index - 30), m.index + 40);
      if (/not a recommendation/i.test(around)) continue;
      bad.push(`${f}: "${m[0]}" in ...${around.replace(/\s+/g, " ")}...`);
    }
    for (const m of src.matchAll(/zerodha|kite|groww|upstox|angel ?one|dhan|5paisa|tradingview|investing\.com|sensibull|streak|chartink/gi)) bad.push(`${f}: broker/app name "${m[0]}"`);
    // "signal" appears only in the label that says the counts are not one
    for (const m of src.matchAll(/signal/gi)) {
      const around = src.slice(Math.max(0, m.index - 30), m.index + 12);
      if (!/not a signal/i.test(around)) bad.push(`${f}: "signal" outside the label: ...${around.replace(/\s+/g, " ")}`);
    }
  }
  assert.deepEqual(bad, []);
});
test("wording: every pattern and event title says 'possible'", () => {
  const bars = [bar(0, 100, 102, 98, 100.3)];
  for (const e of buildEvents([...flat(20), bar(20, 99, 102, 98, 101, 2500), ...bars])) {
    if (e.group === "candle" || e.group === "breakout" || e.group === "range") assert.match(e.title, /^Possible/, e.title);
  }
});

/* ------------------------------------------------- runs, age, pivot basis ---- */
import { groupRuns, runSize, splitByAge, threeMonthsBefore } from "./group";
import { lastPeriod } from "./pivots";
import { pivotBasis, pivotLabel } from "./analyze";
import type { TEvent } from "./events";

const DAY = 86_400_000;
const ev = (kind: string, index: number, t = T0 + index * DAY): TEvent => ({ id: `x-${kind}-${index}`, group: "breakout", kind, dir: "up", index, t, title: "t", how: "h" });

test("groupRuns: the same kind on adjacent bars is one run; kinds on the same bars do not get in each other's way; nothing is lost", () => {
  const events = [ev("A", 10), ev("B", 10), ev("A", 9), ev("B", 9), ev("A", 8), ev("A", 5)];
  const runs = groupRuns(events);
  assert.deepEqual(runs.map((r) => [r.head.id, runSize(r)]), [["x-A-10", 3], ["x-B-10", 2], ["x-A-5", 1]]);
  assert.deepEqual(runs[0].more.map((e) => e.index), [9, 8]);
  assert.equal(runs.reduce((n, r) => n + runSize(r), 0), events.length);
});
test("groupRuns: a gap of one bar ends a run", () => {
  assert.deepEqual(groupRuns([ev("A", 10), ev("A", 8)]).map(runSize), [1, 1]);
  assert.deepEqual(groupRuns([]), []);
});
test("threeMonthsBefore: calendar months, a 31st lands on the last day of a shorter month", () => {
  assert.equal(threeMonthsBefore(Date.UTC(2026, 10, 11, 4, 0)), "2026-08-11");
  assert.equal(threeMonthsBefore(Date.UTC(2026, 4, 31, 4, 0)), "2026-02-28");
  assert.equal(threeMonthsBefore(Date.UTC(2026, 2, 31, 4, 0)), "2025-12-31");
  assert.equal(threeMonthsBefore(Date.UTC(2026, 0, 15, 4, 0)), "2025-10-15");
});
test("splitByAge: three months back from the latest bar, the cut day itself is kept, and a run goes by its newest event", () => {
  const latest = Date.UTC(2026, 10, 11, 4, 0);
  const at = (m: number, d: number) => Date.UTC(2026, m, d, 4, 0);
  const runs = groupRuns([ev("A", 30, at(7, 11)), ev("B", 20, at(7, 10)), ev("C", 12, at(7, 12)), ev("C", 11, at(7, 11)), ev("C", 10, at(7, 10))]);
  const { recent, older } = splitByAge(runs, latest);
  assert.deepEqual(recent.map((r) => r.head.kind).sort(), ["A", "C"]); // 11 Aug is in; the C run (12, 11, 10 Aug) stays whole
  assert.deepEqual(older.map((r) => r.head.kind), ["B"]); // 10 Aug is out
  assert.equal(recent.find((r) => r.head.kind === "C")?.more.length, 2);
});

test("lastPeriod: the whole of the latest day", () => {
  const next = Date.UTC(2026, 10, 12, 4, 0);
  const bars = [bar(0, 100, 106, 99, 104, 1, 15 * MIN), { t: next, o: 105, h: 109, l: 103, c: 107, v: 1 }, { t: next + 15 * MIN, o: 107, h: 108, l: 101, c: 102, v: 1 }];
  assert.deepEqual(lastPeriod(bars), { date: "2026-11-12", high: 109, low: 101, close: 102 });
  assert.equal(lastPeriod([]), null);
});
test("pivotBasis: open is today's; shut with the whole day in is for the next session; shut with a gap in the day is neither", () => {
  const f5 = frameOf("5m");
  const at = (h: number, m: number) => Date.UTC(2026, 10, 11, h - 5, m - 30); // IST clock time on 11 Nov
  const shut = { open: false, label: "Market closed" };
  const open = { open: true, label: "Market open" };
  const closeBar = [{ t: at(15, 25), o: 1, h: 2, l: 1, c: 1.5, v: 1 }]; // 15:25 to 15:30
  const earlyBar = [{ t: at(11, 0), o: 1, h: 2, l: 1, c: 1.5, v: 1 }];
  assert.equal(pivotBasis(closeBar, f5, open), "today");
  assert.equal(pivotBasis(closeBar, f5, shut), "next-session");
  assert.equal(pivotBasis(earlyBar, f5, shut), "previous");
  assert.equal(pivotBasis(earlyBar, frameOf("1D"), shut), "next-session"); // a daily bar is a whole day
  assert.equal(pivotBasis([], f5, shut), "today");
  assert.equal(pivotLabel("next-session", "2026-11-13"), "Levels for the next session, from 13 Nov 2026");
  assert.equal(pivotLabel("today", "2026-11-10"), "Levels for today's session, from 10 Nov 2026");
});
test("analyze: shut market, the levels come from the latest whole day and say they are for the next session; open, from the day before", () => {
  const d1 = Date.UTC(2026, 10, 10, 4, 0);
  const d2 = Date.UTC(2026, 10, 11, 4, 0);
  const bars = [{ t: d1, o: 100, h: 105, l: 95, c: 102, v: 1 }, { t: d2, o: 102, h: 110, l: 90, c: 100, v: 1 }];
  const shut = analyze(bars, frameOf("1D"), d2 + 12 * 3600_000, { open: false, label: "Market closed" });
  assert.equal(shut.pivots?.basis, "next-session");
  assert.equal(shut.pivots?.label, "Levels for the next session, from 11 Nov 2026");
  assert.deepEqual(shut.pivots?.levels, classicPivots(110, 90, 100));
  const open = analyze(bars, frameOf("1D"), d2 + 3600_000, { open: true, label: "Market open" });
  assert.equal(open.pivots?.basis, "today");
  assert.equal(open.pivots?.label, "Levels for today's session, from 10 Nov 2026");
  assert.deepEqual(open.pivots?.levels, classicPivots(105, 95, 102));
  // one whole day and the market shut: there are levels (before, with one day there were none)
  assert.ok(analyze(bars.slice(1), frameOf("1D"), d2 + 12 * 3600_000, { open: false, label: "Market closed" }).pivots);
  // one day while open: no day before it, so none
  assert.equal(analyze(bars.slice(1), frameOf("1D"), d2 + 3600_000, { open: true, label: "Market open" }).pivots, null);
});
test("analyze: the pivot crossings among the events still use the levels of the day before each day, whatever the page shows", () => {
  const d1 = Date.UTC(2026, 10, 10, 4, 0);
  const d2 = Date.UTC(2026, 10, 11, 4, 0);
  const bars = [{ t: d1, o: 100, h: 105, l: 95, c: 100, v: 1 }, { t: d2, o: 99, h: 103, l: 98, c: 99.5, v: 1 }, { t: d2 + 15 * MIN, o: 99.5, h: 101.5, l: 99, c: 101, v: 1 }];
  const a = analyze(bars, frameOf("15m"), d2 + 12 * 3600_000, { open: false, label: "Market closed" });
  assert.equal(a.pivots?.basis, "previous"); // the day's bars stop at 09:45
  const cross = a.events.find((e) => e.group === "pivot");
  assert.ok(cross);
  assert.match(cross.how, /high, low and close of 2026-11-10/);
});

/* ------------------------------------------------ the pivot day, by the NSE calendar (30 Dec 2026 bug) ------------------------------------------------ */

/** A daily bar for an Indian date, stamped like the feed: 00:00 IST of that day. */
const dayBar = (date: string, o: number, h: number, l: number, c: number) => ({ t: Date.parse(`${date}T00:00:00+05:30`), o, h, l, c, v: 1 });
const ist = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const OPENM = { open: true, label: "Market Open" };
const SHUTM = { open: false, label: "Market Closed" };
// 24 to 29 Dec 2026 (Thursday 24 .. Tuesday 29; 25 Dec is a market holiday, the 26th and 27th are the weekend, 28 and 29 trade); the real 29 Dec figures for NIFTY
const NIFTY = [dayBar("2026-12-23", 25100, 25300, 25000, 25200), dayBar("2026-12-24", 25200, 25350, 25150, 25300), dayBar("2026-12-28", 25300, 25400, 25100, 25250), dayBar("2026-12-29", 25250, 25428.95, 25141.8, 25274.85)];

test("pivot day, during the session before today's daily candle exists: the levels come from the newest candle (29 Dec), not the one before it (28 Dec)", () => {
  const a = analyze(NIFTY, frameOf("1D"), ist("2026-12-30", "10:20"), OPENM);
  assert.equal(a.pivots?.basis, "today");
  assert.equal(a.pivots?.period.date, "2026-12-29");
  assert.equal(a.pivots?.label, "Levels for today's session, from 29 Dec 2026");
  assert.deepEqual(a.pivots?.levels, classicPivots(25428.95, 25141.8, 25274.85));
  assert.equal(a.pivots?.expected, "2026-12-29");
  assert.equal(a.pivots?.gap, false);
  // the newest close is yesterday's, so it is not the price now
  assert.equal(a.pivots?.priceStale, true);
});
test("pivot day: the classic pivot of the 29 Dec NIFTY and BANKNIFTY candles matches the published figures", () => {
  const n = classicPivots(25428.95, 25141.8, 25274.85);
  assert.equal(n && Math.round(n.p * 100) / 100, 25281.87);
  const b = classicPivots(63522.9, 62541.5, 62849.75);
  assert.equal(b && Math.round(b.p * 100) / 100, 62971.38);
});
test("pivot day, during the session with today's candle already in: the levels come from the day before it", () => {
  const withToday = [...NIFTY, dayBar("2026-12-30", 25300, 25440, 25290, 25423)];
  const a = analyze(withToday, frameOf("1D"), ist("2026-12-30", "11:00"), OPENM);
  assert.equal(a.pivots?.period.date, "2026-12-29");
  assert.equal(a.pivots?.gap, false);
  assert.equal(a.pivots?.priceStale, false);
});
test("pivot day, before the open: the market is shut, the levels are from the last session and are for the next one", () => {
  const a = analyze(NIFTY, frameOf("1D"), ist("2026-12-30", "08:30"), SHUTM);
  assert.equal(a.pivots?.basis, "next-session");
  assert.equal(a.pivots?.period.date, "2026-12-29");
  assert.equal(a.pivots?.expected, "2026-12-29");
  assert.equal(a.pivots?.gap, false);
});
test("pivot day, after the close: today's daily bar comes later, until then the card says the candles do not hold today", () => {
  const waiting = analyze(NIFTY, frameOf("1D"), ist("2026-12-30", "15:40"), SHUTM);
  assert.equal(waiting.pivots?.period.date, "2026-12-29");
  assert.equal(waiting.pivots?.expected, "2026-12-30");
  assert.equal(waiting.pivots?.gap, true);
  const inNow = analyze([...NIFTY, dayBar("2026-12-30", 25300, 25440, 25290, 25410)], frameOf("1D"), ist("2026-12-30", "16:00"), SHUTM);
  assert.equal(inNow.pivots?.period.date, "2026-12-30");
  assert.equal(inNow.pivots?.gap, false);
});
test("pivot day, Monday after a weekend: the levels are from Friday, the last trading day, by the calendar", () => {
  const bars = [dayBar("2027-01-14", 100, 110, 90, 105), dayBar("2027-01-15", 105, 118, 100, 112)]; // Thursday and Friday
  const a = analyze(bars, frameOf("1D"), ist("2027-01-18", "09:45"), OPENM); // Monday, today's candle not in yet
  assert.equal(a.pivots?.period.date, "2027-01-15");
  assert.equal(a.pivots?.expected, "2027-01-15");
  assert.equal(a.pivots?.gap, false);
  // Monday with the weekend the last "day" in the calendar: the same from Saturday
  const sat = analyze(bars, frameOf("1D"), ist("2027-01-16", "12:00"), SHUTM);
  assert.equal(sat.pivots?.period.date, "2027-01-15");
  assert.equal(sat.pivots?.gap, false);
});
test("pivot day, the day after a holiday: the levels are from the last trading day before the holiday", () => {
  // 25 Dec 2026 (Friday) is a market holiday; Thursday 24 Dec is the last trading day before it, and Monday 28 Dec the next
  const bars = [dayBar("2026-12-23", 1, 110, 90, 100), dayBar("2026-12-24", 100, 120, 95, 110)];
  const a = analyze(bars, frameOf("1D"), ist("2026-12-28", "09:40"), OPENM);
  assert.equal(a.pivots?.period.date, "2026-12-24");
  assert.equal(a.pivots?.expected, "2026-12-24"); // from the calendar: 25 Dec is a holiday, the weekend follows
  assert.equal(a.pivots?.gap, false);
  // the feed missing the day it should hold is said, not hidden
  const missing = analyze([dayBar("2026-12-23", 1, 110, 90, 100)], frameOf("1D"), ist("2026-12-28", "09:40"), OPENM);
  assert.equal(missing.pivots?.period.date, "2026-12-23");
  assert.equal(missing.pivots?.gap, true);
});
test("pivot day, intraday candles: today's partial candles are never the source while it is open", () => {
  const d1 = [{ t: ist("2026-12-29", "09:15"), o: 1, h: 120, l: 80, c: 100, v: 1 }, { t: ist("2026-12-29", "15:25"), o: 100, h: 125, l: 95, c: 110, v: 1 }];
  const today = [{ t: ist("2026-12-30", "09:15"), o: 111, h: 112, l: 109, c: 110, v: 1 }];
  const a = analyze([...d1, ...today], frameOf("5m"), ist("2026-12-30", "09:25"), OPENM);
  assert.equal(a.pivots?.period.date, "2026-12-29");
  assert.deepEqual(a.pivots?.levels, classicPivots(125, 80, 110));
  assert.equal(a.pivots?.priceStale, false);
});

test("PCR words follow the number on the tile (two decimals): 1.00 is about equal, never more calls than puts", async () => {
  const { pcrWords } = await import("../options");
  assert.equal(pcrWords(0.996), "about equal puts and calls"); // shows as 1.00
  assert.equal(pcrWords(1), "about equal puts and calls");
  assert.equal(pcrWords(1.004), "about equal puts and calls");
  assert.equal(pcrWords(1.01), "more puts than calls");
  assert.equal(pcrWords(0.99), "more calls than puts");
  assert.equal(pcrWords(0.42), "more calls than puts");
});
