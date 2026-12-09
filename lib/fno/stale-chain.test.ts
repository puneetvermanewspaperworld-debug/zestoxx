import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CHAIN_LAG_MAX_MS, chainIsStale, chainLagMs, type FnoSnapshot } from "./snapshot";
import { pointWord } from "./format";

const snap = (over: Partial<FnoSnapshot> = {}): FnoSnapshot => ({
  asOf: "2026-12-08T04:34:30Z",
  feedAsOf: "2026-12-08T04:34:29Z",
  chainAt: "2026-12-08T04:34:25Z",
  indexAt: "2026-12-08T04:34:30Z",
  source: "live",
  underlying: "NIFTY",
  expiry: "2026-12-10",
  expiries: ["2026-12-10"],
  spot: 25974.55,
  chainSpot: 25921.2,
  vix: 14.9,
  vixPrevClose: 15,
  vixPercentile: 40,
  atmIv: 14,
  lot: 75,
  step: 50,
  pcr: 1,
  chain: [],
  ...over,
});

describe("the option chain's time against the index's", () => {
  it("measures how much later the index quote was taken than the chain", () => {
    assert.equal(chainLagMs(snap()), 5_000);
    assert.equal(chainLagMs(snap({ chainAt: null })), null);
    assert.equal(chainLagMs(snap({ indexAt: "not a time" })), null);
  });

  it("with the market open, more than 30 s apart is stale, either way round; 30 s or less is not", () => {
    assert.equal(chainIsStale(snap({ chainAt: "2026-12-08T04:33:50Z" }), true), true); // 40 s
    assert.equal(chainIsStale(snap({ chainAt: "2026-12-08T04:34:30Z", indexAt: "2026-12-08T04:33:50Z" }), true), true); // chain 40 s newer
    assert.equal(chainIsStale(snap({ chainAt: new Date(Date.parse("2026-12-08T04:34:30Z") - CHAIN_LAG_MAX_MS).toISOString() }), true), false);
  });

  it("is not judged with the market shut, on a simulated snapshot, or when a time is missing", () => {
    const old = { chainAt: "2026-12-08T04:30:00Z" };
    assert.equal(chainIsStale(snap(old), false), false);
    assert.equal(chainIsStale(snap({ ...old, source: "simulated" }), true), false);
    assert.equal(chainIsStale(snap({ chainAt: null }), true), false);
  });
});

describe("'point' and 'points'", () => {
  it("one is a point, anything else is points (the same rule the plain-words lines use)", () => {
    assert.equal(pointWord(1), "point");
    assert.equal(pointWord(-1), "point");
    assert.equal(pointWord(0), "points");
    assert.equal(pointWord(2), "points");
    assert.equal(pointWord(5), "points");
    assert.equal(pointWord(0.5), "points");
    assert.equal(pointWord(1.5), "points");
  });
});
