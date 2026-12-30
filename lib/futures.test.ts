import test from "node:test";
import assert from "node:assert/strict";
import { FUTURES_BUILDUP_TEXT, STALE_AFTER_MS, futuresBuildup, hasFuturesCard, isStale, monthName, oiChange, premium, rolloverPct } from "./futures";

const day = (ms: number) => new Date(ms + 19_800_000).toISOString().slice(0, 10);

test("the four states follow price and open interest against the previous close", () => {
  assert.equal(futuresBuildup(10, 100), "long-buildup");
  assert.equal(futuresBuildup(10, -100), "short-covering");
  assert.equal(futuresBuildup(-10, 100), "short-buildup");
  assert.equal(futuresBuildup(-10, -100), "long-unwinding");
});

test("zero or missing price or open interest change gives no state", () => {
  assert.equal(futuresBuildup(0, 100), null);
  assert.equal(futuresBuildup(10, 0), null);
  assert.equal(futuresBuildup(null, 100), null);
  assert.equal(futuresBuildup(10, null), null);
  assert.equal(futuresBuildup(Number.NaN, 5), null);
});

test("every state has a sentence", () => {
  for (const k of ["long-buildup", "short-covering", "short-buildup", "long-unwinding"] as const) assert.ok(FUTURES_BUILDUP_TEXT[k].length > 10);
});

test("premium is futures minus spot, and a negative one is a discount", () => {
  const p = premium(25260, 25112.35)!;
  assert.ok(Math.abs(p.points - 147.65) < 1e-9);
  assert.ok(Math.abs(p.pct - (147.65 / 25112.35) * 100) < 1e-9);
  assert.equal(p.discount, false);
  const d = premium(25000, 25100)!;
  assert.equal(d.points, -100);
  assert.equal(d.discount, true);
});

test("premium needs both prices above zero", () => {
  assert.equal(premium(null, 25000), null);
  assert.equal(premium(25000, null), null);
  assert.equal(premium(0, 25000), null);
  assert.equal(premium(25000, 0), null);
});

test("rollover is next plus far over all three, and null when a month is missing", () => {
  assert.equal(rolloverPct([12_000_000, 800_000, 60_000]), ((800_000 + 60_000) / (12_000_000 + 800_000 + 60_000)) * 100);
  assert.equal(rolloverPct([50, 30, 20]), 50);
  assert.equal(rolloverPct([100, 0, 0]), 0);
  assert.equal(rolloverPct([null, 30, 20]), null);
  assert.equal(rolloverPct([50, 30]), null);
  assert.equal(rolloverPct([0, 0, 0]), null);
  assert.equal(rolloverPct([-1, 30, 20]), null);
});

test("open interest change is against the previous close and needs a previous figure", () => {
  const c = oiChange(12_020_645, 11_392_030)!;
  assert.equal(c.change, 628_615);
  assert.ok(Math.abs(c.pct - 5.518) < 0.01);
  assert.equal(oiChange(100, 0), null);
  assert.equal(oiChange(100, null), null);
  assert.equal(oiChange(null, 100), null);
  assert.equal(oiChange(80, 100)!.change, -20);
});

test("a figure is stale after ten minutes while the market is open, and when it is not from the latest session after the close", () => {
  const t = Date.UTC(2026, 11, 30, 9, 0); // 14:30 IST on 30 Dec 2026
  assert.equal(isStale(t, t + 60_000, true, "2026-12-30", day), false);
  assert.equal(isStale(t, t + STALE_AFTER_MS + 1, true, "2026-12-30", day), true);
  assert.equal(isStale(t, t + 5 * 3_600_000, false, "2026-12-30", day), false);
  assert.equal(isStale(t, t + 24 * 3_600_000, false, "2026-12-31", day), true);
  assert.equal(isStale(null, t, true, "2026-12-30", day), true);
  assert.equal(isStale(0, t, false, "2026-12-30", day), true);
});

test("the card is for Nifty and Bank Nifty only", () => {
  assert.equal(hasFuturesCard("NIFTY"), true);
  assert.equal(hasFuturesCard("BANKNIFTY"), true);
  assert.equal(hasFuturesCard("FINNIFTY"), false);
  assert.equal(hasFuturesCard("RELIANCE"), false);
});

test("month names come from the expiry date", () => {
  assert.equal(monthName("2027-01-25"), "Jan");
  assert.equal(monthName("2027-03-30"), "Mar");
});
