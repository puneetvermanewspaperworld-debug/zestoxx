import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bsm } from "./pricing";
import { computeStatic, evaluate, prepareLegs, optionQ, type LegInput } from "./engine";
import { buildMarket } from "./freeze";
import { grossLimits, premiumSummary } from "./premium";
import {
  CARRY_BAND_HIGH,
  CARRY_BAND_LOW,
  FORWARD_WARNING,
  chainForwardCheck,
  daysToExpiry,
  quoteFromSnapshot,
  snapshotForward,
  type FnoLeg,
  type FnoSnapshot,
  type FnoStrike,
} from "./snapshot";

/**
 * What the options say about their own forward, and what the analyzer does about it. Built from the Friday 4 Dec 2026 close of Nifty
 * (index 25,698.90; the exchange's last update 16:00 IST; the last option trades 15:40 IST): the 8 Dec options implied a forward 53.9 above
 * the index, the 29 Dec options 141.5 and the 25 Jan options 303.6. The futures priced a carry of 7.5% (29 Dec) and 8.1% (25 Jan).
 */
const SPOT = 25698.9;
const FEED = "2026-12-04T10:30:00.000Z"; // 16:00 IST
const TRADE = "2026-12-04T10:09:59.000Z"; // 15:40 IST
const R = 0.065;
const Q = 0.013;
const COSTS = { r: 6.5, q: 1.3, brokerage: 20, slab: 30 };

const blank = (): Omit<FnoLeg, "ltp" | "iv"> => ({ bid: null, ask: null, oi: 1, delta: null, gamma: null, theta: null, vega: null, lastTrade: null });
const mk = (price: number, lastTrade: string): FnoLeg => ({ ...blank(), iv: 15, ltp: price, bid: price - 0.4, ask: price + 0.4, lastTrade });

/** A chain whose parity forward is exactly `spot × e^(carry × T)`: every strike priced at 17% with the yield that gives that carry. */
function chainImplying(carry: number, dte: number, trade = TRADE): FnoStrike[] {
  const T = dte / 365;
  const qChain = R - carry;
  const out: FnoStrike[] = [];
  for (let K = SPOT - 500; K <= SPOT + 500; K += 50) {
    const k = Math.round(K / 50) * 50;
    out.push({ strike: k, ce: mk(bsm("CE", SPOT, k, T, 0.17, R, qChain).price, trade), pe: mk(bsm("PE", SPOT, k, T, 0.17, R, qChain).price, trade) });
  }
  return out;
}
const snap = (expiry: string, chain: FnoStrike[], over: Partial<FnoSnapshot> = {}): FnoSnapshot => ({
  asOf: "2026-12-05T15:07:48.173Z", feedAsOf: FEED, source: "delayed", underlying: "NIFTY", expiry, expiries: [expiry], spot: SPOT, chainSpot: SPOT, vix: 11.5, vixPrevClose: 11.8,
  vixPercentile: 10, atmIv: 12, lot: 65, step: 50, pcr: 1, chain, ...over,
});
const dteOf = (expiry: string) => daysToExpiry(expiry, new Date(FEED));
const carryOf = (points: number, dte: number) => Math.log((SPOT + points) / SPOT) / (dte / 365);

const WEEKLY = "2026-12-08";
const weeklyDte = dteOf(WEEKLY); // 3.979 days
// the weekly: the options' forward is 53.9 points above the index, a carry of about 19% a year, where the Costs fields give 14.6 points
const weekly = snap(WEEKLY, chainImplying(carryOf(53.9, weeklyDte), weeklyDte));

const spreadLegs: LegInput[] = [
  { id: 1, side: "B", type: "CE", strike: 25700, lots: 1, price: null },
  { id: 2, side: "S", type: "CE", strike: 25900, lots: 1, price: null },
];

describe("the band is a named assumption", () => {
  it("3% to 10% a year, from the futures' 7.5% to 8.3% on 4 Dec 2026", () => {
    assert.equal(CARRY_BAND_LOW, 0.03);
    assert.equal(CARRY_BAND_HIGH, 0.1);
  });
});

describe("the options agree with one another but sit away from the index: a note, no warning, priced off their own forward", () => {
  const f = snapshotForward(weekly, R, Q, weeklyDte)!;
  it("the note states the two measured numbers and nothing else", () => {
    assert.equal(f.verdict, "offset");
    assert.equal(f.note, "The options imply a forward 54 points above the index; carry at the assumed rate would be 15 points.");
    assert.doesNotMatch(f.note!, /stale|misalign|close|wrong|error/i);
  });
  it("there is no warning, and no strike is marked low confidence", () => {
    assert.equal(f.warning, null);
    const q = quoteFromSnapshot(weekly, { r: R, q: Q, dte: weeklyDte })!;
    for (const K of [25500, 25700, 25900]) assert.equal(q("CE", K)?.low, undefined, `CE ${K}`);
    assert.equal(q("PE", 25700)?.low, undefined);
  });
  it("the market carries the yield that puts the model's forward where the options' is", () => {
    const m = buildMarket(weekly, {}, COSTS, "expire", "index")!;
    assert.ok(m.qOpt != null);
    assert.equal(m.q, 1.3, "the typed yield is left alone");
    const T = m.dte / 365;
    const F = SPOT * Math.exp((m.r / 100 - optionQ(m)) * T);
    assert.ok(Math.abs(F - (SPOT + 53.9)) < 0.5, `forward ${F}`);
  });
  it("a call and a put at one strike read the same volatility with it, and several points apart without it", () => {
    const m = buildMarket(weekly, {}, COSTS, "expire", "index")!;
    const quote = quoteFromSnapshot(weekly, { r: R, q: Q, dte: m.dte })!;
    const ivs = (mm: typeof m) => {
      const P = prepareLegs([{ id: 1, side: "B", type: "CE", strike: 25700, lots: 1, price: null }, { id: 2, side: "B", type: "PE", strike: 25700, lots: 1, price: null }], mm, quote);
      return { ce: (P[0].iv as number) * 100, pe: (P[1].iv as number) * 100 };
    };
    const after = ivs(m);
    assert.ok(Math.abs(after.ce - after.pe) < 0.05, `with it: CE ${after.ce.toFixed(2)} PE ${after.pe.toFixed(2)}`);
    const { qOpt: _drop, ...plain } = m;
    void _drop;
    const before = ivs(plain);
    assert.ok(Math.abs(before.ce - before.pe) > 2, `without it: CE ${before.ce.toFixed(2)} PE ${before.pe.toFixed(2)}`);
  });
  it("the payoff at expiry is on the index level and does not change; nor do the entry prices, the net debit, the limits or the break-even", () => {
    const m = buildMarket(weekly, {}, COSTS, "expire", "index")!;
    const { qOpt: _drop, ...plain } = m;
    void _drop;
    const quote = quoteFromSnapshot(weekly, { r: R, q: Q, dte: m.dte })!;
    const run = (mm: typeof m) => {
      const P = prepareLegs(spreadLegs, mm, quote);
      const st = computeStatic(P, mm);
      return { P, sum: premiumSummary(P), lim: grossLimits(P, mm, st), gross: [24000, 25700, 25800, 25900, 27000].map((x) => evaluate(P, mm, x, mm.dte, 0, "expire").gross) };
    };
    const a = run(m);
    const b = run(plain);
    assert.deepEqual(a.P.map((l) => l.entry), b.P.map((l) => l.entry));
    assert.deepEqual(a.gross, b.gross);
    assert.equal(a.sum.net, b.sum.net);
    assert.deepEqual(a.lim, b.lim);
  });
  it("a futures leg keeps the model's own yield", () => {
    const m = buildMarket(weekly, {}, COSTS, "expire", "index")!;
    const { qOpt: _drop, ...plain } = m;
    void _drop;
    const fut: LegInput[] = [{ id: 1, side: "B", type: "FUT", strike: 0, lots: 1, price: null }];
    assert.equal(prepareLegs(fut, m)[0].entry, prepareLegs(fut, plain)[0].entry);
  });
  it("typing anything over the feed drops the chain, and the forward with it; a simulated chain never has one", () => {
    assert.equal(buildMarket(weekly, { dte: 3 }, COSTS, "expire", "index")!.qOpt, undefined);
    assert.equal(buildMarket(weekly, { spot: 25700 }, COSTS, "expire", "index")!.qOpt, undefined);
    assert.equal(buildMarket({ ...weekly, source: "simulated" }, {}, COSTS, "expire", "index")!.qOpt, undefined);
  });
  it("an implied carry below the band is the same kind of case, said as below", () => {
    const dte = dteOf("2026-12-29");
    const lowCarry = snap("2026-12-29", chainImplying(0.005, dte));
    const g = snapshotForward(lowCarry, R, Q, dte)!;
    assert.equal(g.verdict, "offset");
    assert.match(g.note!, /^The options imply a forward [0-9]+ points above the index; carry at the assumed rate would be [0-9]+ points[.]$/);
  });
});

describe("the parity forwards disagree with one another: a warning", () => {
  // one strike's call is 20 points dearer than its put and the other strikes allow: the five forwards no longer agree
  const chain = chainImplying(carryOf(53.9, weeklyDte), weeklyDte).map((r) => (r.strike === 25700 ? { ...r, ce: mk(r.ce.ltp + 20, TRADE) } : r));
  const bad = snap(WEEKLY, chain);
  const f = snapshotForward(bad, R, Q, weeklyDte)!;
  it("says so, with the spread of the estimates in points, and gives no note", () => {
    assert.equal(f.verdict, "disagree");
    assert.ok(f.spreadPoints > 15, String(f.spreadPoints));
    assert.ok(f.warning!.startsWith(FORWARD_WARNING), f.warning!);
    assert.match(f.warning!, /parity forwards near the money span 20 points/);
    assert.equal(f.note, null);
  });
  it("marks every strike's price, and prices nothing off the options' forward", () => {
    const q = quoteFromSnapshot(bad, { r: R, q: Q, dte: weeklyDte })!;
    for (const K of [25500, 25700, 25900]) assert.ok(q("CE", K)?.low?.startsWith(FORWARD_WARNING), `CE ${K}`);
    assert.equal(buildMarket(bad, {}, COSTS, "expire", "index")!.qOpt, undefined);
  });
});

describe("the chain's latest trade is far in time from the index's last update: a warning", () => {
  const later = (minutes: number) => new Date(Date.parse(TRADE) + minutes * 60_000).toISOString();
  const chain = chainImplying(carryOf(53.9, weeklyDte), weeklyDte);
  it("90 minutes apart", () => {
    const old = snap(WEEKLY, chain, { feedAsOf: later(90) });
    const f = snapshotForward(old, R, Q, weeklyDte)!;
    assert.equal(f.verdict, "stale");
    assert.equal(f.minutesApart, 90);
    assert.match(f.warning!, /the chain's latest trade is 90 minutes older than the index's last update/);
    assert.equal(f.note, null);
    const q = quoteFromSnapshot(old, { r: R, q: Q, dte: weeklyDte })!;
    assert.ok(q("PE", 25700)?.low?.startsWith(FORWARD_WARNING));
    assert.equal(buildMarket(old, {}, COSTS, "expire", "index")!.qOpt, undefined, "nothing is priced off a forward the times do not support");
  });
  it("the chain's trades newer than the index are the same warning, read the other way round", () => {
    const f = snapshotForward(snap(WEEKLY, chain, { feedAsOf: later(-45) }), R, Q, weeklyDte)!;
    assert.equal(f.verdict, "stale");
    assert.match(f.warning!, /minutes newer than the index's last update/);
  });
  it("the 20 minutes of a normal close (trades 15:40, index 16:00) are not a mismatch", () => {
    const f = snapshotForward(weekly, R, Q, weeklyDte)!;
    assert.equal(f.minutesApart, 20);
    assert.notEqual(f.verdict, "stale");
  });
  it("an unknown time is never read as stale", () => {
    const f = snapshotForward(snap(WEEKLY, chain, { feedAsOf: null }), R, Q, weeklyDte)!;
    assert.equal(f.minutesApart, null);
    assert.notEqual(f.verdict, "stale");
  });
});

describe("a forward the carry band can explain is not an alarm: a far expiry at about 8%", () => {
  const E = "2027-01-25"; // 52 days; the options imply 8.1% a year, the futures 8.1%, the Costs fields 5.2%
  const dte = dteOf(E);
  const far = snap(E, chainImplying(carryOf(303.6, dte), dte));
  it("is consistent: no note, no warning, no strike marked", () => {
    const f = snapshotForward(far, R, Q, dte)!;
    near(Math.log((f.impliedForward) / SPOT) / (dte / 365), 0.0825, 0.001);
    assert.equal(f.verdict, "consistent");
    assert.equal(f.note, null);
    assert.equal(f.warning, null);
    assert.equal(quoteFromSnapshot(far, { r: R, q: Q, dte })!("CE", 25700)?.low, undefined);
    assert.equal(buildMarket(far, {}, COSTS, "expire", "index")!.qOpt, undefined);
  });
  it("the old tolerance (spot × (0.1% + 0.5% a year)) would have fired here: the gap is 112.6 points against 44", () => {
    const T = dte / 365;
    const gap = snapshotForward(far, R, Q, dte)!.gapPoints;
    const oldTolerance = SPOT * (0.001 + 0.005 * T);
    assert.ok(gap > oldTolerance * 2, `${gap} vs ${oldTolerance}`);
  });
});

describe("the 29 Dec case: the futures-level carry of about 7.5% is no warning and no note", () => {
  const E = "2026-12-29";
  const dte = dteOf(E); // 24.98 days
  const dec = snap(E, chainImplying(Math.log(25830.8 / SPOT) / (dte / 365), dte)); // the 29 Dec future closed at 25,830.80
  it("is consistent", () => {
    const f = snapshotForward(dec, R, Q, dte)!;
    near(f.impliedForward - SPOT, 131.9, 0.5);
    assert.equal(f.verdict, "consistent");
    assert.equal(f.note, null);
    assert.equal(f.warning, null);
    assert.equal(quoteFromSnapshot(dec, { r: R, q: Q, dte })!("CE", 25700)?.low, undefined);
  });
  it("the model's 5.2% would give only 91.6 points of carry, and that is not what is checked against", () => {
    const f = snapshotForward(dec, R, Q, dte)!;
    near(f.modelForward - SPOT, 91.6, 0.2);
  });
});

describe("too little data", () => {
  it("one strike is not enough to say anything", () => {
    assert.equal(chainForwardCheck({ spot: SPOT, chain: chainImplying(0.05, 4).slice(0, 1), feedAsOf: FEED }, R, Q, 4), null);
  });
});

function near(actual: number, expected: number, tol: number) {
  assert.ok(Math.abs(actual - expected) <= tol, `got ${actual}, want ${expected} ± ${tol}`);
}
