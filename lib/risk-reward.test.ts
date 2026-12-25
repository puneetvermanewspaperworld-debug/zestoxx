import test from "node:test";
import assert from "node:assert/strict";
import { RATIO_CHOICES, entryOf, positionOf, ratioValue, riskReward, sideProblem, stopFor, targetFor } from "./risk-reward";

test("the ratio chips are 1:1, 1:2, 1:3 and custom; a custom ratio must be a positive number", () => {
  assert.deepEqual(RATIO_CHOICES, ["1:1", "1:2", "1:3", "custom"]);
  assert.equal(ratioValue("1:1", null), 1);
  assert.equal(ratioValue("1:2", null), 2);
  assert.equal(ratioValue("1:3", 9), 3);
  assert.equal(ratioValue("custom", 2.5), 2.5);
  for (const bad of [null, 0, -1, Number.NaN, Infinity]) assert.equal(ratioValue("custom", bad), null);
});

test("a long: with a stop-loss and a ratio the target follows, and the other way round", () => {
  // entry 100, stop-loss 90: risk 10; 1:2 reward 20
  assert.equal(targetFor(100, "long", 90, 2), 120);
  assert.equal(targetFor(100, "long", 90, 1), 110);
  assert.equal(targetFor(100, "long", 90, 3), 130);
  assert.equal(stopFor(100, "long", 130, 3), 90);
  assert.equal(stopFor(100, "long", 120, 2), 90);
  assert.equal(targetFor(100, "long", 90, 1.5), 115);
});

test("a short: the stop-loss is above the entry and the target below it", () => {
  assert.equal(targetFor(100, "short", 110, 2), 80);
  assert.equal(stopFor(100, "short", 80, 2), 110);
});

test("a stop-loss or target on the wrong side, or a target that would go to zero, gives nothing", () => {
  assert.equal(targetFor(100, "long", 100, 2), null);
  assert.equal(targetFor(100, "long", 110, 2), null);
  assert.equal(stopFor(100, "long", 100, 2), null);
  assert.equal(stopFor(100, "long", 90, 2), null);
  assert.equal(targetFor(100, "short", 60, 2), null);
  assert.equal(targetFor(100, "short", 110, 20), null); // would be below zero
  assert.equal(targetFor(100, "long", 90, null), null);
  assert.equal(stopFor(100, "long", 120, 0), null);
});

test("the words for a price on the wrong side", () => {
  assert.match(sideProblem(100, "long", "stop", 105)!, /below the entry price of 100/);
  assert.match(sideProblem(100, "long", "target", 95)!, /above the entry price of 100/);
  assert.match(sideProblem(100, "short", "stop", 95)!, /above the entry price/);
  assert.match(sideProblem(100, "short", "target", 105)!, /below the entry price/);
  assert.match(sideProblem(100, "long", "stop", 0)!, /above zero/);
  assert.equal(sideProblem(100, "long", "stop", 90), null);
  assert.equal(sideProblem(100, "long", "target", 130), null);
});

test("max loss and max profit are the price differences times the quantity; reward to risk is their ratio; the break-even is the entry", () => {
  const r = riskReward(100, "long", 90, 130, 65)!;
  assert.equal(r.maxLoss, 650);
  assert.equal(r.maxProfit, 1950);
  assert.equal(r.ratio, 3);
  assert.equal(r.breakeven, 100);
  const s = riskReward(100, "short", 110, 80, 65)!;
  assert.equal(s.maxLoss, 650);
  assert.equal(s.maxProfit, 1300);
  assert.ok(Math.abs(s.ratio - 2) < 1e-12);
});

test("no numbers while either price is missing or on the wrong side", () => {
  assert.equal(riskReward(100, "long", 110, 130, 65), null);
  assert.equal(riskReward(100, "long", 90, 95, 65), null);
  assert.equal(riskReward(100, "long", Number.NaN, 130, 65), null);
  assert.equal(riskReward(100, "long", 90, 130, 0), null);
});

test("the entry of a position: one quantity across the legs; a debit is long, a credit short; legs that differ in quantity or cancel have none", () => {
  assert.deepEqual(entryOf([{ qty: 65, amount: 6500 }], 6500), { entry: 100, qty: 65, side: "long" });
  assert.deepEqual(entryOf([{ qty: 65, amount: 6500 }, { qty: 65, amount: 3250 }], 3250), { entry: 50, qty: 65, side: "long" });
  assert.deepEqual(entryOf([{ qty: 65, amount: 6500 }], -6500), { entry: 100, qty: 65, side: "short" });
  assert.equal(entryOf([{ qty: 65, amount: 1 }, { qty: 130, amount: 1 }], 1), null);
  assert.equal(entryOf([{ qty: 65, amount: 1 }], 0), null);
  assert.equal(entryOf([], 5), null);
});

test("positionOf: a single option, a spread, a straddle with equal lots and a future each have one entry price; unequal lots, mixed kinds and cancelling legs do not", () => {
  const o = (side: "B" | "S", qty: number, entry: number) => ({ side, qty, entry, isOpt: true });
  const f = (side: "B" | "S", qty: number, entry: number) => ({ side, qty, entry, isOpt: false });
  // a long call at 100 for 65 units
  assert.deepEqual(positionOf([o("B", 65, 100)]), { kind: "ok", entry: 100, qty: 65, side: "long", instrument: "premium" });
  // a bull call spread: pay 100, receive 50: a debit of 50 per unit
  assert.deepEqual(positionOf([o("B", 65, 100), o("S", 65, 50)]), { kind: "ok", entry: 50, qty: 65, side: "long", instrument: "premium" });
  // a long straddle: the package costs 100 + 80 per unit
  assert.deepEqual(positionOf([o("B", 65, 100), o("B", 65, 80)]), { kind: "ok", entry: 180, qty: 65, side: "long", instrument: "premium" });
  // a short straddle is a credit: short
  assert.deepEqual(positionOf([o("S", 65, 100), o("S", 65, 80)]), { kind: "ok", entry: 180, qty: 65, side: "short", instrument: "premium" });
  // futures: the futures price, long or short
  assert.deepEqual(positionOf([f("B", 65, 25300)]), { kind: "ok", entry: 25300, qty: 65, side: "long", instrument: "futures" });
  assert.deepEqual(positionOf([f("S", 130, 25300)]), { kind: "ok", entry: 25300, qty: 130, side: "short", instrument: "futures" });
  // the reasons it has none
  assert.deepEqual(positionOf([o("B", 65, 100), o("B", 130, 80)]), { kind: "none", why: "quantities" });
  assert.deepEqual(positionOf([o("B", 65, 100), f("B", 65, 25300)]), { kind: "none", why: "mixed" });
  assert.deepEqual(positionOf([o("B", 65, 100), o("S", 65, 100)]), { kind: "none", why: "cancel" });
  assert.deepEqual(positionOf([o("B", 65, 0)]), { kind: "none", why: "price" });
  assert.deepEqual(positionOf([]), { kind: "none", why: "empty" });
});
