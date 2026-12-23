import { test } from "node:test";
import assert from "node:assert/strict";
import { clippedAtLeft, clippedAtRight, edgeSafeLabel, labelHalfWidth } from "./chart/axis-labels";

// kinds, as the chart library numbers them: 0 Year, 1 Month, 2 DayOfMonth, 3 Time, 4 TimeWithSeconds
const YEAR = 0;
const MONTH = 1;
const DAY = 2;
const TIME = 3;
const TIME_SECONDS = 4;

test("a label whose centre is nearer the left edge than half its width would be cut", () => {
  assert.equal(clippedAtLeft(0, TIME), true);
  assert.equal(clippedAtLeft(10, TIME), true); // "09:30" is about 30 px wide: 15 px of it would be left of the edge
  assert.equal(clippedAtLeft(10, MONTH), true); // "Oct" (bold), as on the daily chart
  assert.equal(clippedAtLeft(-5, DAY), true);
});

test("a label that fits is kept, whatever its kind", () => {
  assert.equal(clippedAtLeft(60, TIME), false);
  assert.equal(clippedAtLeft(60, TIME_SECONDS), false);
  assert.equal(clippedAtLeft(40, YEAR), false);
  assert.equal(clippedAtLeft(40, MONTH), false);
  assert.equal(clippedAtLeft(25, DAY), false);
});

test("the widest the labels are, the farther from the edge they must be", () => {
  const needed = (kind: number) => {
    let x = 0;
    while (clippedAtLeft(x, kind)) x++;
    return x;
  };
  assert.ok(needed(DAY) < needed(MONTH));
  assert.ok(needed(MONTH) < needed(TIME));
  assert.ok(needed(TIME) < needed(TIME_SECONDS));
  // and each is at least half of a real label: "09:30" at 12 px is about 31 px wide, "2026" bold about 33, "Nov" bold about 28
  assert.ok(needed(TIME) >= 16);
  assert.ok(needed(YEAR) >= 17);
  assert.ok(needed(MONTH) >= 14);
});

test("a label's own text sets its width when it is known (a Renko brick's date)", () => {
  assert.equal(labelHalfWidth(DAY, "12 Nov 2026"), Math.ceil(11 * 3.8));
  assert.equal(clippedAtLeft(30, DAY, "12 Nov 2026"), true);
  assert.equal(clippedAtLeft(60, DAY, "12 Nov 2026"), false);
});

test("an unknown position never drops a label", () => {
  assert.equal(clippedAtLeft(null, TIME), false);
  assert.equal(clippedAtLeft(undefined, TIME), false);
  assert.equal(clippedAtLeft(Number.NaN, TIME), false);
});

test("the formatter answers: the text, the library's own (null), or nothing (an empty string) for one the edge would cut", () => {
  assert.equal(edgeSafeLabel(80, TIME, null), null);
  assert.equal(edgeSafeLabel(80, DAY, "12 Nov 2026"), "12 Nov 2026");
  assert.equal(edgeSafeLabel(3, TIME, null), "");
  assert.equal(edgeSafeLabel(3, DAY, "12 Nov 2026"), "");
  assert.equal(edgeSafeLabel(null, TIME, null), null);
});

test("a label whose centre is nearer the right edge than half its width would be cut by the price axis", () => {
  const plot = 300;
  assert.equal(clippedAtRight(plot, plot, TIME), true);
  assert.equal(clippedAtRight(plot - 10, plot, TIME), true); // "13:30" is about 30 px wide: 15 px of it would lie beyond the edge
  assert.equal(clippedAtRight(plot - 10, plot, MONTH), true);
  assert.equal(clippedAtRight(plot + 5, plot, DAY), true);
});

test("a label that fits before the right edge is kept, and the width must be known to drop one", () => {
  assert.equal(clippedAtRight(240, 300, TIME), false);
  assert.equal(clippedAtRight(240, 300, TIME_SECONDS), false);
  assert.equal(clippedAtRight(280, 300, DAY), false);
  for (const w of [null, undefined, 0, -1, Number.NaN]) assert.equal(clippedAtRight(299, w, TIME), false);
  for (const x of [null, undefined, Number.NaN]) assert.equal(clippedAtRight(x, 300, TIME), false);
});

test("the right edge is as strict as the left one: the same distance from either edge decides the same way", () => {
  for (const kind of [YEAR, MONTH, DAY, TIME, TIME_SECONDS]) {
    for (let d = 0; d < 40; d++) assert.equal(clippedAtRight(300 - d, 300, kind), clippedAtLeft(d, kind));
  }
});

test("the tick formatter drops a label cut at either edge and keeps the rest", () => {
  assert.equal(edgeSafeLabel(295, TIME, "13:30", 300), "");
  assert.equal(edgeSafeLabel(5, TIME, "09:30", 300), "");
  assert.equal(edgeSafeLabel(150, TIME, "11:00", 300), "11:00");
  assert.equal(edgeSafeLabel(295, TIME, "13:30"), "13:30"); // no width given: only the left edge is checked
  assert.equal(edgeSafeLabel(295, TIME, null, 300), "");
  assert.equal(edgeSafeLabel(150, TIME, null, 300), null); // the library's own text
});
