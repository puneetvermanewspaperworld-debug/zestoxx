import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { capToHeld, decideCatchUp, decideTick, freeQty, oversellError, pairPeers, reservedQty, stopError, stopLabel, targetError } from "./stops";
import type { OpenOrder } from "./types";

/**
 * Worked example used throughout: 10 shares of RELIANCE bought at ₹1,400, trading at ₹1,500.
 *   stop-loss:  trigger ₹1,450 (sell when the price falls to it), optionally a limit of ₹1,440
 *   target:     trigger ₹1,600
 */
let n = 0;
const order = (o: Partial<OpenOrder> & Pick<OpenOrder, "trigger" | "limitPrice">): OpenOrder => ({
  id: ++n,
  symbol: "RELIANCE",
  side: "sell",
  qty: 10,
  time: "10:00:00 am",
  orderType: "GTT",
  placedDate: "2026-11-11",
  placedAtMs: 1_000,
  ...o,
});
const stop = (limitPrice = 1450, o: Partial<OpenOrder> = {}) => order({ trigger: "below", limitPrice, ...o });
const target = (limitPrice = 1600, o: Partial<OpenOrder> = {}) => order({ trigger: "above", limitPrice, ...o });
const acct = { cash: 100_000, held: 10 };
const bar = (t: number, o: number, h: number, l: number) => ({ t, o, h, l });

describe("stop-loss and target: what the order is called", () => {
  it("a sell below the price is a stop-loss (a limit one when it has a limit), above it a target", () => {
    assert.equal(stopLabel(stop()), "Stop-loss");
    assert.equal(stopLabel(stop(1450, { stopLimit: 1440 })), "Stop-loss (limit)");
    assert.equal(stopLabel(target()), "Target");
  });
});

describe("placing a stop-loss: the rules", () => {
  const ok = { qty: 10, trigger: 1450, limit: null, priceNow: 1500, held: 10, reserved: 0 };
  it("a valid SL-M stop-loss and a valid SL stop-loss have no error", () => {
    assert.equal(stopError(ok), null);
    assert.equal(stopError({ ...ok, limit: 1440 }), null);
    assert.equal(stopError({ ...ok, limit: 1450 }), null, "a limit equal to the trigger is allowed");
  });
  it("the trigger must be below the price now, and not so close that it fires at once", () => {
    assert.match(stopError({ ...ok, trigger: 1500 })!, /below the price now/);
    assert.match(stopError({ ...ok, trigger: 1600 })!, /use a target/);
    assert.match(stopError({ ...ok, trigger: 1499.5 })!, /too close/);
  });
  it("the limit must be at or below the trigger", () => {
    assert.match(stopError({ ...ok, limit: 1455 })!, /at or below the trigger/);
    assert.match(stopError({ ...ok, limit: 0 })!, /limit price above 0/);
  });
  it("a whole quantity of at least 1, and a trigger above 0", () => {
    assert.match(stopError({ ...ok, qty: 0 })!, /whole number/);
    assert.match(stopError({ ...ok, qty: 2.5 })!, /whole number/);
    assert.match(stopError({ ...ok, trigger: 0 })!, /trigger price above 0/);
  });
  it("nothing held: no short selling", () => {
    assert.match(stopError({ ...ok, held: 0 })!, /cannot short sell/);
  });
  it("a target must be above the price", () => {
    const t = { qty: 10, trigger: 1600, priceNow: 1500, held: 10, reserved: 0 };
    assert.equal(targetError(t), null);
    assert.match(targetError({ ...t, trigger: 1400 })!, /above the price now/);
  });
});

describe("quantity reservation: two stops and a manual sell cannot oversell", () => {
  it("each stop-loss and target counts its quantity; the two orders of a pair count once", () => {
    const a = stop(1450, { qty: 6 });
    const b = stop(1440, { qty: 3 });
    assert.equal(reservedQty([a, b], "RELIANCE"), 9);
    const p1 = stop(1450, { qty: 10, pairId: "p" });
    const p2 = target(1600, { qty: 10, pairId: "p" });
    assert.equal(reservedQty([p1, p2], "RELIANCE"), 10, "a pair is one claim on the shares");
    assert.equal(reservedQty([p1, p2, a], "RELIANCE"), 16);
  });
  it("other symbols, buy triggers and limit orders do not reserve", () => {
    assert.equal(reservedQty([stop(1450, { symbol: "TCS" }), order({ trigger: "below", limitPrice: 1400, side: "buy" }), order({ trigger: undefined, limitPrice: 1400, orderType: "LIMIT" })], "RELIANCE"), 0);
  });
  it("worked example: 10 held, a stop for 6 leaves 4 free; a second stop for 6 is refused, for 4 is placed", () => {
    const first = stop(1450, { qty: 6 });
    assert.equal(freeQty([first], "RELIANCE", 10), 4);
    const second = { qty: 6, trigger: 1440, limit: null, priceNow: 1500, held: 10, reserved: reservedQty([first], "RELIANCE") };
    assert.match(stopError(second)!, /6 of your 10 are already set aside .* 4 are free/);
    assert.equal(stopError({ ...second, qty: 4 }), null);
  });
  it("a manual sell of more than is free is refused, with the same words; up to what is free is fine", () => {
    assert.match(oversellError({ qty: 5, held: 10, reserved: 6 })!, /6 of your 10 are already set aside/);
    assert.equal(oversellError({ qty: 4, held: 10, reserved: 6 }), null);
    assert.match(oversellError({ qty: 11, held: 10, reserved: 0 })!, /You hold 10/);
  });
  it("editing an order leaves its own quantity out", () => {
    const a = stop(1450, { qty: 6 });
    assert.equal(reservedQty([a], "RELIANCE", [a.id]), 0);
    assert.equal(freeQty([a], "RELIANCE", 10, [a.id]), 10);
  });
  it("free is never negative", () => {
    assert.equal(freeQty([stop(1450, { qty: 12 })], "RELIANCE", 10), 0);
  });
});

describe("a sale that leaves fewer shares reduces the orders (both of a pair)", () => {
  it("a pair of 10 and 10 after a sale of 4 (6 held): both become 6", () => {
    const s = stop(1450, { pairId: "p" });
    const t = target(1600, { pairId: "p" });
    const r = capToHeld([t, s], "RELIANCE", 6);
    assert.deepEqual(r.open.map((o) => [o.id, o.qty]).sort(), [[s.id, 6], [t.id, 6]].sort());
    assert.equal(r.changes.length, 2);
  });
  it("two loose stops of 6 and 6 with 8 held: the older keeps 6, the newer gets 2", () => {
    const older = stop(1450, { qty: 6 });
    const newer = stop(1440, { qty: 6 });
    const r = capToHeld([newer, older], "RELIANCE", 8);
    assert.equal(r.open.find((o) => o.id === older.id)!.qty, 6);
    assert.equal(r.open.find((o) => o.id === newer.id)!.qty, 2);
  });
  it("everything sold: the orders are dropped; other symbols are untouched", () => {
    const tcs = stop(3000, { symbol: "TCS", qty: 3 });
    const r = capToHeld([stop(1450), tcs], "RELIANCE", 0);
    assert.deepEqual(r.open, [tcs]);
    assert.equal(r.changes[0].to, 0);
  });
  it("nothing changes when the shares still cover the orders", () => {
    const s = stop(1450, { qty: 4 });
    const r = capToHeld([s], "RELIANCE", 10);
    assert.deepEqual(r.open, [s]);
    assert.deepEqual(r.changes, []);
  });
});

describe("the pair", () => {
  it("the peer of an order is the other order with its pairId, and an order without one has none", () => {
    const s = stop(1450, { pairId: "p" });
    const t = target(1600, { pairId: "p" });
    const other = stop(1300, { pairId: "q" });
    assert.deepEqual(pairPeers([s, t, other], s), [t]);
    assert.deepEqual(pairPeers([s, t, other], other), []);
    assert.deepEqual(pairPeers([s, t], stop(1200)), []);
  });
});

describe("a live price against a stop-loss (SL-M)", () => {
  const s = stop(1450);
  it("above the trigger it waits; at or under it sells at the price that crossed", () => {
    assert.deepEqual(decideTick(s, 1451, acct), { act: "wait" });
    assert.deepEqual(decideTick(s, 1450, acct), { act: "fill", price: 1450 });
    assert.deepEqual(decideTick(s, 1432.5, acct), { act: "fill", price: 1432.5 });
  });
  it("a target sells when the price rises to it", () => {
    const t = target(1600);
    assert.deepEqual(decideTick(t, 1599, acct), { act: "wait" });
    assert.deepEqual(decideTick(t, 1604, acct), { act: "fill", price: 1604 });
  });
  it("no price, no decision", () => {
    assert.deepEqual(decideTick(s, 0, acct), { act: "wait" });
  });
});

describe("a live price against a stop-loss with a limit (SL): it never sells past its limit", () => {
  const s = stop(1450, { stopLimit: 1440 });
  it("between the trigger and the limit it sells at the price", () => {
    assert.deepEqual(decideTick(s, 1445, acct), { act: "fill", price: 1445 });
    assert.deepEqual(decideTick(s, 1440, acct), { act: "fill", price: 1440 });
  });
  it("under the limit (a gap) it does not sell: it begins to wait", () => {
    assert.deepEqual(decideTick(s, 1430, acct), { act: "working" });
  });
  it("while it waits it sells at the limit only once the price is back at it, and at the limit, not the higher price", () => {
    const w = { ...s, workingSince: 5_000 };
    assert.deepEqual(decideTick(w, 1435, acct), { act: "wait" });
    assert.deepEqual(decideTick(w, 1441, acct), { act: "fill", price: 1440 });
    assert.deepEqual(decideTick(w, 1500, acct), { act: "fill", price: 1440 });
  });
});

describe("a missing share or missing cash cancels the order with the reason, when it fires", () => {
  it("a stop-loss that fires after the shares were sold: cancelled, not filled", () => {
    const r = decideTick(stop(1450), 1440, { cash: 100_000, held: 4 });
    assert.deepEqual(r, { act: "cancel", reason: "you no longer hold enough" });
    assert.deepEqual(decideTick(stop(1450), 1440, { cash: 100_000, held: 0 }), { act: "cancel", reason: "you no longer hold enough" });
  });
  it("a buy trigger that fires without the cash: cancelled", () => {
    const b = order({ side: "buy", trigger: "below", limitPrice: 1400, qty: 100 });
    assert.deepEqual(decideTick(b, 1390, { cash: 5_000, held: 0 }), { act: "cancel", reason: "not enough virtual cash" });
    assert.deepEqual(decideTick(b, 1390, { cash: 500_000, held: 0 }), { act: "fill", price: 1390 });
  });
  it("the same in the catch-up: the candles say it fired, the account cannot do it", () => {
    const r = decideCatchUp(stop(1450), [bar(2_000, 1490, 1495, 1440)], { cash: 100_000, held: 3 });
    assert.equal(r.act, "cancel");
    if (r.act === "cancel") assert.match(r.reason, /no longer hold enough/);
  });
});

describe("catch-up: the candles since the order was placed", () => {
  const s = stop(1450);
  it("nothing crossed: nothing happens", () => {
    assert.deepEqual(decideCatchUp(s, [bar(2_000, 1500, 1510, 1470), bar(302_000, 1490, 1500, 1460)], acct), { act: "none" });
  });
  it("a candle that fell through the trigger sells at the trigger", () => {
    const r = decideCatchUp(s, [bar(2_000, 1500, 1510, 1470), bar(302_000, 1470, 1480, 1440)], acct);
    assert.equal(r.act, "fill");
    if (r.act === "fill") assert.deepEqual([r.t, r.price, r.gapped], [302_000, 1450, false]);
  });
  it("SL-M: a candle that opened under the trigger sells at its opening price (the gap)", () => {
    const r = decideCatchUp(s, [bar(2_000, 1500, 1510, 1490), bar(302_000, 1420, 1430, 1410)], acct);
    assert.equal(r.act, "fill");
    if (r.act === "fill") assert.deepEqual([r.price, r.gapped], [1420, true]);
  });
  it("a target sells at the trigger, or at the opening price on a gap up", () => {
    const t = target(1600);
    const a = decideCatchUp(t, [bar(2_000, 1550, 1610, 1540)], acct);
    if (a.act === "fill") assert.equal(a.price, 1600);
    else assert.fail("should fill");
    const b = decideCatchUp(t, [bar(2_000, 1620, 1630, 1610)], acct);
    if (b.act === "fill") assert.deepEqual([b.price, b.gapped], [1620, true]);
    else assert.fail("should fill");
  });
  it("candles from before the order was placed are ignored", () => {
    assert.deepEqual(decideCatchUp(stop(1450, { placedAtMs: 10_000 }), [bar(2_000, 1400, 1410, 1390)], acct), { act: "none" });
  });
  it("SL with a limit, a candle that opens between the trigger and the limit sells at its open", () => {
    const sl = stop(1450, { stopLimit: 1440 });
    const r = decideCatchUp(sl, [bar(2_000, 1445, 1448, 1435)], acct);
    assert.equal(r.act, "fill");
    if (r.act === "fill") assert.equal(r.price, 1445);
  });
  it("SL with a limit, a gap under the limit does not sell there", () => {
    const sl = stop(1450, { stopLimit: 1440 });
    const r = decideCatchUp(sl, [bar(2_000, 1500, 1505, 1495), bar(302_000, 1420, 1430, 1410), bar(602_000, 1415, 1425, 1405)], acct);
    assert.deepEqual(r, { act: "working", t: 302_000 });
  });
  it("SL with a limit, a gap under the limit and a later candle that reaches the limit sells AT the limit, never below it", () => {
    const sl = stop(1450, { stopLimit: 1440 });
    const r = decideCatchUp(sl, [bar(302_000, 1420, 1430, 1410), bar(602_000, 1425, 1445, 1420)], acct);
    assert.equal(r.act, "fill");
    if (r.act === "fill") assert.deepEqual([r.t, r.price], [602_000, 1440]);
  });
  it("a waiting SL (it began to wait earlier) only looks at candles from when it began, and sells at the limit", () => {
    const w = stop(1450, { stopLimit: 1440, workingSince: 300_000 });
    assert.deepEqual(decideCatchUp(w, [bar(0, 1400, 1450, 1390), bar(302_000, 1425, 1435, 1420)], acct), { act: "none" });
    const r = decideCatchUp(w, [bar(302_000, 1425, 1435, 1420), bar(602_000, 1430, 1442, 1428)], acct);
    assert.equal(r.act, "fill");
    if (r.act === "fill") assert.deepEqual([r.t, r.price], [602_000, 1440]);
  });
});
