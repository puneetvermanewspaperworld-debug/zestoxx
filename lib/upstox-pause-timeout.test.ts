import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { clearFresh } from "./fresh";
import { fetchUpstoxQuotes, resetPriceCache } from "./price-cache";
import { resetBudget } from "./upstox-budget";
import { DB_RETRY_MS, LOOKUP_EVERY_MS, pauseFor, pauseSeconds, pauseSecondsHere, pauseTiming, resetPauseMemory, setPauseStore, type PauseStore } from "./upstox-pause";

/**
 * The pause table must never make a price route wait: a read or a write that does not answer is given up on after `pauseTiming.dbTimeoutMs` (shortened
 * here), the in-memory pause already holds, a failed read and a failed write are retried on separate timers, and a slow answer that lands after the
 * timeout does nothing.
 */
const TIMEOUT = 40;
const SLACK = 1_000; // far more than the timeout, far less than "never"
const never = () => new Promise<never>(() => {});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const took = async (f: () => Promise<unknown>) => {
  const t = performance.now();
  await f();
  return performance.now() - t;
};

let reads = 0;
let writes: [string, number][] = [];
const saved = pauseTiming.dbTimeoutMs;
beforeEach(() => {
  reads = 0;
  writes = [];
  resetPauseMemory();
  pauseTiming.dbTimeoutMs = TIMEOUT;
});
afterEach(() => {
  setPauseStore(null);
  pauseTiming.dbTimeoutMs = saved;
});

describe("a store that never answers", () => {
  it("a read gives up after the timeout and answers from memory (no pause known: 0)", { timeout: 5_000 }, async () => {
    setPauseStore({ read: () => (reads++, never()), write: async () => {} });
    let left = -1;
    const ms = await took(async () => (left = await pauseSeconds("ltp", 9_000_000)));
    assert.equal(left, 0);
    assert.ok(ms >= TIMEOUT - 5 && ms < SLACK, `waited ${ms.toFixed(0)} ms`);
  });

  it("a pause held in memory is reported at once, without waiting on a table that never answers", { timeout: 5_000 }, async () => {
    setPauseStore({ read: () => (reads++, never()), write: () => never() });
    const t0 = 9_100_000;
    await pauseFor("ltp", 90, t0); // gives up on the write; the memory pause is set
    let left = 0;
    const ms = await took(async () => (left = await pauseSeconds("ltp", t0 + 1_000)));
    assert.ok(left > 80);
    assert.equal(reads, 0, "no lookup is needed while this instance knows of a pause");
    assert.ok(ms < TIMEOUT);
  });

  it("a write gives up after the timeout, and the in-memory pause is already in place", { timeout: 5_000 }, async () => {
    setPauseStore({ read: async () => null, write: () => (writes.push(["w", 0]), never()) });
    const t0 = 9_200_000;
    const ms = await took(() => pauseFor("ltp", 90, t0));
    assert.ok(ms >= TIMEOUT - 5 && ms < SLACK, `waited ${ms.toFixed(0)} ms`);
    assert.ok(pauseSecondsHere("ltp", t0 + 1_000) > 80, "this instance is paused");
  });

  it("after a timed-out read, the table is left alone for DB_RETRY_MS, then asked again", { timeout: 5_000 }, async () => {
    setPauseStore({ read: () => (reads++, never()), write: async () => {} });
    const t0 = 9_300_000;
    await pauseSeconds("ltp", t0);
    await pauseSeconds("ltp", t0 + LOOKUP_EVERY_MS + 1);
    assert.equal(reads, 1);
    await pauseSeconds("ltp", t0 + DB_RETRY_MS + 1);
    assert.equal(reads, 2);
  });

  it("after a timed-out write, the next 429 inside DB_RETRY_MS does not wait on the table again", { timeout: 5_000 }, async () => {
    setPauseStore({ read: async () => null, write: () => (writes.push(["w", 0]), never()) });
    const t0 = 9_400_000;
    await pauseFor("ltp", 60, t0);
    const ms = await took(() => pauseFor("candles-minute", 60, t0 + 1_000));
    assert.equal(writes.length, 1, "no second try inside the retry time");
    assert.ok(ms < TIMEOUT, `the second one returned at once (${ms.toFixed(0)} ms)`);
    await pauseFor("ltp", 60, t0 + DB_RETRY_MS + 1);
    assert.equal(writes.length, 2, "tried again afterwards");
  });
});

describe("separate retry timers for reads and writes", () => {
  it("a failed read does not switch off writes", async () => {
    const table = new Map<string, number>();
    setPauseStore({
      read: async () => {
        reads++;
        throw new Error("read failed");
      },
      write: async (s, u) => void (writes.push([s, u]), table.set(s, u)),
    });
    const t0 = 9_500_000;
    await pauseSeconds("ltp", t0); // the read fails: reads are off for DB_RETRY_MS
    await pauseFor("ltp", 60, t0 + 1_000); // a write right after still goes through
    assert.equal(writes.length, 1);
    assert.equal(table.get("ltp"), t0 + 1_000 + 60_000);
  });

  it("a timed-out read does not switch off writes either", { timeout: 5_000 }, async () => {
    setPauseStore({ read: () => never(), write: async (s, u) => void writes.push([s, u]) });
    const t0 = 9_600_000;
    await pauseSeconds("ltp", t0);
    await pauseFor("ltp", 60, t0 + 1_000);
    assert.equal(writes.length, 1);
  });

  it("a failed write does not switch off reads", async () => {
    const table = new Map<string, number>([["ltp", 9_700_000 + 120_000]]);
    setPauseStore({
      read: async (s) => (reads++, table.get(s) ?? null),
      write: async () => {
        throw new Error("write failed");
      },
    });
    const t0 = 9_700_000;
    await pauseFor("candles-minute", 60, t0); // fails: writes are off
    const left = await pauseSeconds("ltp", t0 + 1_000); // another instance's pause is still learnt
    assert.ok(left > 110, `got ${left}`);
    assert.equal(reads, 1);
  });
});

describe("a slow answer that lands after the timeout does nothing", () => {
  it("a late read cannot shorten a newer pause", { timeout: 5_000 }, async () => {
    const t0 = 9_800_000;
    setPauseStore({
      read: async () => {
        await sleep(TIMEOUT * 3);
        return t0 + 60_000; // an old, shorter pause than the one recorded meanwhile
      },
      write: async () => {},
    });
    const lookup = pauseSeconds("ltp", t0); // slow: nothing is held yet
    await pauseFor("ltp", 300, t0 + 5); // a 429 met while the lookup is out: 300 s
    await lookup;
    await sleep(TIMEOUT * 5); // the slow read has now answered
    assert.ok(pauseSecondsHere("ltp", t0 + 10) > 290, `the newer pause stands (got ${pauseSecondsHere("ltp", t0 + 10)} s)`);
  });

  it("a late read does not become a pause the timed-out lookup did not report", { timeout: 5_000 }, async () => {
    const t0 = 9_900_000;
    setPauseStore({
      read: async () => {
        await sleep(TIMEOUT * 3);
        return t0 + 60_000;
      },
      write: async () => {},
    });
    assert.equal(await pauseSeconds("ltp", t0), 0, "gave up: no pause known");
    await sleep(TIMEOUT * 5);
    assert.equal(pauseSecondsHere("ltp", t0 + 10), 0, "and the late answer was dropped");
  });

  it("a late write leaves this instance's memory as it was", { timeout: 5_000 }, async () => {
    const table = new Map<string, number>();
    const t0 = 10_000_000;
    setPauseStore({
      read: async () => null,
      write: async (s, u) => {
        await sleep(TIMEOUT * 3);
        table.set(s, Math.max(table.get(s) ?? 0, u)); // the real statement keeps the longer pause (GREATEST)
      },
    });
    table.set("ltp", t0 + 600_000);
    const ms = await took(() => pauseFor("ltp", 60, t0));
    assert.ok(ms < TIMEOUT * 2, `gave up at the timeout, not when the slow write finished (${ms.toFixed(0)} ms)`);
    await sleep(TIMEOUT * 5);
    assert.equal(table.get("ltp"), t0 + 600_000, "the table's longer pause is kept");
    assert.ok(pauseSecondsHere("ltp", t0 + 1_000) <= 60);
  });
});

describe("a 429 response does not wait longer than the timeout", () => {
  const realFetch = globalThis.fetch;
  const realToken = process.env.UPSTOX_ANALYTICS_TOKEN;
  beforeEach(() => {
    clearFresh();
    resetPriceCache();
    resetBudget();
    process.env.UPSTOX_ANALYTICS_TOKEN = "test-token";
    globalThis.fetch = (async () => new Response("slow down", { status: 429, headers: { "retry-after": "90" } })) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    if (realToken === undefined) delete process.env.UPSTOX_ANALYTICS_TOKEN;
    else process.env.UPSTOX_ANALYTICS_TOKEN = realToken;
  });

  it("the quote call that meets a 429 fails at once even though the table's write never answers", { timeout: 5_000 }, async () => {
    const store: PauseStore = { read: async () => null, write: () => (writes.push(["w", 0]), never()) };
    setPauseStore(store);
    const ms = await took(() => assert.rejects(() => fetchUpstoxQuotes("t"), /429/));
    assert.equal(writes.length, 1, "it did try the table");
    assert.ok(ms < SLACK, `the failing response took ${ms.toFixed(0)} ms`);
    assert.ok(pauseSecondsHere("ltp") > 80, "and this instance is paused");
  });
});
