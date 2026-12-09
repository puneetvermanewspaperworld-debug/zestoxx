import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { clearFresh } from "./fresh";
import { buildupBars, clearBuildupSessions, pacing } from "./upstox-buildup";
import { resetBudget, spendUpstoxCall, LIMIT_PER_MINUTE } from "./upstox-budget";
import { resetPauseMemory, setPauseStore } from "./upstox-pause";
import { istToday } from "./upstox";
import { unpackBars, type BuildupBarsData, type PackedBars } from "./buildup-window";

/**
 * A live Buildup is kept up with by a small refresh, not by reading every contract again. Upstox is a stand-in for fetch: an option chain of 41 strikes
 * around 25,000, and for every contract its minute bars up to the minute the test says it is. Time is moved by hand (the real clock decides only the date).
 */
const realFetch = globalThis.fetch;
const realToken = process.env.UPSTOX_ANALYTICS_TOKEN;
const t0 = Date.now();
let now = t0;
let minute = 14 * 60; // the last minute that has a bar: 14:00
let candleCalls: string[] = [];
let otherCalls: string[] = [];
let tooMany = false;

const STRIKES = Array.from({ length: 41 }, (_, i) => 23_000 + i * 100); // 23,000 ... 27,000
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** the contract's bars, newest first as Upstox sends them; a contract's close says which minute it is at, so a stale one is easy to see */
const candlesFor = (key: string, upTo: number) =>
  Array.from({ length: upTo - 555 + 1 }, (_, i) => upTo - i).map((m) => [`${istToday()}T${hhmm(m)}:00+05:30`, 100, 101, 99, 100 + m / 1000, 10, 5_000 + m]);

beforeEach(() => {
  clearFresh();
  clearBuildupSessions();
  resetBudget();
  resetPauseMemory();
  setPauseStore(null);
  pacing.gapMs = 0;
  now = t0;
  minute = 14 * 60;
  candleCalls = [];
  otherCalls = [];
  tooMany = false;
  mock.method(Date, "now", () => now);
  process.env.UPSTOX_ANALYTICS_TOKEN = "test-token";
  globalThis.fetch = (async (url: string) => {
    const u = String(url);
    if (u.includes("/historical-candle/intraday/")) {
      candleCalls.push(decodeURIComponent(u.split("/intraday/")[1].split("/")[0]));
      if (tooMany) return new Response("slow down", { status: 429, headers: { "retry-after": "90" } });
      const key = decodeURIComponent(u.split("/intraday/")[1].split("/")[0]);
      return new Response(JSON.stringify({ data: { candles: candlesFor(key, minute) } }), { status: 200 });
    }
    otherCalls.push(u);
    if (u.includes("/v2/option/contract")) return new Response(JSON.stringify({ data: [{ expiry: "2099-01-01", lot_size: 75 }] }), { status: 200 });
    if (u.includes("/v2/option/chain")) {
      const data = STRIKES.map((strike) => ({
        strike_price: strike,
        underlying_spot_price: 25_000,
        call_options: { instrument_key: `NSE_FO|C${strike}`, market_data: { ltp: 100, close_price: 90, oi: 1000, prev_oi: 900, volume: 10 } },
        put_options: { instrument_key: `NSE_FO|P${strike}`, market_data: { ltp: 100, close_price: 90, oi: 1000, prev_oi: 900, volume: 10 } },
      }));
      return new Response(JSON.stringify({ data }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
});
afterEach(() => {
  mock.restoreAll();
  pacing.gapMs = 160;
  globalThis.fetch = realFetch;
  if (realToken === undefined) delete process.env.UPSTOX_ANALYTICS_TOKEN;
  else process.env.UPSTOX_ANALYTICS_TOKEN = realToken;
});

const read = async (): Promise<BuildupBarsData> => {
  const r = await buildupBars("t", "NIFTY", null);
  assert.equal(r.source, "live", JSON.stringify(r));
  return r as BuildupBarsData;
};
const lastBarMin = (p: PackedBars | null, date: string): number | null => {
  if (!p) return null;
  const bars = unpackBars(p, date);
  return bars.length ? bars[bars.length - 1].m : null;
};
const at = (data: BuildupBarsData, strike: number) => data.strikes.find((s) => s.strike === strike)!;

describe("Buildup: a live session is kept up with by a small refresh", () => {
  it("the first read of a session is the whole band, as it always was (25 strikes, both sides)", async () => {
    const data = await read();
    assert.equal(data.strikes.length, 25);
    assert.equal(candleCalls.length, 1 /* the session probe */ + 50, "the contract nearest the money is read for the probe and once more as a leg");
    assert.ok(data.strikes.every((s) => s.call && s.put));
    assert.equal(data.partial, false);
  });

  it("a refresh a minute later is about ten calls, not fifty-odd, and the bars it reads are on the page", async () => {
    await read();
    candleCalls = [];
    now += 61_000;
    minute += 1;
    const data = await read();
    assert.ok(candleCalls.length >= 1 && candleCalls.length <= 12, `${candleCalls.length} candle calls`);
    // the contracts nearest the money carry the new minute...
    assert.equal(lastBarMin(at(data, 25_000).call, data.date), minute);
    assert.equal(lastBarMin(at(data, 25_100).put, data.date), minute);
    assert.equal(data.lastMin, minute + 1);
    assert.equal(data.partial, false);
  });

  it("every contract of the band is read again within about ten refreshes, so none goes stale", async () => {
    await read();
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      candleCalls = [];
      now += 61_000;
      minute += 1;
      const data = await read();
      candleCalls.forEach((k) => seen.add(k));
      assert.equal(data.partial, false, `refresh ${i + 1}`);
    }
    assert.equal(seen.size, 50, "all 50 contracts of the band were read again");
  });

  it("answers within 45 s from what is held, with no calls to the candle endpoint at all", async () => {
    await read();
    candleCalls = [];
    now += 20_000;
    await read();
    now += 20_000;
    await read();
    assert.equal(candleCalls.length, 0);
  });

  it("a contract not read for 15 minutes is left out, and the answer says it is partial; nothing stale is shown as current", async () => {
    await read();
    tooMany = true; // Upstox pushes back from now on
    for (let i = 0; i < 17; i++) {
      now += 61_000;
      minute += 1;
      await buildupBars("t", "NIFTY", null);
      now += 100_000; // past the pause (90 s)
    }
    const data = (await buildupBars("t", "NIFTY", null)) as BuildupBarsData | { source: "unavailable" };
    // either nothing (the contract nearest the money was not read for 15 minutes) or a partial answer with no bar newer than the last good read
    assert.ok(data.source === "unavailable" || data.partial === true, JSON.stringify(data).slice(0, 200));
    if (data.source === "live") assert.ok(data.strikes.every((s) => !s.call || lastBarMin(s.call, data.date)! <= 14 * 60), "no bar newer than the last good read is shown");
  });

  it("stops on a 429 like the first read: the pause holds for what Upstox asked, and what is held is served with its real time", async () => {
    const first = await read();
    now += 61_000;
    minute += 1;
    tooMany = true;
    candleCalls = [];
    const data = await read();
    assert.ok(candleCalls.length >= 1 && candleCalls.length <= 3, `the 429 stops the refresh at once: only the reads already in flight (3 at most) were made, ${candleCalls.length} were`);
    assert.equal(data.partial, true);
    assert.equal(data.asOf, first.asOf, "asOf is when the bars were really read, not now");
    assert.equal(lastBarMin(at(data, 25_000).call, data.date), 14 * 60, "the old bars, not invented newer ones");
    candleCalls = [];
    now += 50_000;
    await read();
    assert.equal(candleCalls.length, 0, "inside the Retry-After no call is made");
  });

  it("when the call budget is nearly used, no call is made and what is held is served with its real time", async () => {
    const first = await read();
    now += 61_000;
    minute += 1;
    for (let i = 0; i < Math.ceil(0.9 * LIMIT_PER_MINUTE); i++) {
      try {
        spendUpstoxCall("candles-minute", now);
      } catch {
        break;
      }
    }
    candleCalls = [];
    const data = await read();
    assert.equal(candleCalls.length, 0);
    assert.equal(data.partial, true);
    assert.equal(data.asOf, first.asOf);
    assert.equal(lastBarMin(at(data, 25_000).call, data.date), 14 * 60);
  });

  it("with the budget used and nothing held, there is no data and none is made up", async () => {
    for (let i = 0; i < Math.ceil(0.9 * LIMIT_PER_MINUTE); i++) spendUpstoxCall("candles-minute", now);
    const r = await buildupBars("t", "NIFTY", null);
    assert.equal(r.source, "unavailable");
    assert.equal(candleCalls.length, 0);
  });
});
