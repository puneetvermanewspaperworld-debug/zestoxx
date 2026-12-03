import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_WINDOW, MIN_DAYS, ivStats, ivStatsFor, type IvPoint } from "./iv-rank";

/** n consecutive days from 2026-10-01 (calendar days: the maths does not care about weekends) with the given IVs, oldest first */
const days = (ivs: number[], expiry: (i: number) => string | null = () => null): IvPoint[] =>
  ivs.map((iv, i) => ({ date: new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10), iv, expiry: expiry(i) }));

describe("not enough data", () => {
  it("needs 20 days: 0, 1 and 19 days say so, with how many there are", () => {
    for (const n of [0, 1, 19]) assert.deepEqual(ivStats(days(Array.from({ length: n }, (_, i) => 15 + i))), { status: "not-enough-data", days: n, needed: MIN_DAYS });
  });
  it("20 days is enough", () => assert.equal(ivStats(days(Array.from({ length: 20 }, (_, i) => 10 + i))).status, "ok"));
  it("the 20 are days really stored: a repeated date counts once, and a broken value is not a day", () => {
    const nineteen = days(Array.from({ length: 19 }, (_, i) => 10 + i));
    const withRepeat = [...nineteen, { ...nineteen[18], iv: 99 }]; // the same date again
    const withBroken = [...nineteen, { date: "2026-11-01", iv: 0 }, { date: "2026-11-02", iv: Number.NaN }, { date: "not a date", iv: 12 }];
    assert.equal(ivStats(withRepeat).status, "not-enough-data");
    assert.equal(ivStats(withBroken).status, "not-enough-data");
  });
  it("the window can leave fewer than 20", () => assert.deepEqual(ivStats(days(Array.from({ length: 30 }, (_, i) => 10 + i)), { window: 12 }), { status: "not-enough-data", days: 12, needed: 20 }));
  it("minimum days to expiry can take it below 20", () => {
    const pts = days(Array.from({ length: 20 }, (_, i) => 10 + i), (i) => (i === 3 ? "2026-10-04" : "2026-10-30")); // day 4 is an expiry day
    assert.equal(ivStats(pts).status, "ok");
    assert.deepEqual(ivStats(pts, { minDte: 1 }), { status: "not-enough-data", days: 19, needed: 20 });
  });
});

describe("the rank and the percentile, worked by hand", () => {
  // 19 days at 10, 11 ... 28, then today at 20: low 10, high 28
  const base = Array.from({ length: 19 }, (_, i) => 10 + i);

  it("rank is where today sits between the low and the high: (20 - 10) / (28 - 10) = 55.56", () => {
    const s = ivStats(days([...base, 20]));
    assert.equal(s.status, "ok");
    if (s.status !== "ok") return;
    assert.equal(s.low, 10);
    assert.equal(s.high, 28);
    assert.equal(s.current, 20);
    assert.equal(s.days, 20);
    assert.ok(Math.abs(s.rank - (10 / 18) * 100) < 1e-9);
  });
  it("percentile is the share of the other days below today: 10, 11 ... 19 are below 20, that is 10 of 19 = 52.63", () => {
    const s = ivStats(days([...base, 20]));
    if (s.status !== "ok") return assert.fail("ok expected");
    assert.ok(Math.abs(s.percentile - (10 / 19) * 100) < 1e-9);
  });
  it("a day with the same IV does not count as below: today 19 has 9 days below it (10 to 18) of 19 = 47.37", () => {
    const s = ivStats(days([...base, 19]));
    if (s.status !== "ok") return assert.fail("ok expected");
    assert.ok(Math.abs(s.percentile - (9 / 19) * 100) < 1e-9);
  });
  it("today the highest: rank 100 and percentile 100; today the lowest: both 0", () => {
    const hi = ivStats(days([...base, 40]));
    const lo = ivStats(days([...base, 5]));
    if (hi.status !== "ok" || lo.status !== "ok") return assert.fail("ok expected");
    assert.equal(hi.rank, 100);
    assert.equal(hi.percentile, 100);
    assert.equal(lo.rank, 0);
    assert.equal(lo.percentile, 0);
  });
  it("rank and percentile are different things: one spike makes today's rank low but its percentile high", () => {
    // 18 days at 15 and one day at 60, today 16: rank (16 - 15) / (60 - 15) = 2.22; percentile 18 of the 19 other days are below 16 (the spike is not) = 94.74
    const s = ivStats(days([...Array(18).fill(15), 60, 16]));
    if (s.status !== "ok") return assert.fail("ok expected");
    assert.ok(Math.abs(s.rank - (1 / 45) * 100) < 1e-9);
    assert.ok(Math.abs(s.percentile - (18 / 19) * 100) < 1e-9);
  });
  it("every day the same: there is no range, the rank is 0 and nothing is below today", () => {
    const s = ivStats(days(Array(25).fill(15)));
    if (s.status !== "ok") return assert.fail("ok expected");
    assert.equal(s.rank, 0);
    assert.equal(s.percentile, 0);
  });
  it("the points can come in any order: the latest date is today", () => {
    const pts = days([...base, 20]);
    const shuffled = [pts[7], pts[19], pts[0], pts[12], ...pts.filter((_, i) => ![7, 19, 0, 12].includes(i))];
    assert.deepEqual(ivStats(shuffled), ivStats(pts));
    const s = ivStats(shuffled);
    if (s.status !== "ok") return assert.fail("ok expected");
    assert.equal(s.date, pts[19].date);
    assert.equal(s.current, 20);
  });
});

describe("the window", () => {
  it("looks at the most recent days only: older, higher values are not in the high", () => {
    const old = Array(10).fill(100);
    const recent = Array.from({ length: 20 }, (_, i) => 10 + i); // 10 ... 29
    const s = ivStats(days([...old, ...recent]), { window: 20 });
    if (s.status !== "ok") return assert.fail("ok expected");
    assert.equal(s.high, 29);
    assert.equal(s.low, 10);
    assert.equal(s.days, 20);
    assert.equal(s.rank, 100);
  });
  it("is 252 days by default", () => {
    assert.equal(DEFAULT_WINDOW, 252);
    const s = ivStats(days(Array.from({ length: 300 }, (_, i) => 10 + (i % 7))));
    if (s.status !== "ok") return assert.fail("ok expected");
    assert.equal(s.days, 252);
  });
});

describe("minimum days to expiry", () => {
  it("leaves out an expiry day (and the days before the cut) but keeps a day with no expiry, such as the VIX", () => {
    const pts = days(Array.from({ length: 30 }, (_, i) => 10 + i), (i) => (i % 10 === 9 ? new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10) : null));
    const all = ivStats(pts);
    const some = ivStats(pts, { minDte: 1 });
    if (all.status !== "ok" || some.status !== "ok") return assert.fail("ok expected");
    assert.equal(all.days, 30);
    assert.equal(some.days, 27); // days 10, 20 and 30 expire the same day
  });
});

describe("from the store", () => {
  it("asks for the window's worth of days, newest first, and works them out", async () => {
    const asked: [string, number][] = [];
    const pts = days(Array.from({ length: 25 }, (_, i) => 10 + i)).reverse(); // newest first, as the store gives them
    const reader = { async history(symbol: string, limit: number) { asked.push([symbol, limit]); return pts.slice(0, limit); } };
    const s = await ivStatsFor(reader, "NIFTY", { window: 22 });
    assert.deepEqual(asked, [["NIFTY", 22]]);
    if (s.status !== "ok") return assert.fail("ok expected");
    assert.equal(s.days, 22);
    assert.equal(s.current, 34);
  });
  it("a symbol with a few stored days is not enough data", async () => {
    const reader = { async history() { return days([15, 16, 17]).reverse(); } };
    assert.deepEqual(await ivStatsFor(reader, "TCS"), { status: "not-enough-data", days: 3, needed: 20 });
  });
});
