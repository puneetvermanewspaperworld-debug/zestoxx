import { test } from "node:test";
import assert from "node:assert/strict";
import { dailyMaxAge, finalAt, readBeforeFinal, rowDate, sessionBarDue } from "./chart/sessionBar";

const at = (iso: string): number => Date.parse(iso);

test("the day's bar is due fifteen minutes after the close, on a trading day only", () => {
  assert.equal(sessionBarDue(at("2026-11-11T15:44:59+05:30")), null);
  assert.equal(sessionBarDue(at("2026-11-11T15:45:00+05:30")), "2026-11-11");
  assert.equal(sessionBarDue(at("2026-11-11T22:00:00+05:30")), "2026-11-11");
  assert.equal(sessionBarDue(at("2026-11-11T11:00:00+05:30")), null, "not while the market is open");
  assert.equal(sessionBarDue(at("2026-11-11T08:00:00+05:30")), null, "not before it opens");
  assert.equal(sessionBarDue(at("2026-11-14T16:30:00+05:30")), null, "a Saturday");
  assert.equal(finalAt("2026-11-14"), null);
});

test("candles read before the bar was due are read once more, and only once", () => {
  const readEarly = at("2026-11-11T15:25:00+05:30");
  assert.equal(readBeforeFinal(readEarly, at("2026-11-11T15:40:00+05:30")), false, "not yet due");
  assert.equal(readBeforeFinal(readEarly, at("2026-11-11T15:46:00+05:30")), true);
  assert.equal(readBeforeFinal(at("2026-11-11T15:46:00+05:30"), at("2026-11-11T16:30:00+05:30")), false, "read after it was due: nothing more to ask");
  assert.equal(readBeforeFinal(at("2026-11-10T20:00:00+05:30"), at("2026-11-11T11:00:00+05:30")), false, "while the market is open nothing is due");
});

test("an answer given before the bar is due is not reused past that moment", () => {
  assert.equal(dailyMaxAge(at("2026-11-11T15:40:00+05:30")), 305);
  assert.equal(dailyMaxAge(at("2026-11-11T11:00:00+05:30")), 600);
  assert.equal(dailyMaxAge(at("2026-11-11T15:44:50+05:30")), 30);
  assert.equal(dailyMaxAge(at("2026-11-11T16:00:00+05:30")), 600);
  assert.equal(dailyMaxAge(at("2026-11-14T10:00:00+05:30")), 600);
});

test("a feed row's date", () => {
  assert.equal(rowDate(["2026-12-10T00:00:00+05:30", 1, 2, 3, 4, 5, 0]), "2026-12-10");
  assert.equal(rowDate(null), null);
  assert.equal(rowDate([5]), null);
});
