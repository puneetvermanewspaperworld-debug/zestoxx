import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { oiChangeChart, stateTotal } from "./oi-change";
import { simulateChain, type ChainRow, type OptionLeg } from "./options";

// a leg that traded: price 100 -> `ltp`, OI `prevOi` -> `oi`
const leg = (ltp: number, oi: number, o: Partial<OptionLeg> = {}): OptionLeg => ({ ltp, prevClose: 100, oi, prevOi: 1000, volume: 500, iv: 15, ...o });
const row = (strike: number, call: OptionLeg, put: OptionLeg): ChainRow => ({ strike, call, put });
const flat = leg(100, 1000);
/** nine strikes 100..180 step 10, every leg unchanged except what a test sets */
const base = (): ChainRow[] => [100, 110, 120, 130, 140, 150, 160, 170, 180].map((k) => row(k, flat, flat));

test("one bar per strike and side: the change in open interest, and its state", () => {
  const rows = base();
  rows[4] = row(140, leg(110, 1500), leg(90, 1300)); // call long buildup +500; put short buildup +300
  rows[3] = row(130, leg(90, 400), leg(110, 600)); // call long unwinding -600; put short covering -400
  const c = oiChangeChart(rows, 140, 2)!;
  assert.deepEqual(c.strikes.map((s) => s.strike), [120, 130, 140, 150, 160]);
  const at = (k: number) => c.strikes.find((s) => s.strike === k)!;
  assert.deepEqual(at(140).call, { oiChange: 500, kind: "long-buildup" });
  assert.deepEqual(at(140).put, { oiChange: 300, kind: "short-buildup" });
  assert.deepEqual(at(130).call, { oiChange: -600, kind: "long-unwinding" });
  assert.deepEqual(at(130).put, { oiChange: -400, kind: "short-covering" });
  assert.deepEqual(at(150).call, { oiChange: 0, kind: null }); // nothing moved: a bar of no size and no state
  assert.equal(c.maxAbs, 600);
  assert.equal(at(140).isAtm, true);
  assert.equal(at(130).isAtm, false);
});

test("no figure is made up: a leg without both open-interest figures has no bar, and one that has hardly traded has a size but no state", () => {
  const rows = base();
  rows[4] = row(140, leg(110, 1500, { prevOi: 0 }), leg(110, 0));
  rows[3] = row(130, leg(110, 1500, { volume: 0 }), flat);
  const c = oiChangeChart(rows, 140, 2)!;
  const at = (k: number) => c.strikes.find((s) => s.strike === k)!;
  assert.equal(at(140).call, null); // no previous open interest
  assert.equal(at(140).put, null); // no open interest
  assert.deepEqual(at(130).call, { oiChange: 500, kind: null }); // the change is the feed's; with no volume it is not given a state
  assert.equal(oiChangeChart([], 100), null);
});

test("the overview adds up every strike of the chain, not only the ones drawn", () => {
  const rows = base();
  rows[0] = row(100, leg(110, 1700), leg(90, 1100)); // far from the money: call +700 (LB), put +100 (SB)
  rows[4] = row(140, leg(90, 400), leg(110, 1500)); // call -600 (LU), put +500 (LB)
  rows[8] = row(180, leg(110, 1200, { prevOi: 0 }), leg(110, 700)); // call has no previous OI: not counted; put -300 (SC)
  const c = oiChangeChart(rows, 140, 1)!;
  assert.equal(c.strikes.length, 3);
  const o = c.overview;
  assert.equal(o.netCallOiChange, 700 - 600); // strike 180's call is left out
  assert.equal(o.callStrikes, 8);
  assert.equal(o.netPutOiChange, 100 + 500 - 300);
  assert.equal(o.putStrikes, 9);
  assert.equal(o.calls["long-buildup"], 1);
  assert.equal(o.calls["long-unwinding"], 1);
  assert.equal(o.puts["short-buildup"], 1);
  assert.equal(o.puts["long-buildup"], 1);
  assert.equal(o.puts["short-covering"], 1);
  assert.equal(stateTotal(o.calls), 2);
  assert.equal(stateTotal(o.puts), 3);
  assert.equal(o.atmStrike, 140);
  assert.equal(o.spot, 140);
});

test("the strikes with the most call and the most put open interest are tagged, wherever they are", () => {
  const rows = base();
  rows[6] = row(160, leg(100, 9000), flat); // most call OI
  rows[1] = row(110, flat, leg(100, 8000)); // most put OI, outside the strikes drawn
  const c = oiChangeChart(rows, 140, 2)!;
  assert.equal(c.strikes.find((s) => s.strike === 160)!.mostCallOi, true);
  assert.equal(c.strikes.some((s) => s.mostPutOi), false); // 110 is not drawn
  assert.deepEqual(c.overview.mostCallOi, { strike: 160, oi: 9000 });
  assert.deepEqual(c.overview.mostPutOi, { strike: 110, oi: 8000 });
});

test("the spot is drawn after the last strike at or below it", () => {
  const rows = base();
  assert.equal(oiChangeChart(rows, 144, 3)!.spotAfter, 140);
  assert.equal(oiChangeChart(rows, 140, 3)!.spotAfter, 140);
  assert.equal(oiChangeChart(rows, 146, 3)!.strikes.find((s) => s.isAtm)!.strike, 150); // the nearest strike is the ATM, the spot still sits between 140 and 150
  assert.equal(oiChangeChart(rows, 146, 3)!.spotAfter, 140);
  assert.equal(oiChangeChart(rows, 90, 1)!.spotAfter, null); // under every strike drawn
});

test("a chain with nothing moved has no bar size to scale by, and none of the figures is invented", () => {
  const c = oiChangeChart(base(), 140, 2)!;
  assert.equal(c.maxAbs, 0);
  assert.equal(c.overview.netCallOiChange, 0);
  assert.equal(stateTotal(c.overview.calls), 0);
  const empty = base().map((r) => row(r.strike, leg(100, 0), leg(100, 0)));
  const e = oiChangeChart(empty, 140, 2)!;
  assert.equal(e.overview.netCallOiChange, null);
  assert.equal(e.overview.mostCallOi, null);
  assert.equal(e.strikes.every((s) => s.call === null && s.put === null), true);
});

test("it works on the simulated chain the app falls back to, and the window never runs off the ends", () => {
  const chain = simulateChain("NIFTY", 24800, "2026-12-31", new Date("2026-12-07T05:00:00Z"));
  const c = oiChangeChart(chain.rows, chain.spot, 6)!;
  assert.equal(c.strikes.length, 13);
  assert.equal(c.overview.callStrikes > 0, true);
  const edge = oiChangeChart(chain.rows, chain.rows[0].strike, 6)!;
  assert.ok(edge.strikes.length >= 7 && edge.strikes.length <= 13);
  assert.equal(edge.strikes[0].strike, chain.rows[0].strike);
});

test("the wording is educational: no instruction to buy or sell, and no score", () => {
  for (const f of ["components/OiChangeChart.tsx", "lib/oi-change.ts"]) {
    const src = fs.readFileSync(f, "utf8");
    assert.doesNotMatch(src, /\b(buy|sell|bullish|bearish|recommend(?!ation)|confidence|probability|signal|target)\b/i, f);
  }
});
