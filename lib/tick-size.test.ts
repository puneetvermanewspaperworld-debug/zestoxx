import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { GET } from "../app/api/tick-size/route";
import { roundToTick, tickFor } from "./chart/set-price";

/**
 * The smallest step of a share's or ETF's price comes from the exchange's instrument list (it carries a tick size per instrument, in paise), not from one
 * number for all. The list is replaced by a stand-in for fetch: no network is used.
 */
const master = [
  { segment: "NSE_EQ", instrument_type: "EQ", trading_symbol: "ITC", name: "ITC LTD", instrument_key: "NSE_EQ|INE154A01025", tick_size: 5 },
  { segment: "NSE_EQ", instrument_type: "EQ", trading_symbol: "RELIANCE", name: "RELIANCE INDUSTRIES LTD", instrument_key: "NSE_EQ|INE002A01018", tick_size: 10 },
  { segment: "NSE_EQ", instrument_type: "EQ", trading_symbol: "MARUTI", name: "MARUTI SUZUKI INDIA LTD", instrument_key: "NSE_EQ|INE585B01010", tick_size: 100 },
  { segment: "NSE_EQ", instrument_type: "EQ", trading_symbol: "NIFTYBEES", name: "NIPPON NIFTY BEES", instrument_key: "NSE_EQ|INF204KB14I2", tick_size: 1 },
  { segment: "NSE_EQ", instrument_type: "EQ", trading_symbol: "NOTICK", name: "NO TICK LTD", instrument_key: "NSE_EQ|INE000000002" },
];
const masterGz = gzipSync(Buffer.from(JSON.stringify(master)));
const realFetch = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = (async () => new Response(masterGz)) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});
const tick = async (symbol: string) => (await GET(new Request(`http://localhost/api/tick-size?symbol=${symbol}`))).json();

describe("the tick size of an instrument", () => {
  it("is read from the instrument list, in rupees (the list gives paise)", async () => {
    assert.deepEqual(await tick("ITC"), { tick: 0.05 });
    assert.deepEqual(await tick("RELIANCE"), { tick: 0.1 });
    assert.deepEqual(await tick("MARUTI"), { tick: 1 });
    assert.deepEqual(await tick("NIFTYBEES"), { tick: 0.01 });
  });
  it("is null for a symbol that is not on the list or has none, and the id is checked", async () => {
    assert.deepEqual(await tick("NOTICK"), { tick: null });
    assert.deepEqual(await tick("NOSUCH"), { tick: null });
    assert.equal((await GET(new Request("http://localhost/api/tick-size?symbol=bad%20id"))).status, 400);
    assert.equal((await GET(new Request("http://localhost/api/tick-size"))).status, 400);
  });
  it("rounds a picked price to it, and falls back to 5 paise (shares) or a paisa (crypto) without one", () => {
    assert.equal(tickFor("stock", 0.1), 0.1);
    assert.equal(tickFor("stock", 0.01), 0.01);
    assert.equal(tickFor("stock", null), 0.05);
    assert.equal(tickFor("stock"), 0.05);
    assert.equal(tickFor("crypto", 0.1), 0.01);
    assert.equal(roundToTick(1499.97, tickFor("stock", 0.1)), 1500);
    assert.equal(roundToTick(1499.93, tickFor("stock", 0.1)), 1499.9);
    assert.equal(roundToTick(12999.4, tickFor("stock", 1)), 12999);
    assert.equal(roundToTick(275.123, tickFor("stock", 0.01)), 275.12);
  });
});
