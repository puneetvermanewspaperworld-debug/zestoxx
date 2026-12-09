import { test } from "node:test";
import assert from "node:assert/strict";
import { LAST_QUOTES_KEY, fmtQuoteTime, mergeSavedQuotes, parseSavedQuotes, readSavedQuotes, writeSavedQuotes, type SavedQuote } from "./last-quotes";

const q = (price: number, at: number, changePct: number | null = 0.4): SavedQuote => ({ price, changePct, at });
const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

test("what is written is what is read back; anything malformed is dropped, never shown", () => {
  const s = store();
  writeSavedQuotes({ NIFTY50: q(25698.9, 1_000), BTC: q(46376, 2_000, null) }, s);
  assert.deepEqual(readSavedQuotes(s), { NIFTY50: q(25698.9, 1_000), BTC: q(46376, 2_000, null) });
  const bad = JSON.stringify({ A: q(1, 1), B: { price: 0, changePct: 1, at: 5 }, C: { price: "9", changePct: 1, at: 5 }, D: { price: 5, changePct: 1 }, E: null, F: q(Infinity, 1) });
  assert.deepEqual(Object.keys(parseSavedQuotes(bad)), ["A"]);
  assert.deepEqual(parseSavedQuotes("not json"), {});
  assert.deepEqual(parseSavedQuotes(null), {});
  assert.deepEqual(readSavedQuotes(null), {});
  s.m.set(LAST_QUOTES_KEY, "[1,2]");
  assert.deepEqual(readSavedQuotes(s), {});
});

test("a newer quote replaces an older one, and only the newest rows are kept", () => {
  const merged = mergeSavedQuotes({ A: q(1, 10), B: q(2, 20) }, { A: q(3, 30) });
  assert.equal(merged.A.price, 3);
  assert.equal(merged.B.price, 2);
  const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`S${i}`, q(1 + i, i)]));
  const kept = mergeSavedQuotes(many, {}, 80);
  assert.equal(Object.keys(kept).length, 80);
  assert.ok("S99" in kept && !("S0" in kept));
});

test("a quote's time is shown in IST: the clock time today, the weekday and time for an earlier day", () => {
  const now = Date.parse("2026-12-06T09:00:00Z"); // 14:30 IST on Sunday 6 Dec
  assert.equal(fmtQuoteTime(Date.parse("2026-12-06T06:00:00Z"), now), "11:30");
  assert.equal(fmtQuoteTime(Date.parse("2026-12-04T10:00:00Z"), now), "Fri 15:30");
  // 23:00 UTC on the 5th is 04:30 IST on the 6th: today
  assert.equal(fmtQuoteTime(Date.parse("2026-12-05T23:00:00Z"), now), "04:30");
});

import { QUOTE_CURRENT_MS, isCurrentQuote, quoteStamp } from "./last-quotes";

test("a quote that is not current is labelled with the time it was true: the feed's own time when there is one, else when this device received it, never 'last seen'", () => {
  const now = Date.parse("2026-12-08T04:40:00Z"); // 10:10 IST
  const at = Date.parse("2026-12-08T04:34:00Z"); // 10:04 IST
  assert.equal(quoteStamp({ at }, now), "received 10:04");
  assert.equal(quoteStamp({ at, feedAt: Date.parse("2026-12-08T04:33:20Z") }, now), "as of 10:03");
  assert.ok(!/last seen/.test(quoteStamp({ at }, now)));
});

test("a quote only seconds old is current and carries no label; one past the limit does", () => {
  const now = Date.parse("2026-12-08T04:40:00Z");
  assert.ok(isCurrentQuote({ at: now - 5_000 }, now));
  assert.ok(isCurrentQuote({ at: now - QUOTE_CURRENT_MS }, now));
  assert.ok(!isCurrentQuote({ at: now - QUOTE_CURRENT_MS - 1 }, now));
  // the feed's time decides when there is one: a quote received just now about a trade a minute ago is not current
  assert.ok(!isCurrentQuote({ at: now - 1_000, feedAt: now - 60_000 }, now));
});

test("a saved quote may carry the feed's time, and a malformed one is dropped", () => {
  const ok = parseSavedQuotes(JSON.stringify({ A: { price: 1, changePct: null, at: 5, feedAt: 4 }, B: { price: 1, changePct: null, at: 5, feedAt: "x" } }));
  assert.deepEqual(Object.keys(ok), ["A"]);
});
