import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mergeBars, MERGE_OVERLAP_MIN } from "./buildup-merge";
import type { MinuteBar } from "./buildup-window";

/** A day's bars from minute `from` to `to` inclusive, each with a close that says which read it came from. */
const D1 = "2026-11-11";
const D2 = "2026-11-12";
const bar = (m: number, c: number, date = D1): MinuteBar => ({ date, m, o: c, c, v: 10, oi: 1000 + m });
const run = (from: number, to: number, c: number, date = D1): MinuteBar[] => Array.from({ length: to - from + 1 }, (_, i) => bar(from + i, c, date));
const minutes = (bars: MinuteBar[]): number[] => bars.map((b) => b.m);

describe("mergeBars: a live read folded into the bars already held", () => {
  it("appends the minutes after the last held one, and keeps every older held bar as it was", () => {
    const held = run(555, 600, 100); // 09:15 - 10:00
    const merged = mergeBars(held, run(555, 605, 200)); // a read of the whole day so far, six minutes on
    assert.deepEqual(minutes(merged), Array.from({ length: 51 }, (_, i) => 555 + i));
    const cut = 600 - MERGE_OVERLAP_MIN;
    assert.ok(merged.filter((b) => b.m < cut).every((b) => b.c === 100), "old minutes are the held ones, not re-taken");
    assert.ok(merged.filter((b) => b.m >= cut).every((b) => b.c === 200), "the tail is the new read");
  });

  it("a repeated minute: the newer read replaces the held bar (the forming minute moved), and nothing is doubled", () => {
    const held = [...run(555, 598, 100), { ...bar(599, 100), c: 101, v: 5, oi: 1599 }]; // the last bar was still forming
    const merged = mergeBars(held, [...run(555, 598, 100), { ...bar(599, 100), c: 108, v: 40, oi: 1700 }, bar(600, 109)]);
    assert.equal(merged.filter((b) => b.m === 599).length, 1);
    assert.deepEqual(merged.find((b) => b.m === 599), { ...bar(599, 100), c: 108, v: 40, oi: 1700 });
    assert.deepEqual(minutes(merged), Array.from({ length: 46 }, (_, i) => 555 + i));
  });

  it("a gap stays a gap: a minute with no bar is not made up, whichever side of the merge it is on", () => {
    const held = [...run(555, 560, 100), ...run(562, 600, 100).filter((b) => b.m !== 596)]; // 09:21 and 09:56 had no trade
    const incoming = [...run(590, 602, 200).filter((b) => b.m !== 596), bar(605, 200)]; // 09:56 again, and 10:03-04, had none
    const merged = mergeBars(held, incoming);
    const ms = minutes(merged);
    assert.ok(!ms.includes(561) && !ms.includes(596) && !ms.includes(603) && !ms.includes(604));
    assert.deepEqual(ms, [...ms].sort((a, b) => a - b), "still oldest first");
    assert.equal(new Set(ms).size, ms.length, "no minute twice");
    assert.equal(ms[ms.length - 1], 605);
  });

  it("a read that begins after the held bars end leaves the gap between them (nothing fills it)", () => {
    const merged = mergeBars(run(555, 570, 100), run(580, 590, 200));
    assert.ok(!minutes(merged).some((m) => m > 570 && m < 580));
    assert.equal(merged.length, 16 + 11, "every held bar kept (the read had none of those minutes), every new one added");
  });

  it("a session rollover: a read of another day drops the held bars of the day that is over", () => {
    const merged = mergeBars(run(555, 929, 100, D1), run(555, 560, 200, D2));
    assert.ok(merged.every((b) => b.date === D2));
    assert.deepEqual(minutes(merged), [555, 556, 557, 558, 559, 560]);
  });

  it("nothing held: the whole read is taken; nothing read: what is held stays", () => {
    assert.deepEqual(mergeBars(undefined, run(555, 557, 1)), run(555, 557, 1));
    assert.deepEqual(mergeBars([], run(555, 557, 1)), run(555, 557, 1));
    const held = run(555, 557, 1);
    assert.deepEqual(mergeBars(held, []), held);
  });

  it("does not change either argument", () => {
    const held = run(555, 600, 100);
    const incoming = run(590, 610, 200);
    const h = JSON.stringify(held);
    const i = JSON.stringify(incoming);
    mergeBars(held, incoming);
    assert.equal(JSON.stringify(held), h);
    assert.equal(JSON.stringify(incoming), i);
  });
});
