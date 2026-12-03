import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MIN_DTE, DEFAULT_WINDOW, MIN_DAYS, ivStats, ivStatsFor, type IvPoint } from "./iv-rank";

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
  it("days near their expiry are not counted: 25 days with 6 of them 0 to 4 days from expiry are 19, which is not enough", () => {
    const pts = days(Array.from({ length: 25 }, (_, i) => 10 + i), (i) => (i < 6 ? new Date(Date.UTC(2026, 9, 1 + i + (i % 5))).toISOString().slice(0, 10) : null)); // expiry 0 to 4 days after the day
    assert.deepEqual(ivStats(pts), { status: "not-enough-data", days: 19, needed: 20 });
    assert.equal(ivStats(pts, { minDte: 0 }).status, "ok"); // all 25 count when the filter is off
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
  /** 30 days; `dte(i)` is how many days after day i its option expires (null: no expiry) */
  const withDte = (dte: (i: number) => number | null, ivs?: number[]) =>
    days(ivs ?? Array.from({ length: 30 }, (_, i) => 10 + i), (i) => {
      const d = dte(i);
      return d === null ? null : new Date(Date.UTC(2026, 9, 1 + i + d)).toISOString().slice(0, 10);
    });
  const daysOf = (s: ReturnType<typeof ivStats>) => (s.status === "ok" ? s.days : -1);

  it("is on by default, at 5 days", () => assert.equal(DEFAULT_MIN_DTE, 5));
  it("by default leaves out days with fewer than 5 days to expiry: 4 is out, exactly 5 is kept, 6 is kept", () => {
    assert.equal(daysOf(ivStats(withDte(() => 4))), -1); // every day 4 from expiry: nothing left
    assert.equal(daysOf(ivStats(withDte(() => 5))), 30);
    assert.equal(daysOf(ivStats(withDte(() => 6))), 30);
    assert.equal(daysOf(ivStats(withDte((i) => (i < 5 ? 4 : 5)))), 25); // 5 days at 4, left out
    assert.equal(daysOf(ivStats(withDte((i) => (i < 5 ? 0 : 20)))), 25); // an expiry day (0) is left out too
  });
  it("is configurable: 0 keeps every day, and a larger minimum leaves out more", () => {
    const pts = withDte((i) => 29 - i); // day i is 29 - i days from its expiry: 29 ... 0
    assert.equal(daysOf(ivStats(pts, { minDte: 0 })), 30);
    assert.equal(daysOf(ivStats(pts)), 25); // 5 or more: 29 ... 5
    assert.equal(daysOf(ivStats(pts, { minDte: 1 })), 29);
    assert.equal(daysOf(ivStats(pts, { minDte: 10 })), 20); // 29 ... 10
    assert.equal(ivStats(pts, { minDte: 11 }).status, "not-enough-data"); // 19 left
  });
  it("days with no expiry (the VIX) are always kept", () => {
    assert.equal(daysOf(ivStats(withDte(() => null))), 30);
    assert.equal(daysOf(ivStats(withDte(() => null), { minDte: 100 })), 30);
  });
  it("the rank maths use the kept days only: a spike on an expiry day is not the high, unless the filter is off", () => {
    // 29 days at 15 to 28 with an expiry-day spike of 90 as day 10, and today at 20 (no expiry date)
    const ivs = Array.from({ length: 30 }, (_, i) => (i === 9 ? 90 : i === 29 ? 20 : 15 + (i % 14)));
    const pts = withDte((i) => (i === 9 ? 0 : i === 29 ? null : 20), ivs);
    const on = ivStats(pts);
    const off = ivStats(pts, { minDte: 0 });
    if (on.status !== "ok" || off.status !== "ok") return assert.fail("ok expected");
    assert.equal(on.high, 28);
    assert.equal(on.days, 29);
    assert.equal(off.high, 90);
    assert.ok(on.rank > off.rank, "with the spike gone today ranks higher");
  });
  it("the not-enough-data count is of the days left, not of the days stored", () => {
    const s = ivStats(withDte((i) => (i < 11 ? 2 : 9)));
    assert.deepEqual(s, { status: "not-enough-data", days: 19, needed: 20 });
  });
  it("asks for the window's worth of days, newest first, and works them out", async () => {
    const asked: [string, number][] = [];
    const pts = days(Array.from({ length: 25 }, (_, i) => 10 + i)).reverse(); // newest first, as the store gives them
    const reader = { async history(symbol: string, limit: number) { asked.push([symbol, limit]); return pts.slice(0, limit); } };
    const s = await ivStatsFor(reader, "NIFTY", { window: 22, minDte: 0 });
    assert.deepEqual(asked, [["NIFTY", 22]]);
    if (s.status !== "ok") return assert.fail("ok expected");
    assert.equal(s.days, 22);
    assert.equal(s.current, 34);
  });
  it("with the days-to-expiry filter on (the default) it reads twice the window, since the days left out do not count toward it", async () => {
    const asked: number[] = [];
    const reader = { async history(_symbol: string, limit: number) { asked.push(limit); return []; } };
    await ivStatsFor(reader, "NIFTY", { window: 100 });
    await ivStatsFor(reader, "NIFTY", { window: 100, minDte: 0 });
    assert.deepEqual(asked, [200, 100]);
  });
  it("a symbol with a few stored days is not enough data", async () => {
    const reader = { async history() { return days([15, 16, 17]).reverse(); } };
    assert.deepEqual(await ivStatsFor(reader, "TCS"), { status: "not-enough-data", days: 3, needed: 20 });
  });
});
