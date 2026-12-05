import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { annotateExpiries, calendarEntries, coverageNote, fmtAway, fmtDay, splitEntries, usualWeekday } from "./expiry-calendar";
import { HOLIDAYS, SPECIAL_SESSIONS } from "./market-calendar";

// Nifty's weekly expiries as the feed would give them on Mon 2 Nov 2026. Tue 10 Nov (Diwali-Balipratipada) and Tue 24 Nov (Guru Nanak) are holidays,
// so the feed has the Mondays before them.
const NOVEMBER = ["2026-11-03", "2026-11-09", "2026-11-17", "2026-11-23", "2026-12-01"];

describe("usualWeekday", () => {
  it("is the weekday most dates fall on, even with a shifted one among them", () => {
    assert.equal(usualWeekday(NOVEMBER), 2); // Tuesday
  });
  it("is null with fewer than three dates, or when no weekday clearly leads", () => {
    assert.equal(usualWeekday(["2026-11-03", "2026-11-09"]), null);
    assert.equal(usualWeekday(["2026-11-03", "2026-11-09", "2026-11-17", "2026-11-23"]), null); // 2 Tuesdays, 2 Mondays
    assert.equal(usualWeekday(["2026-11-03", "2026-11-09", "2026-11-12"]), null); // every weekday different
  });
});

describe("annotateExpiries", () => {
  const rows = annotateExpiries(NOVEMBER, "2026-11-02");
  it("marks Mon 9 Nov as moved from Tue 10 Nov, naming the holiday", () => {
    assert.deepEqual(rows[1].movedFrom, { date: "2026-11-10", holiday: "Diwali-Balipratipada" });
  });
  it("marks Mon 23 Nov as moved from Tue 24 Nov", () => {
    assert.deepEqual(rows[3].movedFrom, { date: "2026-11-24", holiday: "Prakash Gurpurb Sri Guru Nanak Dev" });
  });
  it("leaves the ordinary Tuesdays alone, and counts the days from today", () => {
    assert.equal(rows[0].movedFrom, null);
    assert.equal(rows[2].movedFrom, null);
    assert.deepEqual(rows.map((r) => r.daysAway), [1, 7, 15, 21, 29]);
    assert.equal(rows[0].weekday, "Tuesday");
  });
  it("gives no reason for a date that merely differs from the usual weekday", () => {
    // Wed 2 Dec: the Tuesday after it, 8 Dec, is not a holiday. Nothing supports a reason, so none is given.
    const r = annotateExpiries(["2026-12-01", "2026-12-02", "2026-12-15", "2026-12-22"], "2026-11-30");
    assert.equal(r[1].movedFrom, null);
  });
  it("needs the holiday to be the day the expiry would have been on: Fri 6 Nov is not Tue 10 Nov's move", () => {
    const r = annotateExpiries(["2026-11-03", "2026-11-06", "2026-11-17", "2026-12-01"], "2026-11-02");
    assert.equal(r[1].movedFrom, null);
  });
  it("flags a feed date that the holiday list has as a holiday, instead of hiding the disagreement", () => {
    const r = annotateExpiries(["2026-10-13", "2026-10-20", "2026-10-27"], "2026-10-12");
    assert.equal(r[1].onHoliday, "Dussehra");
    assert.equal(r[0].onHoliday, null);
  });
  it("does not claim holidays outside the year the list covers", () => {
    const r = annotateExpiries(["2027-01-05", "2027-01-12", "2027-01-19"], "2026-12-30");
    assert.deepEqual(r.map((x) => [x.movedFrom, x.onHoliday]), [[null, null], [null, null], [null, null]]);
  });
  it("works without a usual weekday: no moves are claimed from two dates", () => {
    const r = annotateExpiries(["2026-11-09", "2026-11-17"], "2026-11-02");
    assert.equal(r[0].movedFrom, null);
  });
});

describe("calendarEntries", () => {
  const entries = calendarEntries();
  it("has every date of the holiday table once, soonest first, with the weekday the table's date has", () => {
    assert.deepEqual(entries.map((e) => e.date), Object.keys(HOLIDAYS).sort());
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    for (const e of entries) assert.equal(e.weekday, days[new Date(`${e.date}T00:00:00Z`).getUTCDay()]);
  });
  it("shows the Muhurat session on Diwali Laxmi Pujan as a special session with its hours", () => {
    const m = entries.find((e) => e.date === "2026-11-08")!;
    assert.equal(m.kind, "special");
    assert.equal(m.hours, "14:20–15:40");
    assert.match(m.name, /Diwali Laxmi Pujan/);
    assert.match(m.name, new RegExp(SPECIAL_SESSIONS["2026-11-08"].label));
  });
  it("marks a holiday that falls on a weekend, and none that falls on a weekday", () => {
    assert.equal(entries.find((e) => e.date === "2026-02-15")!.weekend, true); // Sunday
    assert.equal(entries.find((e) => e.date === "2026-03-21")!.weekend, true); // Saturday
    assert.equal(entries.find((e) => e.date === "2026-04-03")!.weekend, false); // Friday
  });
  it("splits at today: a day that is today is still upcoming", () => {
    const s = splitEntries(entries, "2026-12-05");
    assert.deepEqual(s.upcoming.map((e) => e.date), ["2026-12-25"]);
    assert.equal(s.past.length, entries.length - 1);
    assert.equal(splitEntries(entries, "2026-12-25").upcoming.length, 1);
    assert.equal(splitEntries(entries, "2027-01-04").upcoming.length, 0);
  });
});

describe("coverageNote", () => {
  it("states the year the list covers and when it was last checked", () => {
    const n = coverageNote("2026-12-05");
    assert.equal(n.coversToday, true);
    assert.match(n.text, /2026/);
    assert.match(n.text, /7 Nov 2026/);
  });
  it("says so when today is outside that year", () => {
    const n = coverageNote("2027-01-04");
    assert.equal(n.coversToday, false);
    assert.match(n.text, /outside that year/);
  });
});

describe("formatting", () => {
  it("writes a day as weekday, day and month", () => {
    assert.equal(fmtDay("2026-11-09"), "Mon 9 Nov");
    assert.equal(fmtDay("2026-11-09", true), "Mon 9 Nov 2026");
  });
  it("says how far away a date is", () => {
    assert.equal(fmtAway(0), "today");
    assert.equal(fmtAway(1), "tomorrow");
    assert.equal(fmtAway(6), "in 6 days");
  });
});
