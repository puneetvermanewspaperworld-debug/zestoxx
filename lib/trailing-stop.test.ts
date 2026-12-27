import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyTrail, DEFAULT_TICK, floorToTick, isTrailing, parseTrail, startTrail, trailAmountText, trailDistance, trailError, trailLevel, trailStep, validTrail, watchedFrom } from "./trailing-stop";
import { decideCatchUp, decideTick, TOO_CLOSE } from "./stops";
import { buildTradeLines } from "./chart/trade-lines";
import type { OpenOrder, StopTrail } from "./types";

/**
 * Worked example: 10 shares bought around ₹300, a stop-loss that trails by ₹5 with a tick of 5 paise.
 *   placed with the price at 300  ->  highest 300, stop 295.00
 *   price 310                     ->  highest 310, stop 305.00
 *   price 306                     ->  nothing (not a new high), the stop stays at 305.00
 */
const T0 = 1_000_000;
const rupees5: StopTrail = { by: "rupees", amount: 5, tick: 0.05, high: 300, at: T0 };
let n = 0;
const trailing = (limitPrice = 295, trail: StopTrail = rupees5, o: Partial<OpenOrder> = {}): OpenOrder => ({ id: ++n, symbol: "RELIANCE", side: "sell", qty: 10, time: "10:00:00 am", orderType: "GTT", placedDate: "2026-12-28", placedAtMs: T0, trigger: "below", limitPrice, trail, ...o });
const acct = { cash: 100_000, held: 10 };

/** The provider's rule for one live price, in one place: the stop is checked first (it sells, and does not move), then a new high raises it. */
function tick(o: OpenOrder, price: number, now = T0 + 1): { sold: number | null; order: OpenOrder } {
  const d = decideTick(o, price, acct);
  if (d.act === "fill") return { sold: d.price, order: o };
  return { sold: null, order: applyTrail(o, trailStep(o, price, now)) };
}

describe("floorToTick", () => {
  it("rounds down to a multiple of the tick without float noise", () => {
    assert.equal(floorToTick(295.07, 0.05), 295.05);
    assert.equal(floorToTick(295.05, 0.05), 295.05);
    assert.equal(floorToTick(295.35, 0.05), 295.35); // 295.35 / 0.05 is 5906.999… in floating point
    assert.equal(floorToTick(0.57, 0.01), 0.57);
    assert.equal(floorToTick(1234.99, 0.1), 1234.9);
    assert.equal(floorToTick(1999, 5), 1995);
  });
});

describe("the trail distance and level", () => {
  it("a rupee trail is the same distance at any price; a percent trail follows the highest price", () => {
    assert.equal(trailDistance({ by: "rupees", amount: 5 }, 300), 5);
    assert.equal(trailDistance({ by: "rupees", amount: 5 }, 900), 5);
    assert.equal(trailDistance({ by: "percent", amount: 2 }, 300), 6);
    assert.equal(trailDistance({ by: "percent", amount: 2 }, 400), 8);
  });
  it("the level is the highest price less the distance, rounded DOWN to the tick", () => {
    assert.equal(trailLevel(rupees5, 300), 295);
    assert.equal(trailLevel(rupees5, 300.07), 295.05);
    assert.equal(trailLevel({ by: "percent", amount: 2, tick: 0.05 }, 301.3), 295.25); // 301.3 - 6.026 = 295.274 -> 295.25
    assert.equal(trailLevel({ by: "percent", amount: 1, tick: 0.1 }, 1500), 1485);
    assert.equal(trailLevel({ by: "rupees", amount: 0.12, tick: 0.05 }, 100), 99.85); // 99.88 -> 99.85, never above the exact level
  });
});

describe("trailStep: a new high raises the stop, nothing lowers it", () => {
  it("a price above the highest seen raises the highest and the stop", () => {
    const m = trailStep(trailing(), 310, T0 + 5)!;
    assert.deepEqual([m.trail.high, m.trigger, m.raised, m.trail.at], [310, 305, true, T0 + 5]);
  });
  it("a price at or under the highest changes nothing (the stop is never lowered)", () => {
    assert.equal(trailStep(trailing(305, { ...rupees5, high: 310 }), 306, T0 + 5), null);
    assert.equal(trailStep(trailing(305, { ...rupees5, high: 310 }), 310, T0 + 5), null);
    assert.equal(trailStep(trailing(305, { ...rupees5, high: 310 }), 250, T0 + 5), null);
  });
  it("a new high too small to move the stop a whole tick still records the high", () => {
    const m = trailStep(trailing(295), 300.02, T0 + 5)!; // 300.02 - 5 = 295.02 -> 295.00: not above the stop
    assert.deepEqual([m.trail.high, m.trigger, m.raised], [300.02, 295, false]);
    // and the next high is measured from it
    const o = applyTrail(trailing(295), m);
    assert.equal(trailStep(o, 300.12, T0 + 6)!.trigger, 295.1);
  });
  it("tick rounding: the stop moves in whole ticks and sits at or below the exact level", () => {
    assert.equal(trailStep(trailing(295), 303.37, T0 + 5)!.trigger, 298.35);
    assert.equal(trailStep(trailing(295, { ...rupees5, tick: 0.1 }), 303.37, T0 + 5)!.trigger, 298.3);
    assert.equal(trailStep(trailing(295, { ...rupees5, tick: 1 }), 303.37, T0 + 5)!.trigger, 298);
  });
  it("a percent trail widens as the price rises", () => {
    const pct: StopTrail = { by: "percent", amount: 2, tick: 0.05, high: 300, at: T0 };
    assert.equal(trailStep(trailing(294, pct), 350, T0 + 5)!.trigger, 343); // 350 - 7
    assert.equal(trailStep(trailing(294, pct), 400, T0 + 5)!.trigger, 392); // 400 - 8
  });
  it("an order that does not trail, or a price that is not a price, is left alone", () => {
    assert.equal(trailStep({ limitPrice: 295 }, 310, T0), null);
    assert.equal(trailStep(trailing(), 0, T0), null);
    assert.equal(trailStep(trailing(), NaN, T0), null);
    const o = trailing();
    assert.equal(applyTrail(o, null), o);
  });
});

describe("a trailing stop through a run of prices", () => {
  it("climbs with the price and sells when the price falls to it, at the price that crossed", () => {
    let o = trailing();
    for (const p of [301, 303, 308, 306, 310, 309]) {
      const r = tick(o, p);
      assert.equal(r.sold, null, `no sale at ${p}`);
      o = r.order;
    }
    assert.equal(o.limitPrice, 305); // 310 - 5
    assert.equal(o.trail!.high, 310);
    const sale = tick(o, 305);
    assert.equal(sale.sold, 305);
  });
  it("a gap UP lifts the stop to the new high's level in one step", () => {
    const r = tick(trailing(), 320);
    assert.equal(r.sold, null);
    assert.deepEqual([r.order.limitPrice, r.order.trail!.high], [315, 320]);
  });
  it("a gap DOWN through the stop sells at the price it opened at, and the stop was not moved first", () => {
    const o = trailing(305, { ...rupees5, high: 310 });
    const r = tick(o, 290);
    assert.equal(r.sold, 290);
    assert.equal(r.order, o);
  });
  it("a price that falls to the stop sells; one tick above it does not", () => {
    const o = trailing(305, { ...rupees5, high: 310 });
    assert.equal(tick(o, 305.05).sold, null);
    assert.equal(tick(o, 305).sold, 305);
    assert.equal(tick(o, 304.95).sold, 304.95);
  });
  it("after a fall the stop stays, and only a price above the old high moves it again", () => {
    let o = trailing(305, { ...rupees5, high: 310 });
    for (const p of [308, 307, 306]) o = tick(o, p).order;
    assert.deepEqual([o.limitPrice, o.trail!.high], [305, 310]);
    o = tick(o, 309.99).order;
    assert.equal(o.limitPrice, 305);
    o = tick(o, 312).order;
    assert.deepEqual([o.limitPrice, o.trail!.high], [307, 312]);
  });
});

describe("placing: the trail has to give a usable stop-loss", () => {
  const ok = { by: "rupees" as const, amount: 5, price: 300, tick: 0.05 };
  it("accepts a trail that puts the stop below the price", () => {
    assert.equal(trailError(ok), null);
    assert.equal(trailError({ ...ok, by: "percent", amount: 1.5 }), null);
  });
  it("refuses an amount that is not above 0, a percentage of 100 or more, a trail that would sit at or below 0", () => {
    assert.match(trailError({ ...ok, amount: 0 })!, /rupees to trail by/);
    assert.match(trailError({ ...ok, amount: NaN })!, /rupees to trail by/);
    assert.match(trailError({ ...ok, by: "percent", amount: -1 })!, /percent to trail by/);
    assert.match(trailError({ ...ok, by: "percent", amount: 100 })!, /100%/);
    assert.match(trailError({ ...ok, amount: 400 })!, /at or below 0/);
  });
  it("refuses a trail so small the stop-loss would fire at once", () => {
    const tiny = (TOO_CLOSE * 300) / 2;
    assert.match(trailError({ ...ok, amount: tiny })!, /too close/);
    assert.equal(trailError({ ...ok, price: 0 }), "There is no price for this symbol to place a stop-loss against.");
  });
  it("startTrail begins at the price now", () => {
    assert.deepEqual(startTrail({ by: "rupees", amount: 5, tick: 0.05, price: 300, now: 7 }), { by: "rupees", amount: 5, tick: 0.05, high: 300, at: 7 });
    assert.equal(DEFAULT_TICK, 0.05);
  });
});

describe("saving: only a well-formed trail is kept", () => {
  it("round-trips through JSON text", () => {
    assert.deepEqual(parseTrail(JSON.stringify(rupees5)), rupees5);
  });
  it("bad text or a bad shape is ignored: the stop-loss then simply does not trail", () => {
    for (const bad of [null, undefined, 5, "", "{", "[]", "null", JSON.stringify({ ...rupees5, by: "ticks" }), JSON.stringify({ ...rupees5, amount: 0 }), JSON.stringify({ ...rupees5, amount: 100, by: "percent" }), JSON.stringify({ ...rupees5, tick: 0 }), JSON.stringify({ ...rupees5, high: -1 }), JSON.stringify({ ...rupees5, at: "now" }), "x".repeat(500)]) assert.equal(parseTrail(bad), undefined, String(bad));
    assert.equal(validTrail({ ...rupees5, tick: 1e9 }), false);
  });
  it("unknown extra fields are not carried", () => {
    assert.deepEqual(parseTrail(JSON.stringify({ ...rupees5, evil: 1 })), rupees5);
  });
});

describe("words", () => {
  it("says the distance the way it was set", () => {
    assert.equal(trailAmountText({ by: "rupees", amount: 5 }), "₹5.00");
    assert.equal(trailAmountText({ by: "rupees", amount: 1250.5 }), "₹1,250.50");
    assert.equal(trailAmountText({ by: "percent", amount: 2 }), "2%");
    assert.equal(trailAmountText({ by: "percent", amount: 1.25 }), "1.25%");
  });
  it("isTrailing is true only for a stop-loss with a trail", () => {
    assert.equal(isTrailing(trailing()), true);
    assert.equal(isTrailing({ side: "sell", trigger: "below" }), false);
    assert.equal(isTrailing({ side: "sell", trigger: "above", trail: rupees5 }), false);
  });
  it("the chart tag says it trails, with the stop's level now", () => {
    const lines = buildTradeLines({ holding: null, orders: [trailing(295.5, rupees5, { id: 90 }), { ...trailing(290, rupees5, { id: 91 }), trail: undefined }], symbol: "RELIANCE", last: null, hidden: false });
    assert.deepEqual(lines.map((l) => [l.label, l.short]), [["Stop-loss 295.50 · trailing", "SL 295.50 · trailing"], ["Stop-loss 290.00", "SL 290.00"]]);
  });
});

describe("while Zestoxx was shut: the stop stayed where it was, and only candles since it last moved count", () => {
  const bar = (t: number, o: number, h: number, l: number) => ({ t, o, h, l });
  it("watches from the later of its placing and its last move", () => {
    assert.equal(watchedFrom({ placedAtMs: 100, trail: { ...rupees5, at: 500 } }), 500);
    assert.equal(watchedFrom({ placedAtMs: 900, trail: { ...rupees5, at: 500 } }), 900);
    assert.equal(watchedFrom({ placedAtMs: 100 }), 100);
    assert.equal(watchedFrom({}), 0);
  });
  it("a low from BEFORE the stop was raised does not trigger the raised stop", () => {
    // placed at T0 with the price near 300; the stop was raised to 305 at T0+600000 while the app was open. The candle at T0+60000 had a low of 297.
    const o = trailing(305, { ...rupees5, high: 310, at: T0 + 600_000 });
    const bars = [bar(T0 + 60_000, 299, 300, 297), bar(T0 + 900_000, 310, 311, 308)];
    assert.deepEqual(decideCatchUp(o, bars, acct), { act: "none" });
  });
  it("a fall to the stop AFTER its last move fills at the stop, as an ordinary stop-loss does", () => {
    const o = trailing(305, { ...rupees5, high: 310, at: T0 + 600_000 });
    const d = decideCatchUp(o, [bar(T0 + 900_000, 308, 309, 304)], acct);
    assert.equal(d.act, "fill");
    if (d.act === "fill") assert.deepEqual([d.price, d.gapped], [305, false]);
  });
  it("a gap down past the stop fills at the opening price", () => {
    const o = trailing(305, { ...rupees5, high: 310, at: T0 + 600_000 });
    const d = decideCatchUp(o, [bar(T0 + 900_000, 300, 303, 299)], acct);
    assert.equal(d.act, "fill");
    if (d.act === "fill") assert.deepEqual([d.price, d.gapped], [300, true]);
  });
});
