import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { ChainRow } from "./options";
import { LEVELS_NOTE, NO_LEVEL_REASON, WINDOW_CAP_PCT, WINDOW_FALLBACK_PCT, WINDOW_FLOOR_PCT, daysToExpiryAt, distanceText, levelsLine, oiLevels, oiWindow, windowText } from "./oi-levels";
import { chainSourceTag } from "./chain-source";

/** a chain row with only the open interest filled in: that is all the rule reads */
const row = (strike: number, callOi: number, putOi: number): ChainRow => {
  const leg = (oi: number) => ({ ltp: 1, oi, oiChange: 0, volume: 1, iv: 0, delta: 0, gamma: 0, theta: 0, vega: 0, bid: 0, ask: 0 }) as unknown as ChainRow["call"];
  return { strike, call: leg(callOi), put: leg(putOi) };
};
const SPOT = 25000;

test("the window is two standard deviations to expiry: spot x IV x sqrt(days / 365), twice", () => {
  // 13.26% IV, 5.06 days to expiry: the figure in the review of the old reading
  const w = oiWindow(13.26, 5.06);
  assert.equal(w.basis, "iv");
  assert.ok(Math.abs(w.pct - 2 * 13.26 * Math.sqrt(5.06 / 365)) < 1e-9);
  assert.ok(Math.abs(w.pct - 3.12) < 0.01);
  // a month out the same IV is a wider window
  assert.ok(Math.abs(oiWindow(13.26, 30).pct - 2 * 13.26 * Math.sqrt(30 / 365)) < 1e-9);
});

test("the window is never narrower than 1.5% or wider than 8%", () => {
  assert.equal(oiWindow(10, 0.2).pct, WINDOW_FLOOR_PCT, "a day to go and low IV: the floor");
  assert.equal(oiWindow(10, 0).pct, WINDOW_FLOOR_PCT, "the expiry day itself");
  assert.equal(oiWindow(60, 90).pct, WINDOW_CAP_PCT, "a long expiry and high IV: the cap");
  assert.equal(WINDOW_FLOOR_PCT, 1.5);
  assert.equal(WINDOW_CAP_PCT, 8);
  // inside the limits it is the formula, to the digit
  const mid = oiWindow(15, 10);
  assert.ok(mid.pct > 1.5 && mid.pct < 8);
});

test("without an ATM IV the window is a fixed 3%, and it says so", () => {
  for (const iv of [null, undefined, 0, -1, NaN]) {
    const w = oiWindow(iv as number | null, 5);
    assert.deepEqual(w, { pct: 3, basis: "fallback" });
  }
  assert.equal(WINDOW_FALLBACK_PCT, 3);
  assert.match(windowText({ pct: 3, basis: "fallback" }), /ATM IV is not available/);
  assert.match(windowText({ pct: 3, basis: "fallback" }), /3%/);
  assert.match(windowText(oiWindow(13.26, 5.06)), /3\.1% of the spot/);
  // the reasoning (two standard deviations to expiry, from the ATM IV) is in the FAQ: the line keeps the figure only
  assert.doesNotMatch(windowText(oiWindow(13.26, 5.06)), /standard deviations/);
});

test("a call strike below the spot is never the highest call OI, and a put strike above it is never the highest put OI", () => {
  // the largest call OI of all is BELOW the spot, the largest put OI of all is ABOVE it
  const rows = [row(24800, 900, 100), row(24900, 100, 400), row(25000, 200, 200), row(25100, 300, 950), row(25200, 500, 100)];
  const l = oiLevels(rows, SPOT, 13, 5)!;
  assert.equal(l.call.top!.strike, 25200, "calls: only 25000 and above");
  assert.equal(l.call.second!.strike, 25100);
  assert.equal(l.put.top!.strike, 24900, "puts: only 25000 and below");
  assert.equal(l.put.second!.strike, 25000);
  for (const x of [l.call.top, l.call.second]) assert.ok(x!.strike >= SPOT);
  for (const x of [l.put.top, l.put.second]) assert.ok(x!.strike <= SPOT);
});

test("the strike at the spot counts on both sides", () => {
  const l = oiLevels([row(25000, 700, 800), row(25100, 100, 100), row(24900, 100, 100)], SPOT, 13, 5)!;
  assert.equal(l.call.top!.strike, 25000);
  assert.equal(l.put.top!.strike, 25000);
  assert.equal(l.call.top!.pct, 0);
});

test("strikes outside the window are ignored, however much open interest they hold", () => {
  // IV 13, 5 days: the window is about 3.0% of 25,000, that is about 760
  const w = oiWindow(13, 5).pct;
  assert.ok(w > 2.9 && w < 3.1);
  const rows = [row(27000, 99_000_000, 0), row(23000, 0, 99_000_000), row(25700, 9000, 0), row(25400, 500, 0), row(24300, 0, 9000), row(24600, 0, 600)];
  const l = oiLevels(rows, SPOT, 13, 5)!;
  assert.deepEqual([l.call.top!.strike, l.call.second!.strike], [25700, 25400], "27000 (8% away) is not read");
  assert.deepEqual([l.put.top!.strike, l.put.second!.strike], [24300, 24600], "23000 (8% away) is not read");
});

test("the edge of the window: inside is read, a hair outside is not", () => {
  const w = oiWindow(13, 5).pct;
  const edge = SPOT * (1 + w / 100);
  const inside = Math.floor(edge) ; // a strike just inside
  const outside = Math.ceil(edge) + 1; // and one just outside
  const l = oiLevels([row(inside, 1000, 0), row(outside, 5000, 0)], SPOT, 13, 5)!;
  assert.equal(l.call.top!.strike, inside);
  assert.equal(l.call.second, null, "the one outside is not shown as a second level either");
});

test("with no strike in the window the side has no level: never a far-away strike in its place", () => {
  const rows = [row(30000, 5000, 0), row(20000, 0, 5000)]; // 20% away each way
  const l = oiLevels(rows, SPOT, 13, 5)!;
  assert.deepEqual([l.call.top, l.call.second, l.put.top, l.put.second], [null, null, null, null]);
  assert.equal(levelsLine(l), "Highest put OI -- · Highest call OI --");
  assert.equal(NO_LEVEL_REASON, "No open interest within the usual range");
  // zero open interest in the window is none too
  const zero = oiLevels([row(25100, 0, 0), row(24900, 0, 0)], SPOT, 13, 5)!;
  assert.equal(zero.call.top, null);
  assert.equal(zero.put.top, null);
});

test("one side can be empty while the other is not", () => {
  const l = oiLevels([row(25100, 800, 0), row(24900, 0, 0)], SPOT, 13, 5)!;
  assert.equal(l.call.top!.strike, 25100);
  assert.equal(l.put.top, null);
});

test("with no ATM IV the 3% window is used, and a strike 3.5% away is out of it", () => {
  const rows = [row(25800, 5000, 0), row(25500, 100, 0)]; // 3.2% and 2.0%
  const l = oiLevels(rows, SPOT, null, 5)!;
  assert.equal(l.window.basis, "fallback");
  assert.equal(l.call.top!.strike, 25500);
});

test("the highest comes first; a tie goes to the strike nearer the spot", () => {
  const l = oiLevels([row(25200, 700, 0), row(25100, 700, 0), row(25300, 900, 0)], SPOT, 20, 10)!;
  assert.deepEqual([l.call.top!.strike, l.call.second!.strike], [25300, 25100]);
  const p = oiLevels([row(24800, 0, 500), row(24900, 0, 500)], SPOT, 20, 10)!;
  assert.equal(p.put.top!.strike, 24900);
});

test("the distance from the spot, in words", () => {
  assert.equal(distanceText(0.9), "0.9% above");
  assert.equal(distanceText(-2.9), "2.9% below");
  assert.equal(distanceText(0), "at the spot");
  assert.equal(distanceText(0.04), "at the spot");
  assert.equal(distanceText(-0.049), "at the spot");
  assert.equal(distanceText(NaN), "at the spot");
  const l = oiLevels([row(25225, 100, 0), row(24275, 0, 100)], SPOT, 20, 10)!;
  assert.equal(distanceText(l.call.top!.pct), "0.9% above");
  assert.equal(distanceText(l.put.top!.pct), "2.9% below");
});

test("a spot that is not a price gives nothing", () => {
  assert.equal(oiLevels([row(25000, 1, 1)], 0, 13, 5), null);
  assert.equal(oiLevels([row(25000, 1, 1)], NaN, 13, 5), null);
});

test("days to expiry run to 15:30 on the expiry day", () => {
  const noon = Date.parse("2026-11-11T12:00:00+05:30");
  assert.ok(Math.abs(daysToExpiryAt("2026-11-12", noon) - 1.1458333) < 1e-6);
  assert.equal(daysToExpiryAt("2026-11-11", Date.parse("2026-11-11T16:00:00+05:30")), 0, "after the close of the day");
  assert.equal(daysToExpiryAt("not a date", noon), 0);
});

test("the plain note", () => {
  assert.equal(LEVELS_NOTE, "Where the most contracts are open. Not a price floor or ceiling.");
});

test("the source tag: a simulated chain is never live, and a closed market is the last session's", () => {
  const traded = { call: { volume: 10 }, put: { volume: 10 } };
  assert.equal(chainSourceTag("simulated", true, traded)!.text, "Simulated");
  assert.equal(chainSourceTag("simulated", false, traded)!.text, "Simulated");
  assert.equal(chainSourceTag("simulated", null, traded)!.text, "Simulated");
  assert.equal(chainSourceTag("live", true, traded)!.text, "Live");
  assert.equal(chainSourceTag("live", false, traded)!.text, "Market closed");
  assert.match(chainSourceTag("live", false, traded)!.why, /last session/);
  assert.equal(chainSourceTag("live", true, { call: { volume: 0 }, put: { volume: 0 } })!.text, "Prices may be old");
  assert.equal(chainSourceTag("live", null, traded), null, "unknown state: no tag, not a guess");
});

test("none of the Options screens still calls the open-interest levels support or resistance", () => {
  const root = path.resolve(__dirname, "..");
  for (const f of ["components/chain/ChainView.tsx", "components/OptionsStatsStrip.tsx", "components/OiChangeChart.tsx", "lib/oi-levels.ts"]) {
    const text = fs.readFileSync(path.join(root, f), "utf8");
    // (the file that explains the change says the words once, in its own comment)
    const body = f === "lib/oi-levels.ts" ? text.replace(/\/\*\*[\s\S]*?\*\//g, "") : text;
    assert.doesNotMatch(body, /["'`>]\s*(Support|Resistance)\b/, f);
    assert.doesNotMatch(body, /\b(secondary (support|resistance)|support level|resistance level)\b/i, f);
  }
});
