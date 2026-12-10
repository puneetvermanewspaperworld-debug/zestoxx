import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { clearFresh, freshMemo, BudgetUsedError } from "./fresh";
import { GET as marketData } from "../app/api/market-data/route";
import { fetchUpstoxQuotes, resetPriceCache } from "./price-cache";
import { resetBudget, spendUpstoxCall, LIMIT_PER_MINUTE } from "./upstox-budget";
import { pauseSeconds, resetPauseMemory, setPauseStore, type PauseStore } from "./upstox-pause";

/**
 * The Upstox budget, at the routes: the shared 429 pause (b), the short shared cache with a hard age on /api/market-data (c), and what is served when the
 * call budget is nearly used (d). Upstox is a stand-in for fetch; time is moved by hand.
 */
const realFetch = globalThis.fetch;
const realToken = process.env.UPSTOX_ANALYTICS_TOKEN;
let now = 7_000_000;
let calls: { url: string; init: RequestInit & { next?: unknown } }[] = [];
let price = 25_000;
let status = 200;

const ltp = (p: number) =>
  new Response(JSON.stringify({ status: "success", data: { "NSE_INDEX:Nifty 50": { instrument_token: "NSE_INDEX|Nifty 50", last_price: p, cp: 24_900 } } }), { status: 200 });
const history = () =>
  new Response(JSON.stringify({ data: { candles: Array.from({ length: 12 }, (_, i) => [`2026-11-${String(10 + (i % 10)).padStart(2, "0")}T00:00:00+05:30`, 100, 101, 99, 100, 1000, 0]) } }), { status: 200 });

beforeEach(() => {
  clearFresh();
  resetPriceCache();
  resetBudget();
  resetPauseMemory();
  setPauseStore(null);
  now = 7_000_000;
  price = 25_000;
  status = 200;
  calls = [];
  mock.method(Date, "now", () => now);
  process.env.UPSTOX_ANALYTICS_TOKEN = "test-token";
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    if (status === 429) return new Response("slow down", { status: 429, headers: { "retry-after": "90" } });
    if (String(url).includes("/historical-candle/")) return history();
    if (String(url).includes("coingecko")) return new Response(JSON.stringify([[1, 2, 3, 4, 5]]), { status: 200 });
    return ltp(price++);
  }) as typeof fetch;
});
afterEach(() => {
  mock.restoreAll();
  setPauseStore(null);
  globalThis.fetch = realFetch;
  if (realToken === undefined) delete process.env.UPSTOX_ANALYTICS_TOKEN;
  else process.env.UPSTOX_ANALYTICS_TOKEN = realToken;
});

describe("(b) a 429 is every instance's pause, through the database, and works without it", () => {
  const table = new Map<string, number>();
  const store: PauseStore = {
    read: async (s) => table.get(s) ?? null,
    write: async (s, u) => void table.set(s, Math.max(table.get(s) ?? 0, u)),
  };
  beforeEach(() => table.clear());

  it("the quote call's 429 on one instance stops another instance from calling Upstox at all", async () => {
    setPauseStore(store);
    status = 429;
    await assert.rejects(() => fetchUpstoxQuotes("t"), /429/);
    assert.equal(calls.length, 1);
    assert.ok(table.get("ltp")! >= now + 80_000, "the pause is in the shared store");
    // another instance: no memory of it, a feed that would answer
    resetPauseMemory();
    clearFresh();
    status = 200;
    calls = [];
    now += 5_000; // the lookup interval has passed
    await assert.rejects(() => fetchUpstoxQuotes("t"), /paused/);
    assert.equal(calls.length, 0, "the other instance did not call Upstox");
  });

  it("with no table (the database errors) the 429 still pauses this instance and nothing breaks", async () => {
    setPauseStore({ read: async () => Promise.reject(new Error("no such table")), write: async () => Promise.reject(new Error("no such table")) });
    status = 429;
    await assert.rejects(() => fetchUpstoxQuotes("t"), /429/);
    assert.ok((await pauseSeconds("ltp", now + 1_000)) > 80);
    calls = [];
    await assert.rejects(() => fetchUpstoxQuotes("t"), /paused/);
    assert.equal(calls.length, 0);
  });
});

describe("(c) /api/market-data: a short shared cache with a hard maximum age", () => {
  const get = (asset: string) => marketData(new Request(`http://localhost/api/market-data?asset=${asset}`));
  const maxage = (r: Response): number => Number(/s-maxage=(\d+)/.exec(r.headers.get("cache-control") ?? "")?.[1] ?? 0);

  it("a price is shared by the CDN for about 3 s, never past the 3 s it may live", async () => {
    const r = await get("equity");
    assert.ok(maxage(r) >= 1 && maxage(r) <= 3, r.headers.get("cache-control") ?? "");
    now += 2_000; // 1 s of its 3 left: the CDN may keep it for 1 s, not 3
    const again = await get("equity");
    assert.ok(maxage(again) <= 1, again.headers.get("cache-control") ?? "");
    assert.ok(!/stale-while-revalidate/.test(again.headers.get("cache-control") ?? ""));
  });

  it("the candle assets are held at most 5 minutes, with no stale-while-revalidate: after a quiet spell the first request waits for a new read", async () => {
    await get("equity-ohlc");
    const n = calls.length;
    assert.ok(n >= 1);
    now += 4 * 60_000;
    await get("equity-ohlc");
    assert.equal(calls.length, n, "inside 5 minutes it is answered from what is held");
    now += 2 * 60_000;
    const r = await get("equity-ohlc");
    assert.equal(calls.length, 2 * n, "past 5 minutes it is read again, not served old");
    assert.ok(maxage(r) >= 1 && maxage(r) <= 3, r.headers.get("cache-control") ?? "");
  });

  it("the candle reads do not use Next's data cache (it serves entries of any age)", async () => {
    await get("equity-ohlc");
    await get("crypto-ohlc");
    const upstream = calls.filter((c) => /upstox|coingecko/.test(c.url));
    assert.ok(upstream.length > 0);
    for (const c of upstream) {
      assert.equal(c.init.cache, "no-store", c.url);
      assert.equal(c.init.next, undefined, c.url);
    }
  });

  it("an empty answer from Upstox is not held: the next request tries again", async () => {
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response("{}", { status: 500 });
    }) as typeof fetch;
    await get("equity-ohlc");
    const n = calls.length;
    await get("equity-ohlc");
    assert.equal(calls.length, 2 * n);
  });
});

describe("(d) when the call budget is nearly used", () => {
  it("/api/market-data answers with no prices ('--'), calls Upstox not at all, and invents nothing", async () => {
    for (let i = 0; i < Math.ceil(0.9 * LIMIT_PER_MINUTE); i++) spendUpstoxCall("ltp", now);
    const r = await marketData(new Request("http://localhost/api/market-data?asset=equity"));
    assert.deepEqual(await r.json(), {});
    assert.equal(calls.length, 0);
    assert.equal(r.headers.get("cache-control"), "no-store");
  });

  it("every real call is counted, per family", async () => {
    await fetchUpstoxQuotes("t");
    const { callCounts } = await import("./upstox-budget");
    assert.equal(callCounts("ltp", now).perMinute, 1);
    assert.equal(callCounts("candles-minute", now).perMinute, 0);
  });

  it("freshMemo with staleOnBudget serves the held answer with the time it was really fetched, never a newer one", async () => {
    let fail = false;
    const load = async () => {
      if (fail) throw new BudgetUsedError("ltp");
      return "rows at 10:00";
    };
    const first = await freshMemo("wl", 15_000, load, { staleOnBudget: true });
    now += 60_000; // long past its age
    fail = true;
    const second = await freshMemo("wl", 15_000, load, { staleOnBudget: true });
    assert.equal(second.value, "rows at 10:00");
    assert.equal(second.at, first.at, "its own time, not now");
    // and the next request tries again (the held answer is not mistaken for a fresh one)
    fail = false;
    const third = await freshMemo("wl", 15_000, async () => "rows at 10:01", { staleOnBudget: true });
    assert.equal(third.value, "rows at 10:01");
  });

  it("without staleOnBudget, or with nothing held, the budget error goes up: no old price is served in its place", async () => {
    await freshMemo("q", 10_000, async () => "old");
    now += 60_000;
    await assert.rejects(() => freshMemo("q", 10_000, async () => Promise.reject(new BudgetUsedError("ltp"))), BudgetUsedError);
    await assert.rejects(() => freshMemo("none", 10_000, async () => Promise.reject(new BudgetUsedError("ltp")), { staleOnBudget: true }), BudgetUsedError);
  });

  it("the watchlist route asks for the held rows with their real time when the budget is nearly used (and /api/quotes does not: it has no time to show)", () => {
    const wl = fs.readFileSync("app/api/watchlist/route.ts", "utf8");
    assert.match(wl, /staleOnBudget: true/);
    assert.match(wl, /asOf: new Date\(at\)\.toISOString\(\)/);
    assert.doesNotMatch(fs.readFileSync("app/api/quotes/route.ts", "utf8"), /staleOnBudget/);
  });
});
