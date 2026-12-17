import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { BAND, fmtAxisOi, niceScale, nearMoney, oiChangeChart, stateTotal } from "./oi-change";
import { oiLevels } from "./oi-levels";
import { latestSessionDate } from "./market-calendar";
import { simulateChain, type ChainRow, type OptionLeg } from "./options";

// a leg that traded: price 100 -> `ltp`, OI `prevOi` -> `oi`
const leg = (ltp: number, oi: number, o: Partial<OptionLeg> = {}): OptionLeg => ({ ltp, prevClose: 100, oi, prevOi: 1000, volume: 500, iv: 15, ...o });
const row = (strike: number, call: OptionLeg, put: OptionLeg): ChainRow => ({ strike, call, put });
const flat = leg(100, 1000);
/** the rule Options Levels use: a wide window (the 8% cap) so the strikes 10 apart in these small tables are read ±1 either side of the spot */
const RULE = { atmIv: 60, days: 365 };
/** nine strikes 100..180 step 10, every leg unchanged except what a test sets */
const base = (): ChainRow[] => [100, 110, 120, 130, 140, 150, 160, 170, 180].map((k) => row(k, flat, flat));

test("the band is 12 strikes each side of the money, the one /api/buildup-window reads", () => {
  assert.equal(BAND, 12);
  const rows = Array.from({ length: 60 }, (_, i) => row(24000 + i * 50, flat, flat));
  const band = nearMoney(rows, 24810);
  assert.equal(band.length, 25);
  assert.equal(band[0].strike, 24800 - 12 * 50);
  assert.equal(band[24].strike, 24800 + 12 * 50);
  // cut short at either end of the chain, never past it
  assert.equal(nearMoney(rows, 24010).length, 13);
  assert.deepEqual(nearMoney([], 100), []);
  // rows already cut to the band pass through unchanged
  assert.deepEqual(nearMoney(band, 24810), band);
});

test("one bar per strike and side: the change in open interest, the premium change and the state", () => {
  const rows = base();
  rows[4] = row(140, leg(110, 1500), leg(90, 1300)); // call long buildup +500, premium +10%; put short buildup +300, premium −10%
  rows[3] = row(130, leg(90, 400), leg(110, 600)); // call long unwinding -600; put short covering -400
  const c = oiChangeChart(rows, 140, 2, RULE)!;
  assert.deepEqual(c.strikes.map((s) => s.strike), [120, 130, 140, 150, 160]);
  const at = (k: number) => c.strikes.find((s) => s.strike === k)!;
  assert.deepEqual(at(140).call, { oiChange: 500, oi: 1500, priceChangePct: 10, kind: "long-buildup" });
  assert.deepEqual(at(140).put, { oiChange: 300, oi: 1300, priceChangePct: -10, kind: "short-buildup" });
  assert.equal(at(130).call!.kind, "long-unwinding");
  assert.equal(at(130).put!.kind, "short-covering");
  assert.deepEqual(at(150).call, { oiChange: 0, oi: 1000, priceChangePct: 0, kind: null }); // nothing moved: a bar of no size and no state
  assert.equal(c.maxAbs, 600);
  assert.equal(at(140).isAtm, true);
  assert.equal(at(130).isAtm, false);
});

test("no figure is made up: a leg without both open-interest figures has no bar; one that has hardly traded has a size but no state; a missing price is no premium change", () => {
  const rows = base();
  rows[4] = row(140, leg(110, 1500, { prevOi: 0 }), leg(110, 0));
  rows[3] = row(130, leg(110, 1500, { volume: 0 }), leg(0, 1500));
  const c = oiChangeChart(rows, 140, 2, RULE)!;
  const at = (k: number) => c.strikes.find((s) => s.strike === k)!;
  assert.equal(at(140).call, null); // no starting open interest
  assert.equal(at(140).put, null); // no open interest
  assert.deepEqual(at(130).call, { oiChange: 500, oi: 1500, priceChangePct: 10, kind: null }); // the change is the feed's; with no volume it is not given a state
  assert.equal(at(130).put!.priceChangePct, null); // no price: no premium change
  assert.equal(oiChangeChart([], 100, BAND, RULE), null);
});

test("the overview adds up the strikes drawn, and only those: the same numbers as the bars", () => {
  const rows = base();
  rows[0] = row(100, leg(110, 1700), leg(90, 1100)); // outside the band of 1 either side of 140: not counted
  rows[3] = row(130, leg(90, 400), leg(110, 600)); // call -600 (LU); put -400 (SC)
  rows[4] = row(140, leg(110, 1500), leg(90, 1300)); // call +500 (LB); put +300 (SB)
  rows[5] = row(150, leg(110, 1200, { prevOi: 0 }), leg(110, 700)); // call has no starting OI: not counted; put -300 (SC)
  const c = oiChangeChart(rows, 140, 1, RULE)!;
  assert.equal(c.strikes.length, 3);
  const o = c.overview;
  assert.equal(o.netCallOiChange, -600 + 500);
  assert.equal(o.callStrikes, 2);
  assert.equal(o.netPutOiChange, -400 + 300 - 300);
  assert.equal(o.putStrikes, 3);
  assert.equal(o.calls["long-buildup"], 1);
  assert.equal(o.calls["long-unwinding"], 1);
  assert.equal(o.puts["short-buildup"], 1);
  assert.equal(o.puts["short-covering"], 2);
  assert.equal(stateTotal(o.calls), 2);
  assert.equal(stateTotal(o.puts), 3);
  assert.equal(o.atmStrike, 140);
  assert.equal(o.spot, 140);
  // the bars and the overview agree: the net is the sum of the bars drawn
  const sum = (side: "call" | "put") => c.strikes.reduce((s, k) => s + (k[side]?.oiChange ?? 0), 0);
  assert.equal(o.netCallOiChange, sum("call"));
  assert.equal(o.netPutOiChange, sum("put"));
});

test("the highest call and put OI are the strikes Options Levels name: calls at or above the spot, puts at or below it, inside the window; the nearer strike on a tie", () => {
  const rows = base();
  rows[5] = row(150, leg(100, 9000), flat); // most call OI above the spot, inside the window
  rows[6] = row(160, leg(100, 20_000), flat); // more call OI, but 14% above the spot: outside the 8% window, so never named
  rows[2] = row(120, leg(100, 30_000), flat); // a lot of call OI BELOW the spot: a call level is never below it (the earlier reading named it)
  rows[3] = row(130, flat, leg(100, 3000)); // most put OI at or below the spot, inside the window
  rows[1] = row(110, flat, leg(100, 8000)); // more put OI, but outside the window
  const c = oiChangeChart(rows, 140, 4, RULE)!;
  assert.equal(c.strikes.find((s) => s.strike === 150)!.mostCallOi, true);
  assert.equal(c.strikes.find((s) => s.strike === 130)!.mostPutOi, true);
  assert.equal(c.strikes.filter((s) => s.mostCallOi).length, 1);
  assert.equal(c.strikes.filter((s) => s.mostPutOi).length, 1);
  assert.deepEqual(c.overview.mostCallOi, { strike: 150, oi: 9000 });
  assert.deepEqual(c.overview.mostPutOi, { strike: 130, oi: 3000 });
  assert.equal(c.overview.levels!.window.pct, 8);
  // a tie goes to the strike nearer the spot (not the lower one)
  const tie = base();
  tie[4] = row(140, leg(100, 5000), flat);
  tie[5] = row(150, leg(100, 5000), flat);
  assert.equal(oiChangeChart(tie, 140, 4, RULE)!.overview.mostCallOi!.strike, 140);
  // nothing inside the window: "--" on the screen, never a far-away strike in its place
  const none = base().map((r) => row(r.strike, leg(100, 0), leg(100, 0)));
  assert.equal(oiChangeChart(none, 140, 4, RULE)!.overview.mostCallOi, null);
});

test("Buildup and Options Levels name the same strikes for the same chain, IV and days (and so do a narrow window, the fallback window and a one-sided chain)", () => {
  const chain = simulateChain("NIFTY", 24800, "2026-12-31", new Date("2026-12-07T05:00:00Z"));
  for (const [atmIv, days] of [[13.26, 5.06], [9, 30], [null, 12], [45, 0.3], [20, 0]] as const) {
    const lv = oiLevels(chain.rows, chain.spot, atmIv, days)!;
    // the chart is handed the whole chain to read levels from, as the Buildup page does for "since the previous close"
    const c = oiChangeChart(nearMoney(chain.rows, chain.spot), chain.spot, BAND, { atmIv, days, rows: chain.rows })!;
    assert.deepEqual(c.overview.mostCallOi, lv.call.top ? { strike: lv.call.top.strike, oi: lv.call.top.oi } : null, `call, IV ${atmIv}, ${days} days`);
    assert.deepEqual(c.overview.mostPutOi, lv.put.top ? { strike: lv.put.top.strike, oi: lv.put.top.oi } : null, `put, IV ${atmIv}, ${days} days`);
    assert.deepEqual(c.overview.levels, lv); // and the same window, for the sentence that says how it was read
  }
});

test("the spot is placed on the strike axis, in strikes from the first one drawn", () => {
  const rows = base();
  assert.equal(oiChangeChart(rows, 140, 3, RULE)!.spotIndex, 3); // on a strike: the strikes are 110..170, 140 is the fourth
  assert.equal(oiChangeChart(rows, 144, 3, RULE)!.spotIndex, 3.4);
  const c146 = oiChangeChart(rows, 146, 3, RULE)!; // the nearest strike, 150, is the ATM and the middle of the strikes drawn (120..180); the spot still sits between 140 and 150
  assert.equal(c146.strikes.find((s) => s.isAtm)!.strike, 150);
  assert.ok(Math.abs(c146.spotIndex! - 2.6) < 1e-9);
  assert.equal(oiChangeChart(rows, 90, 1, RULE)!.spotIndex, null); // below every strike drawn
  assert.equal(oiChangeChart(rows, 500, 1, RULE)!.spotIndex, null); // above
});

test("a chain with nothing moved has no bar size to scale by, and none of the figures is invented", () => {
  const c = oiChangeChart(base(), 140, 2, RULE)!;
  assert.equal(c.maxAbs, 0);
  assert.equal(c.overview.netCallOiChange, 0);
  assert.equal(stateTotal(c.overview.calls), 0);
  const empty = base().map((r) => row(r.strike, leg(100, 0), leg(100, 0)));
  const e = oiChangeChart(empty, 140, 2, RULE)!;
  assert.equal(e.overview.netCallOiChange, null);
  assert.equal(e.overview.mostCallOi, null);
  assert.equal(e.strikes.every((s) => s.call === null && s.put === null), true);
});

test("it works on the simulated chain the app falls back to", () => {
  const chain = simulateChain("NIFTY", 24800, "2026-12-31", new Date("2026-12-07T05:00:00Z"));
  const c = oiChangeChart(chain.rows, chain.spot, BAND, { atmIv: null, days: 19 })!;
  assert.equal(c.strikes.length, 25);
  assert.equal(c.overview.callStrikes > 0, true);
});

test("the vertical axis runs through zero in steps of 1, 2 or 5 times a power of ten", () => {
  const s = niceScale(-60_000, 1_100_000)!;
  assert.equal(s.lo <= -60_000 && s.hi >= 1_100_000, true);
  assert.equal(s.ticks.includes(0), true);
  const steps = new Set(s.ticks.slice(1).map((t, i) => t - s.ticks[i]));
  assert.equal(steps.size, 1);
  assert.ok([1, 2, 5].includes(Number([...steps][0].toString().replace(/0+$/, "")[0])));
  assert.deepEqual(niceScale(0, 8, 4)!.ticks, [0, 2, 4, 6, 8]);
  assert.deepEqual(niceScale(-3, 7, 5)!.ticks.includes(0), true);
  assert.equal(niceScale(0, 0), null);
  assert.deepEqual(niceScale(0, 500_000)!.ticks[0], 0); // all up: zero is the bottom
  assert.equal(niceScale(-500_000, 0)!.hi, 0); // all down: zero is the top
});

test("axis labels are short and signed", () => {
  assert.equal(fmtAxisOi(0), "0");
  assert.equal(fmtAxisOi(500_000), "+5 L");
  assert.equal(fmtAxisOi(-250_000), "−2.5 L");
  assert.equal(fmtAxisOi(80_000), "+80k");
  assert.equal(fmtAxisOi(-60_000), "−60k");
  assert.equal(fmtAxisOi(12_000_000), "+1.2 Cr");
  assert.equal(fmtAxisOi(900), "+900");
});

test("the session an option chain read now belongs to comes from the calendar: today once it has opened, else the trading day before", () => {
  const ist = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+05:30`);
  assert.equal(latestSessionDate(ist("2026-12-04", "10:00")), "2026-12-04"); // a Friday, in session
  assert.equal(latestSessionDate(ist("2026-12-04", "20:00")), "2026-12-04"); // after the close, still that session
  assert.equal(latestSessionDate(ist("2026-12-04", "08:00")), "2026-12-03"); // before the open: the day before
  assert.equal(latestSessionDate(ist("2026-12-06", "12:00")), "2026-12-04"); // a Sunday: Friday
  assert.equal(latestSessionDate(ist("2026-12-07", "09:00")), "2026-12-04"); // Monday before the open: Friday
});

test("the wording is educational: no instruction to buy or sell, and no score", () => {
  for (const f of ["components/OiChangeChart.tsx", "lib/oi-change.ts"]) {
    const src = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(src, /\b(buy now|sell now|bullish|bearish|recommend(?!ation)|confidence|probability|should (?:buy|sell))\b/i, f);
  }
  const chart = fs.readFileSync("components/OiChangeChart.tsx", "utf8");
  assert.match(chart, /Educational data, not a recommendation/);
  assert.doesNotMatch(chart, /\b(buy|sell|signal|score)\b/i);
});
