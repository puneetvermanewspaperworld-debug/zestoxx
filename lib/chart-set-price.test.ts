import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { keptStopLimit, pickMessage, resultIfTriggered, roundToTick, tickFor } from "./chart/set-price";

describe("tick size and rounding", () => {
  it("shares move in steps of 5 paise, crypto to the paisa", () => {
    assert.equal(tickFor("stock"), 0.05);
    assert.equal(tickFor("crypto"), 0.01);
  });
  it("rounds to the nearest step and cleans the binary noise", () => {
    assert.equal(roundToTick(298.02, 0.05), 298);
    assert.equal(roundToTick(298.03, 0.05), 298.05);
    assert.equal(roundToTick(1499.98, 0.05), 1500);
    assert.equal(roundToTick(0.001, 0.05), 0.05);
    assert.equal(roundToTick(312.1234, 0.01), 312.12);
    assert.ok(Number.isNaN(roundToTick(NaN, 0.05)));
  });
});

describe("pickMessage", () => {
  it("a stop-loss goes below the price now, a target above", () => {
    assert.equal(pickMessage("stop", 1450, 1500), null);
    assert.match(pickMessage("stop", 1550, 1500) ?? "", /goes below the price now \(1,500\.00\)/);
    assert.equal(pickMessage("target", 1550, 1500), null);
    assert.match(pickMessage("target", 1450, 1500) ?? "", /goes above the price now/);
  });
  it("a GTT may be on either side", () => {
    assert.equal(pickMessage("gtt", 1450, 1500), null);
    assert.equal(pickMessage("gtt", 1550, 1500), null);
  });
  it("a price at, or hardly away from, the price now would fire at once", () => {
    assert.match(pickMessage("gtt", 1500, 1500) ?? "", /too close/);
    assert.match(pickMessage("stop", 1499.9, 1500) ?? "", /too close/);
    assert.match(pickMessage("target", 1500.5, 1500) ?? "", /too close/);
  });
  it("needs a real price", () => {
    assert.ok(pickMessage("gtt", NaN, 1500));
    assert.ok(pickMessage("gtt", 1400, 0));
  });
});

describe("resultIfTriggered", () => {
  it("books the move against the average, then the estimated charges on top", () => {
    const r = resultIfTriggered("RELIANCE", 1520, 10, 1495);
    assert.equal(r.gross, -250);
    assert.equal(r.proceeds, 14950);
    assert.ok(r.charges != null && r.charges > 0);
    assert.equal(r.net, -250 - (r.charges ?? 0));
  });
  it("has no charge estimate for crypto, and says so with null", () => {
    const r = resultIfTriggered("BTC", 100, 1, 110);
    assert.equal(r.gross, 10);
    assert.equal(r.charges, null);
    assert.equal(r.net, null);
  });
});

describe("keptStopLimit", () => {
  it("keeps the limit only while it is at or below the new trigger", () => {
    assert.equal(keptStopLimit(295, 298), 295);
    assert.equal(keptStopLimit(298, 298), 298);
    assert.equal(keptStopLimit(299, 298), null);
    assert.equal(keptStopLimit(undefined, 298), null);
  });
});
