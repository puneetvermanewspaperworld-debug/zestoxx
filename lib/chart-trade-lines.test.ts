import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { OpenOrder } from "./types";
import { DEFAULT_SETTINGS, parseSettings } from "./chart/settings";
import { buildTradeLines, layoutTags, overlaps, pnlText } from "./chart/trade-lines";

const order = (o: Partial<OpenOrder> & { id: number }): OpenOrder => ({ symbol: "RELIANCE", side: "buy", qty: 10, limitPrice: 100, time: "10:00", orderType: "LIMIT", placedDate: "2026-11-11", ...o });

describe("pnlText", () => {
  it("is whole rupees with a sign taken from the value", () => {
    assert.equal(pnlText(0), "0");
    assert.equal(pnlText(0.4), "0");
    assert.equal(pnlText(1250.4), "+1,250");
    assert.equal(pnlText(-300.6), "-301");
    assert.equal(pnlText(-0.2), "0");
    assert.equal(pnlText(1234567), "+12,34,567");
  });
});

describe("buildTradeLines", () => {
  it("draws the average price with the profit or loss so far", () => {
    const l = buildTradeLines({ holding: { qty: 10, avgPrice: 303.9 }, orders: [], symbol: "RELIANCE", last: 303.9, hidden: false });
    assert.deepEqual(l.map((x) => [x.kind, x.price, x.label]), [["avg", 303.9, "Avg 303.90 · P&L 0"]]);
    const up = buildTradeLines({ holding: { qty: 10, avgPrice: 300 }, orders: [], symbol: "RELIANCE", last: 312.5, hidden: false });
    assert.equal(up[0].label, "Avg 300.00 · P&L +125");
    const down = buildTradeLines({ holding: { qty: 10, avgPrice: 300 }, orders: [], symbol: "RELIANCE", last: 290, hidden: false });
    assert.equal(down[0].label, "Avg 300.00 · P&L -100");
  });

  it("privacy mode masks the profit or loss, and only that", () => {
    const l = buildTradeLines({ holding: { qty: 10, avgPrice: 300 }, orders: [], symbol: "RELIANCE", last: 312.5, hidden: true });
    assert.equal(l[0].label, "Avg 300.00 · P&L ***");
    assert.ok(!/125/.test(l[0].label));
  });

  it("without a last price the average has no profit or loss, and nothing is held means no average line", () => {
    assert.equal(buildTradeLines({ holding: { qty: 10, avgPrice: 300 }, orders: [], symbol: "RELIANCE", last: null, hidden: false })[0].label, "Avg 300.00");
    assert.deepEqual(buildTradeLines({ holding: { qty: 0, avgPrice: 300 }, orders: [], symbol: "RELIANCE", last: 300, hidden: false }), []);
    assert.deepEqual(buildTradeLines({ holding: undefined, orders: [], symbol: "RELIANCE", last: 300, hidden: false }), []);
  });

  it("names each open order, stop-loss, target and GTT, and leaves out other symbols", () => {
    const orders = [
      order({ id: 1, side: "buy", limitPrice: 290, orderType: "LIMIT" }),
      order({ id: 2, side: "sell", limitPrice: 320, orderType: "GTD", expiryDate: "2026-11-20" }),
      order({ id: 3, side: "sell", limitPrice: 298, orderType: "GTT", trigger: "below" }),
      order({ id: 4, side: "sell", limitPrice: 312, orderType: "GTT", trigger: "above" }),
      order({ id: 5, side: "buy", limitPrice: 280, orderType: "GTT", trigger: "below" }),
      order({ id: 6, side: "sell", limitPrice: 297, orderType: "GTT", trigger: "below", stopLimit: 296 }),
      order({ id: 7, symbol: "TCS", limitPrice: 4000 }),
    ];
    const l = buildTradeLines({ holding: null, orders, symbol: "RELIANCE", last: 300, hidden: false });
    assert.deepEqual(
      l.map((x) => [x.kind, x.label, x.short, x.orderId]),
      [
        ["order", "Buy limit 290.00", "Buy 290.00", 1],
        ["order", "Sell GTD 320.00", "Sell 320.00", 2],
        ["stop", "Stop-loss 298.00", "SL 298.00", 3],
        ["target", "Target 312.00", "Tgt 312.00", 4],
        ["gtt", "Buy on dip 280.00", "GTT 280.00", 5],
        ["stop", "Stop-loss (limit) 297.00", "SL 297.00", 6],
      ]
    );
  });

  it("is not changed by the privacy setting for orders (they hold no profit or loss)", () => {
    const orders = [order({ id: 1, limitPrice: 290 })];
    assert.deepEqual(buildTradeLines({ holding: null, orders, symbol: "RELIANCE", last: 300, hidden: true }), buildTradeLines({ holding: null, orders, symbol: "RELIANCE", last: 300, hidden: false }));
  });
});

describe("layoutTags", () => {
  const O = { height: 300, tagH: 24, gap: 4 };
  const boxes = (p: { y: number }[]) => p.map((x) => ({ top: x.y - 12, bottom: x.y + 12 }));
  const noOverlap = (p: { y: number }[]) => {
    const b = boxes(p);
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) assert.ok(!overlaps(b[i], b[j]), `tags ${i} and ${j} overlap`);
  };

  it("leaves tags where their lines are when there is room", () => {
    const p = layoutTags([{ id: "a", y: 60 }, { id: "b", y: 150 }, { id: "c", y: 240 }], O);
    assert.deepEqual(p.map((x) => x.y), [60, 150, 240]);
  });

  it("stacks tags whose lines are close, keeping their order, with a gap", () => {
    const p = layoutTags([{ id: "a", y: 100 }, { id: "b", y: 102 }, { id: "c", y: 104 }], O);
    assert.deepEqual(p.map((x) => x.y), [100, 128, 156]);
    noOverlap(p);
  });

  it("keeps the order of the lines even when they are given in another order", () => {
    const p = layoutTags([{ id: "low", y: 200 }, { id: "high", y: 198 }], O);
    const by = Object.fromEntries(p.map((x) => [x.id, x.y]));
    assert.ok(by.high < by.low);
    noOverlap(p);
  });

  it("pushes a stack that would run off the foot of the plot back up", () => {
    const p = layoutTags([{ id: "a", y: 290 }, { id: "b", y: 292 }, { id: "c", y: 294 }], O);
    for (const x of p) assert.ok(x.y + 12 <= 300 - 4 + 0.001 && x.y - 12 >= 0);
    noOverlap(p);
  });

  it("pins the tag of a line that is off the plot to the edge, and says which edge", () => {
    const p = layoutTags([{ id: "a", y: -50 }, { id: "b", y: 400 }, { id: "c", y: 150 }], O);
    const by = Object.fromEntries(p.map((x) => [x.id, x]));
    assert.equal(by.a.edge, "above");
    assert.equal(by.b.edge, "below");
    assert.equal(by.c.edge, null);
    assert.ok(by.a.y >= 12 && by.b.y <= 300 - 12);
    noOverlap(p);
  });

  it("gives no tag to a line the chart cannot place", () => {
    const p = layoutTags([{ id: "a", y: null }, { id: "b", y: 100 }], O);
    assert.deepEqual(p.map((x) => x.id), ["b"]);
  });

  it("never overlaps for any spread of lines that fits the height", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let n = 1; n <= 8; n++) {
      for (let k = 0; k < 30; k++) {
        const p = layoutTags(Array.from({ length: n }, (_, i) => ({ id: `t${i}`, y: rnd() * 360 - 30 })), O);
        assert.equal(p.length, n);
        noOverlap(p);
        for (const x of p) assert.ok(x.y >= 12 && x.y <= 300 - 12 + 0.001);
      }
    }
  });
});

describe("the Lines setting", () => {
  it("is on by default, and a saved choice (or none) is read back", () => {
    assert.equal(DEFAULT_SETTINGS.tradeLines, true);
    assert.equal(parseSettings(null).tradeLines, true);
    assert.equal(parseSettings({}).tradeLines, true);
    assert.equal(parseSettings({ tradeLines: false }).tradeLines, false);
    assert.equal(parseSettings({ tradeLines: "no" }).tradeLines, true);
    const kept = parseSettings(JSON.parse(JSON.stringify(parseSettings({ tradeLines: false }))));
    assert.equal(kept.tradeLines, false);
  });
});
