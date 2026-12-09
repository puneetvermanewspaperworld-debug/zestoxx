import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { DB_RETRY_MS, LOOKUP_EVERY_MS, pauseFor, pauseSeconds, pauseSecondsHere, resetPauseMemory, setPauseStore, type PauseStore } from "./upstox-pause";

/**
 * The pause after a 429 is shared between server instances through a table, and works from this instance's memory alone when there is no table.
 * "Two instances" here are two memories (resetPauseMemory between them) over one store.
 */
let reads = 0;
let writes: [string, number][] = [];
const table = new Map<string, number>();
const goodStore: PauseStore = {
  async read(scope) {
    reads++;
    return table.get(scope) ?? null;
  },
  async write(scope, until) {
    writes.push([scope, until]);
    table.set(scope, Math.max(table.get(scope) ?? 0, until));
  },
};
const brokenStore: PauseStore = {
  async read() {
    reads++;
    throw new Error('relation "UpstoxPause" does not exist');
  },
  async write() {
    throw new Error('relation "UpstoxPause" does not exist');
  },
};

beforeEach(() => {
  reads = 0;
  writes = [];
  table.clear();
  resetPauseMemory();
});
afterEach(() => setPauseStore(null));

describe("the shared 429 pause", () => {
  it("a 429 met by one instance pauses another instance, which never saw it", async () => {
    setPauseStore(goodStore);
    const t0 = 1_000_000;
    await pauseFor("candles-minute", 90, t0); // instance A meets the 429
    assert.equal(writes.length, 1);
    resetPauseMemory(); // instance B: its own memory knows nothing
    const left = await pauseSeconds("candles-minute", t0 + 10_000);
    assert.ok(left > 70 && left <= 80, `B is paused for what is left of A's 90 s (got ${left})`);
    assert.equal(await pauseSeconds("candles-minute", t0 + 91_000), 0, "and not a second longer");
  });

  it("the pause is per API: a 429 on one scope does not stop calls on another", async () => {
    setPauseStore(goodStore);
    await pauseFor("candles-minute", 60, 1_000_000);
    resetPauseMemory();
    assert.equal(await pauseSeconds("ltp", 1_001_000), 0);
  });

  it("an instance that is paused does not ask the table again; one that is not asks at most every few seconds", async () => {
    setPauseStore(goodStore);
    const t0 = 2_000_000;
    for (let i = 0; i < 50; i++) await pauseSeconds("ltp", t0 + i * 50); // 50 calls inside 2.5 s
    assert.equal(reads, 1);
    await pauseSeconds("ltp", t0 + LOOKUP_EVERY_MS + 1);
    assert.equal(reads, 2);
    table.set("ltp", t0 + 300_000);
    await pauseSeconds("ltp", t0 + 2 * LOOKUP_EVERY_MS + 2); // learns of a pause...
    const n = reads;
    for (let i = 0; i < 20; i++) await pauseSeconds("ltp", t0 + 11_000 + i);
    assert.equal(reads, n, "...and then needs no more lookups while it lasts");
  });

  it("never shortens a pause already recorded", async () => {
    setPauseStore(goodStore);
    await pauseFor("ltp", 300, 3_000_000);
    await pauseFor("ltp", 30, 3_000_100);
    assert.equal(table.get("ltp"), 3_000_000 + 300_000);
    assert.ok(pauseSecondsHere("ltp", 3_000_200) > 290);
  });

  it("without the table, it works from this instance's memory: the pause still holds here, nothing throws", async () => {
    setPauseStore(brokenStore);
    const t0 = 4_000_000;
    await assert.doesNotReject(() => pauseFor("ltp", 60, t0));
    assert.ok(pauseSecondsHere("ltp", t0 + 1_000) > 50);
    assert.ok((await pauseSeconds("ltp", t0 + 2_000)) > 50);
    resetPauseMemory();
    assert.equal(await pauseSeconds("ltp", t0 + 3_000), 0, "another instance cannot know, and is not broken by that");
  });

  it("without any store (no database configured) it is memory only", async () => {
    setPauseStore(null);
    await pauseFor("ltp", 45, 5_000_000);
    assert.ok((await pauseSeconds("ltp", 5_001_000)) > 40);
  });

  it("after a failed table call it leaves the table alone for a while, then tries it again", async () => {
    setPauseStore(brokenStore);
    const t0 = 6_000_000;
    await pauseSeconds("ltp", t0);
    await pauseSeconds("candles-minute", t0 + 1);
    await pauseSeconds("ltp", t0 + LOOKUP_EVERY_MS + 1);
    assert.equal(reads, 1, "one failed call, then none for DB_RETRY_MS");
    await pauseSeconds("ltp", t0 + DB_RETRY_MS + 1);
    assert.equal(reads, 2);
  });
});
