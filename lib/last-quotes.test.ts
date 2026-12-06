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
