import { test } from "node:test";
import assert from "node:assert/strict";
import { impliedMove, impliedMoveBasis, impliedMoveFigure } from "./implied-move";
import { ivRankView } from "./iv-rank-text";
import type { ChainRow, OptionLeg } from "./options";

const leg = (ltp: number): OptionLeg => ({ ltp, prevClose: ltp, oi: 1000, prevOi: 1000, volume: 100, iv: 15 });
const row = (strike: number, call: number, put: number): ChainRow => ({ strike, call: leg(call), put: leg(put) });
const rows = [row(24700, 190, 85), row(24750, 160, 105), row(24800, 130, 128.4), row(24850, 105, 152), row(24900, 82, 180)];

test("the implied move is the at-the-money call and put together, as a share of the spot", () => {
  const m = impliedMove(rows, 24810)!;
  assert.equal(m.strike, 24800); // the strike nearest the spot
  assert.equal(m.call, 130);
  assert.equal(m.put, 128.4);
  assert.ok(Math.abs(m.straddle - 258.4) < 1e-9);
  assert.ok(Math.abs(m.pct - (258.4 / 24810) * 100) < 1e-9);
  assert.ok(Math.abs(m.low - (24810 - 258.4)) < 1e-9 && Math.abs(m.high - (24810 + 258.4)) < 1e-9);
  assert.equal(impliedMoveFigure(m), "±₹258.40 (±1.04%)");
});

test("the basis says which strike, which prices, which expiry, and that it is not a forecast", () => {
  const text = impliedMoveBasis(impliedMove(rows, 24810)!, "17 Nov 2026");
  assert.match(text, /24,800 straddle for the 17 Nov 2026 expiry/);
  assert.match(text, /call ₹130\.00 \+ put ₹128\.40 = ₹258\.40/);
  assert.match(text, /not a forecast/);
});

test("no figure is made up: a missing price on either leg, no strikes, or no spot gives none", () => {
  assert.equal(impliedMove([row(24800, 130, 0)], 24800), null, "the put has not traded");
  assert.equal(impliedMove([row(24800, 0, 128)], 24800), null, "the call has not traded");
  assert.equal(impliedMove([row(24800, Number.NaN, 128)], 24800), null);
  assert.equal(impliedMove([], 24800), null);
  assert.equal(impliedMove(rows, 0), null);
  // the strike nearest the spot is the one used, even when its neighbour has prices and it has none
  assert.equal(impliedMove([row(24800, 0, 0), row(24850, 100, 100)], 24805), null);
});

test("IV rank: the figure with its basis; before 20 days, how many there are; otherwise '--' and why", () => {
  const ok = ivRankView({ status: "ok", percentile: 80, rank: 61.4, days: 120, date: "2026-12-11", current: 13.26, low: 9.1, high: 18.9 }, false);
  assert.equal(ok.state, "ok");
  assert.equal(ok.value, "61");
  assert.match(ok.basis, /13\.26 on 2026-12-11/);
  assert.match(ok.basis, /lowest \(9\.10\) and highest \(18\.90\) of 120 stored days/);
  const building = ivRankView({ status: "not-enough-data", days: 7, needed: 20 }, false);
  assert.equal(building.state, "building");
  assert.equal(building.value, "Building history: 7 days");
  assert.equal(ivRankView({ status: "not-enough-data", days: 1, needed: 20 }, false).value, "Building history: 1 day");
  for (const r of [null, { status: "unavailable" } as const]) {
    const none = ivRankView(r, false);
    assert.deepEqual([none.state, none.value], ["none", "--"]);
  }
  assert.deepEqual([ivRankView({ status: "not-enough-data", days: 7, needed: 20 }, true).state, ivRankView(null, true).value], ["none", "--"], "a simulated chain has no history to rank against");
});
