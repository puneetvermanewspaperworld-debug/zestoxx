import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { cacheControlFor, clearFresh, freshMemo } from "./fresh";

/** The age limit of a cached price: an entry older than it is never served, the caller waits for a new one. Time is moved by hand. */
let now = 1_000_000;
beforeEach(() => {
  clearFresh();
  now = 1_000_000;
  mock.method(Date, "now", () => now);
});
afterEach(() => mock.restoreAll());

describe("freshMemo", () => {
  it("serves the held answer within the age limit, one load for many callers", async () => {
    let loads = 0;
    const load = async () => ++loads;
    const [a, b] = await Promise.all([freshMemo("k", 10_000, load), freshMemo("k", 10_000, load)]);
    now += 9_000;
    const c = await freshMemo("k", 10_000, load);
    assert.deepEqual([a.value, b.value, c.value, loads], [1, 1, 1, 1]);
  });

  it("after a quiet spell the first caller waits for a fresh answer and is never given the old one", async () => {
    let loads = 0;
    const load = async () => ++loads;
    assert.equal((await freshMemo("k", 10_000, load)).value, 1);
    now += 5 * 60_000; // five minutes with nobody asking
    const first = await freshMemo("k", 10_000, load);
    assert.equal(first.value, 2, "the first request after the gap got a new answer, not the 5-minute-old one");
    assert.equal(first.at, now);
  });

  it("a load that fails is not held, and nothing old is served in its place", async () => {
    await freshMemo("k", 10_000, async () => "old");
    now += 11_000;
    await assert.rejects(() => freshMemo("k", 10_000, async () => Promise.reject(new Error("feed down"))), /feed down/);
    let loads = 0;
    const r = await freshMemo("k", 10_000, async () => ++loads);
    assert.equal(r.value, 1);
  });

  it("a forced load skips a held answer once it is old enough, and not sooner (the feed is not asked faster than that)", async () => {
    let loads = 0;
    const load = async () => ++loads;
    await freshMemo("k", 15_000, load);
    now += 2_000;
    assert.equal((await freshMemo("k", 15_000, load, { force: true })).value, 1, "2 s old: too young to force");
    now += 4_000;
    assert.equal((await freshMemo("k", 15_000, load, { force: true })).value, 2, "6 s old: forced");
    now += 1_000;
    assert.equal((await freshMemo("k", 15_000, load, { force: true, forceAfterMs: 500 })).value, 3, "a snapshot may be forced sooner");
  });
});

describe("cacheControlFor", () => {
  it("lets the CDN keep an answer for what is left of its age, never longer, and never stale-while-revalidate", () => {
    assert.equal(cacheControlFor(1000, 10_000, 1000), "public, s-maxage=10");
    assert.equal(cacheControlFor(1000, 10_000, 5_500), "public, s-maxage=5");
    assert.equal(cacheControlFor(1000, 10_000, 10_500), "no-store");
    assert.equal(cacheControlFor(1000, 10_000, 99_000), "no-store");
    assert.ok(!/stale-while-revalidate/.test(cacheControlFor(1000, 10_000, 1000)));
  });
});
