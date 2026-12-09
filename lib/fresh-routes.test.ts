import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { clearFresh } from "./fresh";
import { GET as marketData } from "../app/api/market-data/route";
import { fetchOptionChain, fetchUpstoxQuotes } from "./upstox";

/**
 * Prices are never older than a hard limit, however long nobody has asked. The feeds are replaced by a stand-in for fetch, and time is moved by hand.
 * (Next's own fetch cache, `next: { revalidate }`, hands the first request after a quiet spell an entry of any age and refreshes it behind its back:
 * none of the price calls may use it.)
 */
const realFetch = globalThis.fetch;
const realToken = process.env.UPSTOX_ANALYTICS_TOKEN;
let now = 5_000_000;
let inits: (RequestInit & { next?: unknown })[] = [];
let price = 25_000;

const ltp = (p: number) =>
  new Response(JSON.stringify({ status: "success", data: { "NSE_INDEX:Nifty 50": { instrument_token: "NSE_INDEX|Nifty 50", last_price: p, cp: 24_900 } } }), { status: 200 });

beforeEach(() => {
  clearFresh();
  now = 5_000_000;
  price = 25_000;
  inits = [];
  mock.method(Date, "now", () => now);
  process.env.UPSTOX_ANALYTICS_TOKEN = "test-token";
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    inits.push(init ?? {});
    return ltp(price++);
  }) as typeof fetch;
});
afterEach(() => {
  mock.restoreAll();
  globalThis.fetch = realFetch;
  if (realToken === undefined) delete process.env.UPSTOX_ANALYTICS_TOKEN;
  else process.env.UPSTOX_ANALYTICS_TOKEN = realToken;
});

describe("the price calls never use a cache that serves old entries", () => {
  it("the quote call and the option chain ask Upstox with cache: no-store, not with a revalidate time", async () => {
    await fetchUpstoxQuotes("t");
    await fetchOptionChain("t", "NSE_INDEX|Nifty 50", "2026-11-12").catch(() => null);
    assert.equal(inits.length, 2);
    for (const i of inits) {
      assert.equal(i.cache, "no-store");
      assert.equal(i.next, undefined);
    }
  });
});

describe("/api/market-data (equity)", () => {
  const get = () => marketData(new Request("http://localhost/api/market-data?asset=equity"));

  it("a price is never older than 10 s: after a quiet spell the first request waits for a new answer", async () => {
    const first = await (await get()).json();
    now += 3 * 60_000; // three minutes with nobody asking
    const second = await (await get()).json();
    assert.ok(Object.keys(first).length > 0 && Object.keys(second).length > 0);
    assert.notDeepEqual(second, first, "not the three-minute-old answer");
    assert.equal(inits.length, 2);
  });

  it("calls Upstox once for requests inside the 10 s (the call budget is unchanged)", async () => {
    await get();
    now += 4_000;
    await get();
    now += 5_000;
    await get();
    assert.equal(inits.length, 1);
  });

  it("the CDN may keep it for 3 s at most and never past what is left of the 10 s, with no stale-while-revalidate", async () => {
    const a = await get();
    assert.equal(a.headers.get("cache-control"), "public, s-maxage=3");
    now += 6_000;
    const b = await get();
    assert.equal(b.headers.get("cache-control"), "public, s-maxage=3", "6 s old, 4 s left: 3 s shared, so 9 s old at the very most");
    now += 2_500;
    const c = await get();
    assert.equal(c.headers.get("cache-control"), "public, s-maxage=1", "8.5 s old, 1.5 s left: shared for 1 s, not 3");
    assert.ok(!/stale-while-revalidate/.test(c.headers.get("cache-control") ?? ""));
  });
});

