import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { LANDING_SAMPLE, rupees, sampleFigures } from "./landing-sample";
import { STARTING_CASH } from "./guest";

describe("the landing page's example account adds up", () => {
  const f = sampleFigures();
  it("starts from the same starting capital a new account gets", () => {
    assert.equal(LANDING_SAMPLE.startingCash, STARTING_CASH);
  });
  it("total = cash + what the positions are worth", () => {
    assert.equal(f.total, f.cash + f.positionsWorth);
  });
  it("the P&L is what the positions are worth minus what they cost, and also the total minus the starting cash", () => {
    assert.equal(f.pnl, f.positionsWorth - f.cost);
    assert.equal(f.pnl, f.total - LANDING_SAMPLE.startingCash);
  });
  it("cash is the starting cash less the cost of the positions", () => {
    assert.equal(f.cash, LANDING_SAMPLE.startingCash - f.cost);
  });
  it("the figures shown", () => {
    assert.equal(rupees(f.total), "₹10,12,450");
    assert.equal(rupees(f.cash), "₹8,42,300");
    assert.equal(rupees(f.pnl), "₹12,450");
    assert.equal(rupees(f.positionsWorth), "₹1,70,150");
    assert.equal(rupees(f.cost), "₹1,57,700");
  });
  it("whatever the three numbers are, the sums hold", () => {
    for (const s of [{ startingCash: 1_000_000, cost: 1, positionsWorth: 5 }, { startingCash: 50_000, cost: 20_000, positionsWorth: 12_000 }]) {
      const g = sampleFigures(s);
      assert.equal(g.total, g.cash + g.positionsWorth);
      assert.equal(g.pnl, g.total - s.startingCash);
    }
  });
  it("the landing page says Pulse is made of what it is made of: price momentum and RSI, with no news", () => {
    const src = fs.readFileSync("components/Landing.tsx", "utf8");
    assert.ok(!/news sentiment/i.test(src), "news sentiment is not part of Pulse");
    assert.match(src, /blending the day.s price momentum and RSI/);
    assert.match(src, /Pulse blends the day&apos;s price momentum and RSI into a single score/);
    const pulse = fs.readFileSync("lib/pulse.ts", "utf8");
    assert.match(pulse, /momentum: 0\.625, rsi: 0\.375/); // the only two inputs
  });
  it("the landing page draws these figures, not typed-in ones", () => {
    const src = fs.readFileSync("components/Landing.tsx", "utf8");
    for (const typed of ["₹10,00,000", "₹8,42,300", "+₹12,450", "Hi, Trader"]) assert.ok(!src.includes(typed), `${typed} is typed into the page`);
    assert.match(src, /sampleFigures\(\)/);
    assert.match(src, /Example, not real data/);
  });
});
