import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sizeByRisk } from "./size-by-risk";
import { fundsError } from "./order-check";

const ok = (r: ReturnType<typeof sizeByRisk>) => {
  assert.equal(r.ok, true, r.ok ? "" : r.reason);
  if (!r.ok) throw new Error("unreachable");
  return r;
};
const refused = (r: ReturnType<typeof sizeByRisk>) => {
  assert.equal(r.ok, false);
  if (r.ok) throw new Error("unreachable");
  return r.reason;
};

describe("shares and ETFs (lot size 1)", () => {
  it("risk 1000, entry 500, stop 495: 5 lost per share, so 200 shares; the loss is exactly the risk", () => {
    const r = ok(sizeByRisk({ risk: 1000, entry: 500, stop: 495, lotSize: 1, cash: 1_000_000 }));
    assert.equal(r.units, 200);
    assert.equal(r.lots, 200);
    assert.equal(r.perUnitLoss, 5);
    assert.equal(r.lossIfStopHit, 1000);
    assert.equal(r.moneyUsed, 100_000);
    assert.equal(r.limitedBy, "risk");
  });
  it("rounds the quantity down, so the loss never passes the amount: risk 1000, 3 lost per share → 333 shares, loss 999", () => {
    const r = ok(sizeByRisk({ risk: 1000, entry: 100, stop: 97, lotSize: 1, cash: 1_000_000 }));
    assert.equal(r.units, 333);
    assert.equal(r.lossIfStopHit, 999);
    assert.equal(r.moneyUsed, 33_300);
  });
  it("a stop with paise: risk 1000, entry 100, stop 97.50 → 2.50 lost per share → 400 shares", () => {
    const r = ok(sizeByRisk({ risk: 1000, entry: 100, stop: 97.5, lotSize: 1, cash: 1_000_000 }));
    assert.equal(r.units, 400);
    assert.equal(r.lossIfStopHit, 1000);
  });
  it("does not lose a share to floating point: 0.57 ÷ 0.01 is 56.99999999999999 in floating point, and 57 exactly", () => {
    assert.equal(Math.floor(0.57 / 0.01), 56);
    const r = ok(sizeByRisk({ risk: 0.57, entry: 0.02, stop: 0.01, lotSize: 1, cash: 1_000_000 }));
    assert.equal(r.units, 57);
  });
  it("the stop can be far below: risk 5000, entry 1500, stop 1000 → 500 lost per share → 10 shares", () => {
    const r = ok(sizeByRisk({ risk: 5000, entry: 1500, stop: 1000, lotSize: 1, cash: 1_000_000 }));
    assert.equal(r.units, 10);
    assert.equal(r.lossIfStopHit, 5000);
    assert.equal(r.moneyUsed, 15_000);
  });
});

describe("capped by cash", () => {
  it("risk 100000 would allow 20000 shares at a 5 stop, but 100000 of cash covers 200 at 500: the cash sets it, and the page says what the risk would have allowed", () => {
    const r = ok(sizeByRisk({ risk: 100_000, entry: 500, stop: 495, lotSize: 1, cash: 100_000 }));
    assert.equal(r.units, 200);
    assert.equal(r.limitedBy, "cash");
    assert.equal(r.lotsByRisk, 20_000);
    assert.equal(r.lotsByCash, 200);
    assert.equal(r.moneyUsed, 100_000);
    assert.equal(r.lossIfStopHit, 1000);
  });
  it("cash that covers the order to the last rupee is enough; a rupee less drops one share", () => {
    assert.equal(ok(sizeByRisk({ risk: 1_000_000, entry: 500, stop: 495, lotSize: 1, cash: 100_000 })).units, 200);
    assert.equal(ok(sizeByRisk({ risk: 1_000_000, entry: 500, stop: 495, lotSize: 1, cash: 99_999 })).units, 199);
  });
  it("cash that does not cover one share is a reason, not a zero", () => {
    assert.match(refused(sizeByRisk({ risk: 1000, entry: 500, stop: 495, lotSize: 1, cash: 100 })), /does not cover even one share at ₹500\.00/);
    assert.match(refused(sizeByRisk({ risk: 1000, entry: 500, stop: 495, lotSize: 1, cash: 0 })), /does not cover/);
  });
  it("whatever it returns passes the ticket's own funds check, across a spread of prices and cash", () => {
    let n = 0;
    for (const entry of [0.05, 7.35, 99.95, 295.05, 1499.9, 2999.95, 64_321.1]) {
      for (const cash of [500, 12_345.67, 99_999.99, 1_000_000]) {
        for (const gap of [0.05, 0.35, 4.95, 33.3]) {
          if (entry - gap <= 0) continue;
          const r = sizeByRisk({ risk: 25_000, entry, stop: Math.round((entry - gap) * 100) / 100, lotSize: 1, cash });
          if (!r.ok) continue;
          n++;
          assert.equal(fundsError({ side: "buy", qty: r.units, price: entry, cash, held: 0, symbol: "X" }), null, `${entry} ${cash} ${gap}`);
          assert.ok(r.lossIfStopHit <= 25_000 + 1e-6, `${entry} ${cash} ${gap}`);
          assert.ok(r.moneyUsed <= cash + 1e-6);
        }
      }
    }
    assert.ok(n > 40, `only ${n} vectors ran`);
  });
});

describe("options and futures (whole lots)", () => {
  it("lot 75, premium 100, stop 60: 40 lost per unit, 3,000 per lot; risk 10,000 → 3 lots = 225 units, loss 9,000, money 22,500", () => {
    const r = ok(sizeByRisk({ risk: 10_000, entry: 100, stop: 60, lotSize: 75, cash: 1_000_000 }));
    assert.equal(r.lots, 3);
    assert.equal(r.units, 225);
    assert.equal(r.lossIfStopHit, 9000);
    assert.equal(r.moneyUsed, 22_500);
    assert.equal(r.limitedBy, "risk");
  });
  it("a risk of exactly one lot's loss buys one lot; a rupee less buys none, with the loss on a lot in the reason", () => {
    assert.equal(ok(sizeByRisk({ risk: 3000, entry: 100, stop: 60, lotSize: 75, cash: 1_000_000 })).lots, 1);
    assert.match(refused(sizeByRisk({ risk: 2999, entry: 100, stop: 60, lotSize: 75, cash: 1_000_000 })), /less than the loss on one lot if the stop is hit \(₹3,000\.00\)/);
  });
  it("cash is counted in lots: 9,000 of cash covers 1 lot at 100 × 75 = 7,500, not 2", () => {
    const r = ok(sizeByRisk({ risk: 100_000, entry: 100, stop: 60, lotSize: 75, cash: 9000 }));
    assert.equal(r.lots, 1);
    assert.equal(r.units, 75);
    assert.equal(r.limitedBy, "cash");
    assert.match(refused(sizeByRisk({ risk: 100_000, entry: 100, stop: 60, lotSize: 75, cash: 7499 })), /does not cover even one lot/);
  });
  it("a futures-sized lot works the same way: lot 25, price 24000, stop 23900 → 100 lost per unit, 2,500 per lot; risk 12,500 → 5 lots", () => {
    const r = ok(sizeByRisk({ risk: 12_500, entry: 24_000, stop: 23_900, lotSize: 25, cash: 10_000_000 }));
    assert.equal(r.lots, 5);
    assert.equal(r.units, 125);
    assert.equal(r.moneyUsed, 3_000_000);
    assert.equal(r.lossIfStopHit, 12_500);
  });
  it("a lot size that is not known yet is a reason", () => {
    assert.match(refused(sizeByRisk({ risk: 1000, entry: 100, stop: 90, lotSize: null, cash: 1e6 })), /lot size is not known/);
    assert.match(refused(sizeByRisk({ risk: 1000, entry: 100, stop: 90, lotSize: 0, cash: 1e6 })), /lot size is not known/);
  });
});

describe("refusals", () => {
  const base = { risk: 1000, entry: 100, stop: 95, lotSize: 1, cash: 1e6 } as const;
  it("a stop at or above the entry is refused for a buy, with the reason", () => {
    assert.match(refused(sizeByRisk({ ...base, stop: 100 })), /stop-loss has to be below the entry price \(₹100\.00\)/);
    assert.match(refused(sizeByRisk({ ...base, stop: 105 })), /below the entry price/);
  });
  it("for a sale the stop has to be above the entry; below is refused", () => {
    assert.match(refused(sizeByRisk({ ...base, side: "sell", stop: 95 })), /above the entry price/);
    assert.equal(ok(sizeByRisk({ ...base, side: "sell", stop: 105 })).units, 200);
  });
  it("no amount, a zero or negative amount, or one that is not a number", () => {
    for (const risk of [0, -5, NaN, Infinity]) assert.match(refused(sizeByRisk({ ...base, risk })), /amount you are willing to lose/);
  });
  it("no entry price yet", () => {
    assert.match(refused(sizeByRisk({ ...base, entry: null })), /no price to size against/);
    assert.match(refused(sizeByRisk({ ...base, entry: 0 })), /no price to size against/);
  });
  it("a stop that is zero, negative or not a number", () => {
    for (const stop of [0, -1, NaN]) assert.match(refused(sizeByRisk({ ...base, stop })), /stop-loss price above 0/);
  });
  it("a stop so close to the entry that the two round to the same price is refused, not divided by zero", () => {
    assert.match(refused(sizeByRisk({ ...base, entry: 100, stop: 99.99999 })), /too close/);
  });
  it("a risk smaller than one share's loss says so, with the figure", () => {
    assert.match(refused(sizeByRisk({ ...base, risk: 4 })), /₹4\.00 is less than the loss on one share if the stop is hit \(₹5\.00\)/);
  });
});
