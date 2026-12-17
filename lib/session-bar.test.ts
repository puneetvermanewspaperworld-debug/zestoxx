import { test } from "node:test";
import assert from "node:assert/strict";
import { INTRADAY_FINAL_AFTER_MIN, dailyMaxAge, finalAt, readBeforeFinal, rowDate, sessionBarDue } from "./chart/sessionBar";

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

test("the last intraday bar is complete two minutes after the close, on a trading day only", () => {
  assert.equal(INTRADAY_FINAL_AFTER_MIN, 2);
  const open = at("2026-11-11T15:29:30+05:30");
  const read = at("2026-11-11T15:29:30+05:30"); // read in the last minute of trading: the 15:25 bar was still filling in
  assert.equal(readBeforeFinal(read, at("2026-11-11T15:31:59+05:30"), true), false, "not yet complete");
  assert.equal(readBeforeFinal(read, at("2026-11-11T15:32:00+05:30"), true), true, "complete: read once more");
  assert.equal(readBeforeFinal(at("2026-11-11T15:32:05+05:30"), at("2026-11-11T16:00:00+05:30"), true), false, "read after that: nothing more to ask");
  assert.equal(readBeforeFinal(open, at("2026-11-11T15:40:00+05:30"), false), false, "daily candles wait for their own, later, moment");
  assert.equal(readBeforeFinal(open, at("2026-11-11T11:00:00+05:30"), true), false, "while the market is open nothing is due");
  assert.equal(readBeforeFinal(at("2026-11-13T15:00:00+05:30"), at("2026-11-14T15:40:00+05:30"), true), false, "a Saturday");
  assert.equal(sessionBarDue(at("2026-11-11T15:32:00+05:30"), INTRADAY_FINAL_AFTER_MIN), "2026-11-11");
  assert.equal(sessionBarDue(at("2026-11-11T15:32:00+05:30")), null, "the daily bar is still not due");
});

test("an intraday answer given before the last bar is complete is not reused past that moment", () => {
  assert.equal(dailyMaxAge(at("2026-11-11T15:31:50+05:30"), 30, INTRADAY_FINAL_AFTER_MIN, 1), 10);
  assert.equal(dailyMaxAge(at("2026-11-11T15:31:59+05:30"), 30, INTRADAY_FINAL_AFTER_MIN, 1), 1);
  assert.equal(dailyMaxAge(at("2026-11-11T15:20:00+05:30"), 30, INTRADAY_FINAL_AFTER_MIN, 1), 30);
  assert.equal(dailyMaxAge(at("2026-11-11T16:00:00+05:30"), 30, INTRADAY_FINAL_AFTER_MIN, 1), 30);
});
