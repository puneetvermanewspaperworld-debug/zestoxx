import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeStatic, evaluate, prepareLegs, presetLegs, type LegInput, type Market } from "./engine";
import { grossLimits, legWords, premiumSummary } from "./premium";
import { rs } from "./format";

/**
 * Worked example, a bull call spread on Nifty (lot size 65): buy the 25,250 call at ₹210, sell the 25,450 call at ₹120, one lot each.
 *
 *   premium paid       210 x 65 = ₹13,650
 *   premium received   120 x 65 = ₹7,800
 *   net debit          13,650 - 7,800 = ₹5,850   (= (210 - 120) x 65)
 *   spread width       25,450 - 25,250 = 200 points = ₹13,000 a lot
 *   maximum profit     13,000 - 5,850 = ₹7,150   (the index at 25,450 or higher at expiry)
 *   maximum loss       ₹5,850                    (the index at 25,250 or lower at expiry)
 *   break-even         25,250 + 5,850 / 65 = 25,250 + 90 = 25,340
 */
const SPOT = 25200;
const M: Market = { spot: SPOT, dte: 6, iv: 15.2, r: 6.5, q: 1.3, lot: 65, step: 50, brokerage: 20, slab: 30, exitStyle: "expire" };
const leg = (side: "B" | "S", type: "CE" | "PE" | "FUT", strike: number, price: number | null, id = 1, lots = 1): LegInput => ({ id, side, type, strike, lots, price });

const bull = [leg("B", "CE", 25250, 210, 1), leg("S", "CE", 25450, 120, 2)];
const setup = (legs: LegInput[]) => {
  const P = prepareLegs(legs, M);
  const st = computeStatic(P, M);
  return { P, st, sum: premiumSummary(P), lim: grossLimits(P, M, st) };
};

describe("bull call spread, worked example: what it costs", () => {
  const { sum } = setup(bull);
  it("each leg's cost is its price times the lot size, and says whether it is paid or received", () => {
    assert.deepEqual(sum.legs.map((l) => [l.side, l.strike, l.price, l.qty, l.amount, l.direction]), [
      ["B", 25250, 210, 65, 13_650, "paid"],
      ["S", 25450, 120, 65, 7_800, "received"],
    ]);
  });
  it("the net debit is the premium paid less the premium received, times the lot size", () => {
    assert.equal(sum.paid, 13_650);
    assert.equal(sum.received, 7_800);
    assert.equal(sum.net, 5_850);
    assert.equal(sum.net, (210 - 120) * 65);
    assert.equal(sum.kind, "debit");
  });
  it("the words for a leg", () => {
    assert.equal(legWords(sum.legs[0]), "Buy 1 lot (65) of 25250 CE");
    assert.equal(legWords({ ...sum.legs[1], lots: 2, qty: 130 }), "Sell 2 lots (130) of 25450 CE");
  });
});

describe("bull call spread, worked example: its limits before charges", () => {
  const { P, st, lim } = setup(bull);
  it("maximum profit is the width less the net debit: 13,000 - 5,850 = 7,150", () => {
    assert.equal(lim.maxProfit, (25_450 - 25_250) * 65 - 5_850);
    assert.equal(lim.maxProfit, 7_150);
  });
  it("maximum loss is the net debit: 5,850", () => {
    assert.equal(lim.maxLoss, 5_850);
  });
  it("the break-even is the lower strike plus the net debit per unit: 25,340", () => {
    assert.equal(lim.breakeven.length, 1);
    assert.ok(Math.abs(lim.breakeven[0] - 25_340) < 0.5, `got ${lim.breakeven[0]}`);
  });
  it("the same numbers are what the payoff really is at the far ends and at the strikes", () => {
    const g = (x: number) => evaluate(P, M, x, M.dte, 0, "expire").gross;
    assert.equal(g(24_000), -5_850);
    assert.equal(g(25_250), -5_850);
    assert.equal(g(25_450), 7_150);
    assert.equal(g(27_000), 7_150);
    assert.ok(Math.abs(g(25_340)) < 1e-6);
  });
  it("after charges the page's best and worst are a little under and over those (the charges are real)", () => {
    assert.ok(st.maxV < 7_150 && st.maxV > 7_150 - 400, `best after charges ${st.maxV}`);
    assert.ok(st.minV < -5_850 && st.minV > -5_850 - 400, `worst after charges ${st.minV}`);
  });
  it("neither side is open-ended", () => {
    assert.equal(st.unlimProfit, false);
    assert.equal(st.unlimLoss, false);
  });
});

describe("the other shapes", () => {
  it("a bear call spread (sell the lower call, buy the higher) is a credit: you receive 5,850, keep it at most, and lose 7,150 at most", () => {
    const { sum, lim } = setup([leg("S", "CE", 25250, 210, 1), leg("B", "CE", 25450, 120, 2)]);
    assert.equal(sum.net, -5_850);
    assert.equal(sum.kind, "credit");
    assert.equal(lim.maxProfit, 5_850);
    assert.equal(lim.maxLoss, 7_150);
  });
  it("a long call has a top that does not exist (null) and loses only its premium", () => {
    const { sum, lim } = setup([leg("B", "CE", 25250, 210)]);
    assert.equal(sum.net, 13_650);
    assert.equal(lim.maxProfit, null);
    assert.equal(lim.maxLoss, 13_650);
  });
  it("two lots double every figure", () => {
    const { sum, lim } = setup([leg("B", "CE", 25250, 210, 1, 2), leg("S", "CE", 25450, 120, 2, 2)]);
    assert.equal(sum.net, 11_700);
    assert.equal(lim.maxProfit, 14_300);
    assert.equal(lim.maxLoss, 11_700);
  });
  it("a future has no premium: it is counted, not priced", () => {
    const { sum } = setup([leg("B", "FUT", 25200, null)]);
    assert.equal(sum.legs.length, 0);
    assert.equal(sum.futures, 1);
    assert.equal(sum.kind, "none");
  });
  it("the preset bull call spread (prices from the model) is a debit, with a loss capped at it", () => {
    const P = prepareLegs(presetLegs("bcs", M, 1), M);
    const st = computeStatic(P, M);
    const sum = premiumSummary(P);
    const lim = grossLimits(P, M, st);
    assert.equal(sum.kind, "debit");
    assert.ok(Math.abs(lim.maxLoss! - sum.net) < 1e-6, `${lim.maxLoss} vs ${sum.net}`);
    assert.ok(Math.abs(lim.maxProfit! - ((P[1].strike - P[0].strike) * 65 - sum.net)) < 1e-6);
    assert.match(rs(sum.net), /^₹[\d,]+$/);
  });
});
