import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { clearFresh } from "./fresh";
import { PRICE_MAX_AGE_MS, PRICE_PATH, fixedQuotesAt, priceCacheControl, priceMaxAgeMs, priceStats, priceTiming, pricesFor, resetPriceCache } from "./price-cache";
import { LIMIT_PER_MINUTE, callCounts, pathCallCounts, resetBudget, spendUpstoxCall } from "./upstox-budget";
import { resetPauseMemory } from "./upstox-pause";
import { GET as statsRoute } from "../app/api/prices/stats/route";
import { GET as marketData } from "../app/api/market-data/route";

/**
 * The shared price read (lib/price-cache.ts): one batched call for everything anyone is looking at, nothing older than 3 s served, every call counted.
 * Upstox is replaced by a stand-in for fetch, and time is moved by hand.
 */
const realFetch = globalThis.fetch;
const realToken = process.env.UPSTOX_ANALYTICS_TOKEN;
let now = 9_000_000;
let urls: string[] = [];
let tick = 0;
/** keys the stand-in has no recent trade for */
let silent = new Set<string>();
let status = 200;

const keysOf = (url: string): string[] => decodeURIComponent(new URL(url).searchParams.get("instrument_key") ?? "").split(",");

beforeEach(() => {
  clearFresh();
  resetPriceCache();
  resetBudget();
  resetPauseMemory();
  now = 9_000_000;
  urls = [];
  tick = 0;
  silent = new Set();
  status = 200;
  // no wait between reads, except in the tests of that wait; a wait moves the clock by hand
  priceTiming.minReadGapMs = 0;
  priceTiming.sleep = async (ms) => {
    const until = now + ms;
    await Promise.resolve();
    now = Math.max(now, until); // several waiters wake at the same moment, not one after another
  };
  mock.method(Date, "now", () => now);
  process.env.UPSTOX_ANALYTICS_TOKEN = "test-token";
  globalThis.fetch = (async (url: string) => {
    urls.push(String(url));
    if (status !== 200) return new Response("slow down", { status, headers: { "retry-after": "60" } });
    tick++;
    const data: Record<string, unknown> = {};
    for (const k of keysOf(String(url))) {
      if (silent.has(k)) continue;
      data[k.replace("|", ":")] = { instrument_token: k, last_price: 1_000 + tick, cp: 990, volume: 7 };
    }
    return new Response(JSON.stringify({ status: "success", data }), { status: 200 });
  }) as typeof fetch;
});
afterEach(() => {
  mock.restoreAll();
  globalThis.fetch = realFetch;
  if (realToken === undefined) delete process.env.UPSTOX_ANALYTICS_TOKEN;
  else process.env.UPSTOX_ANALYTICS_TOKEN = realToken;
});

const ask = (...keys: string[]) => pricesFor("t", keys);
const price = (r: Awaited<ReturnType<typeof ask>>, key: string) => r.quotes.get(key)?.quote?.ltp;

describe("one batched call for the union of what is asked", () => {
  it("a second list asked for inside the 3 s joins the next call, and the first list's prices ride along: two calls for three lists, not three", async () => {
    await ask("NSE_EQ|A", "NSE_EQ|B");
    assert.equal(urls.length, 1);
    now += 1_000;
    await ask("NSE_EQ|C"); // new instrument: a read is needed, and it reads A and B too
    assert.equal(urls.length, 2);
    assert.deepEqual(keysOf(urls[1]).sort(), ["NSE_EQ|A", "NSE_EQ|B", "NSE_EQ|C"]);
    now += 1_000;
    const again = await ask("NSE_EQ|A", "NSE_EQ|B"); // read a second ago, together with C
    assert.equal(urls.length, 2, "A and B were refreshed by C's call: nothing more to read");
    assert.equal(price(again, "NSE_EQ|A"), 1_002);
  });

  it("many requests at once for different lists share the read under way, and one more for what it left out", async () => {
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => ask(`NSE_EQ|S${i}`, "NSE_EQ|COMMON")));
    assert.ok(urls.length <= 2, `${urls.length} calls for twenty requests`);
    for (const r of all) assert.equal(r.quotes.size, 2);
  });

  it("an instrument nobody has asked about for 30 s drops out of the union", async () => {
    await ask("NSE_EQ|OLD");
    now += 31_000;
    await ask("NSE_EQ|NEW");
    assert.deepEqual(keysOf(urls[1]), ["NSE_EQ|NEW"]);
  });

  it("past 500 instruments a read is several calls of at most 500 keys each, and the maximum age grows to match (3 s per call)", async () => {
    const keys = Array.from({ length: 1_200 }, (_, i) => `NSE_EQ|K${i}`);
    await ask(...keys);
    assert.equal(urls.length, 3);
    for (const u of urls) assert.ok(keysOf(u).length <= 500);
    assert.equal(priceMaxAgeMs(1_200), 9_000);
    assert.equal(priceStats().maxAgeMs, 9_000);
    now += 8_000;
    await ask(...keys);
    assert.equal(urls.length, 3, "8 s old, inside the 9 s");
    now += 1_500;
    await ask(...keys);
    assert.equal(urls.length, 6, "past 9 s: read again");
  });
});

describe("a price is never older than 3 s", () => {
  it("is held for under 3 s and read again from 3 s", async () => {
    await ask("NSE_EQ|A");
    now += 2_999;
    await ask("NSE_EQ|A");
    assert.equal(urls.length, 1);
    now += 1;
    await ask("NSE_EQ|A");
    assert.equal(urls.length, 2);
    assert.equal(PRICE_MAX_AGE_MS, 3_000);
  });

  it("the first request after a quiet spell waits for a new read: it never gets the old entry", async () => {
    const first = await ask("NSE_EQ|A");
    now += 10 * 60_000;
    const after = await ask("NSE_EQ|A");
    assert.equal(urls.length, 2);
    assert.notEqual(price(after, "NSE_EQ|A"), price(first, "NSE_EQ|A"));
    assert.equal(after.quotes.get("NSE_EQ|A")?.at, now, "its time is that of the new read");
  });

  it("the CDN may share an answer for 3 s at most and never past what is left of its age, with no stale-while-revalidate", () => {
    assert.equal(priceCacheControl(now, 3_000, now), "public, s-maxage=3");
    assert.equal(priceCacheControl(now, 3_000, now + 1_000), "public, s-maxage=2");
    assert.equal(priceCacheControl(now, 3_000, now + 2_500), "no-store");
    assert.equal(priceCacheControl(now, 9_000, now), "public, s-maxage=3", "a longer age is still shared for 3 s only");
    assert.ok(!/stale-while-revalidate/.test(priceCacheControl(now, 3_000, now)));
  });

  it("the twelve the app charts come from the same read, each with the time it was read", async () => {
    const r = await fixedQuotesAt("t");
    assert.ok(Object.keys(r.value).length > 0);
    for (const q of Object.values(r.value)) assert.equal(q.at, now);
    const res = await marketData(new Request("http://localhost/api/market-data?asset=equity"));
    assert.equal(urls.length, 1, "the route answered from that read");
    assert.equal(res.headers.get("cache-control"), "public, s-maxage=3");
  });
});

describe("nothing is made up", () => {
  it("an instrument Upstox has no recent trade for has no price (null), and is not asked again inside the 3 s", async () => {
    silent.add("NSE_EQ|QUIET");
    const r = await ask("NSE_EQ|QUIET", "NSE_EQ|BUSY");
    assert.equal(r.quotes.get("NSE_EQ|QUIET")?.quote, null);
    assert.ok((price(r, "NSE_EQ|BUSY") ?? 0) > 0);
    await ask("NSE_EQ|QUIET");
    assert.equal(urls.length, 1);
  });

  it("a read that fails is not held: nothing old is served in its place, the next request tries again", async () => {
    await ask("NSE_EQ|A");
    now += 5_000;
    status = 500;
    await assert.rejects(() => ask("NSE_EQ|A"), /500/);
    status = 200;
    const r = await ask("NSE_EQ|A");
    assert.equal(urls.length, 3);
    assert.equal(r.quotes.get("NSE_EQ|A")?.at, now);
  });
});

describe("the call budget and the shared 429 pause still apply", () => {
  it("a 429 pauses the path: the next requests do not reach Upstox", async () => {
    status = 429;
    await assert.rejects(() => ask("NSE_EQ|A"), /429/);
    assert.equal(urls.length, 1);
    for (let i = 0; i < 4; i++) await assert.rejects(() => ask("NSE_EQ|A"), /paused/);
    assert.equal(urls.length, 1);
  });

  it("with the call budget nearly used a caller that can show a time is given what is held, with the time it was really read; the others get an error", async () => {
    await ask("NSE_EQ|A");
    const readAt = now;
    now += 61_000;
    for (let i = 0; i < Math.ceil(0.9 * LIMIT_PER_MINUTE); i++) spendUpstoxCall("ltp", now);
    const calls = urls.length;
    const stale = await pricesFor("t", ["NSE_EQ|A", "NSE_EQ|NEVER"], { allowStale: true });
    assert.equal(urls.length, calls, "no call was made");
    assert.equal(stale.stale, true);
    assert.equal(stale.quotes.get("NSE_EQ|A")?.at, readAt, "the time it was really read, never newer");
    assert.equal(stale.quotes.has("NSE_EQ|NEVER"), false, "never read: no price, not a made-up one");
    await assert.rejects(() => ask("NSE_EQ|A"), /budget/);
    await assert.rejects(() => fixedQuotesAt("t"), /budget/);
  });
});

describe("the counter shows the calls on this path", () => {
  it("counts every call per minute and per 30 minutes, under the path and in the ltp family", async () => {
    await ask("NSE_EQ|A");
    now += 3_000;
    await ask("NSE_EQ|A");
    now += 3_000;
    await ask("NSE_EQ|A");
    assert.deepEqual(pathCallCounts(PRICE_PATH, now), { perMinute: 3, per30Min: 3 });
    assert.equal(callCounts("ltp", now).perMinute, 3);
    now += 61_000;
    assert.deepEqual(pathCallCounts(PRICE_PATH, now), { perMinute: 0, per30Min: 3 });
    now += 30 * 60_000;
    assert.deepEqual(pathCallCounts(PRICE_PATH, now), { perMinute: 0, per30Min: 0 });
  });

  it("is readable at /api/prices/stats (counts only)", async () => {
    await ask("NSE_EQ|A", "NSE_EQ|B");
    const body = await (await statsRoute()).json();
    assert.deepEqual(body.prices, { perMinute: 1, per30Min: 1 });
    assert.deepEqual(body.ltpFamily, { perMinute: 1, per30Min: 1 });
    assert.equal(body.activeKeys, 2);
    assert.equal(body.maxAgeMs, 3_000);
    assert.equal(body.limits.perMinute, 500);
    assert.equal(body.limits.per30Min, 2_000);
  });

  it("one tab polling every 3 s costs 20 calls a minute and 600 in 30 minutes", async () => {
    for (let t = 0; t < 30 * 60_000; t += 3_050) {
      now = 9_000_000 + t;
      await ask("NSE_EQ|A", "NSE_EQ|B");
    }
    const c = pathCallCounts(PRICE_PATH, now);
    assert.ok(c.perMinute <= 20, `${c.perMinute} a minute`);
    assert.ok(c.per30Min <= 600 && c.per30Min >= 550, `${c.per30Min} in 30 minutes`);
  });

  it("ten tabs and a hundred people on a hundred different lists, each polling every 3 s, cost the same: one call per 3 s for the union of the lists", async () => {
    const lists = Array.from({ length: 100 }, (_, u) => [`NSE_EQ|U${u}A`, `NSE_EQ|U${u}B`, "NSE_EQ|COMMON"]);
    await Promise.all(lists.map((l) => ask(...l))); // everyone has opened their list: this is the steady state after the first seconds
    resetBudget();
    priceTiming.minReadGapMs = 1_000;
    const start = now;
    for (let t = 3_000; t <= 30 * 60_000; t += 3_000) {
      for (let user = 0; user < 100; user++) {
        now = start + t + user * 30; // a hundred people, a few ms apart
        await ask(...lists[user]);
        if (user < 10) await ask(...lists[user]); // ...and ten of them have a second tab open
      }
    }
    const c = pathCallCounts(PRICE_PATH, now);
    assert.ok(c.perMinute <= 20, `${c.perMinute} a minute`);
    assert.ok(c.per30Min <= 600, `${c.per30Min} in 30 minutes`);
    assert.equal(keysOf(urls[urls.length - 1]).length, 201, "the last read carried the union: 100 lists of two, and the one they share");
  });
});

describe("a stream of new lists does not become a stream of calls", () => {
  it("with the gap, lists that are opened within a second of a read wait for the next one and share it", async () => {
    priceTiming.minReadGapMs = 1_000;
    const start = now;
    for (let wave = 0; wave < 5; wave++) {
      now = Math.max(now, start + wave * 1_000);
      // ten new lists open at about the same moment
      await Promise.all(Array.from({ length: 10 }, (_, i) => ask(`NSE_EQ|W${wave}L${i}`)));
    }
    assert.ok(urls.length <= 10, `${urls.length} calls for fifty new lists over five seconds (fifty without the wait)`);
    assert.ok(keysOf(urls[urls.length - 1]).length >= 40, "the last read carried most of them together");
  });

  it("a read that failed does not hold the next one back", async () => {
    priceTiming.minReadGapMs = 1_000;
    status = 500;
    await assert.rejects(() => ask("NSE_EQ|A"), /500/);
    status = 200;
    const t = now;
    await ask("NSE_EQ|A");
    assert.equal(now, t, "no wait");
    assert.equal(urls.length, 2);
  });
});
