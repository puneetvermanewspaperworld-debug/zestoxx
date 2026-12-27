import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { MARGIN_UNAVAILABLE, blockedBy, parseMargin, upstoxMarginText } from "./margin";
import { GET as marginRoute } from "../app/api/margin/route";
import { fetchShortMargin } from "./upstox";
import { resetBudget, LIMIT_PER_MINUTE, spendUpstoxCall } from "./upstox-budget";
import { resetPauseMemory } from "./upstox-pause";

describe("what a purchase blocks", () => {
  it("is the quantity x the price, against the cash, and what is left", () => {
    assert.deepEqual(blockedBy(10, 1500, 100_000), { required: 15_000, available: 100_000, after: 85_000, short: false });
  });
  it("a long option is premium x quantity (lots x lot size)", () => {
    const b = blockedBy(2 * 75, 120.5, 50_000)!;
    assert.equal(b.required, 150 * 120.5);
    assert.equal(b.after, 50_000 - 150 * 120.5);
  });
  it("exactly the cash is allowed and leaves nothing", () => {
    assert.deepEqual(blockedBy(4, 25, 100), { required: 100, available: 100, after: 0, short: false });
  });
  it("more than the cash is short and has no cash left to show", () => {
    assert.deepEqual(blockedBy(4, 26, 100), { required: 104, available: 100, after: null, short: true });
  });
  it("gives nothing while the quantity or the price is not usable", () => {
    for (const [q, p] of [[null, 100], [5, null], [0, 100], [5, 0], [5, -1], [Number.NaN, 100]] as const) assert.equal(blockedBy(q, p, 1000), null);
  });
  it("agrees with the funds check: short exactly when the funds check would refuse", async () => {
    const { fundsError } = await import("./order-check");
    for (const [qty, price, cash] of [[3, 33.33, 100], [3, 33.34, 100], [1, 1, 0], [75, 0.05, 3.75], [75, 0.05, 3.74]] as const) {
      const b = blockedBy(qty, price, cash)!;
      assert.equal(b.short, fundsError({ side: "buy", qty, price, cash, held: 0, symbol: "X" }) != null, `${qty} x ${price} against ${cash}`);
    }
  });
});

describe("Upstox's margin answer", () => {
  const answer = { status: "success", data: { margins: [{ span_margin: 90_000, exposure_margin: 25_000, equity_margin: 0, total_margin: 115_000 }], required_margin: 115_000, final_margin: 115_000 } };
  it("is read as required, span and exposure", () => assert.deepEqual(parseMargin(answer), { required: 115_000, span: 90_000, exposure: 25_000 }));
  it("is nothing when there is no usable required margin", () => {
    for (const bad of [null, {}, { data: {} }, { data: { required_margin: 0 } }, { data: { required_margin: -5 } }, { data: { required_margin: "1000" } }, { data: { required_margin: Number.NaN } }, "text"]) assert.equal(parseMargin(bad), null);
  });
  it("keeps span and exposure null when it does not give them", () => assert.deepEqual(parseMargin({ data: { required_margin: 500 } }), { required: 500, span: null, exposure: null }));
  it("the line names Upstox, the figure, and that nothing is blocked here; it gives no advice", () => {
    const t = upstoxMarginText({ required: 115_000, span: null, exposure: null });
    assert.match(t, /Upstox/);
    assert.match(t, /1,15,000/);
    assert.match(t, /nothing is blocked here/);
    assert.doesNotMatch(t, /should|recommend|safe|guarantee/i);
  });
  it("the unavailable line is the user's wording", () => assert.equal(MARGIN_UNAVAILABLE, "Margin for this is not available in paper trading."));
});

describe("/api/margin", () => {
  const realFetch = globalThis.fetch;
  const realToken = process.env.UPSTOX_ANALYTICS_TOKEN;
  let calls: { url: string; init: RequestInit }[] = [];
  let reply: () => Response = () => new Response(JSON.stringify({ data: { margins: [{ span_margin: 1, exposure_margin: 2 }], required_margin: 3 } }), { status: 200 });
  const ask = (q: string) => marginRoute(new Request(`http://localhost/api/margin?${q}`));
  beforeEach(() => {
    calls = [];
    resetBudget();
    resetPauseMemory();
    process.env.UPSTOX_ANALYTICS_TOKEN = "test-token";
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return reply();
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    if (realToken === undefined) delete process.env.UPSTOX_ANALYTICS_TOKEN;
    else process.env.UPSTOX_ANALYTICS_TOKEN = realToken;
  });

  it("asks Upstox's margin calculator to sell the contract, and nothing else", async () => {
    const res = await ask("key=NSE_FO%7C53750&qty=75");
    assert.deepEqual(await res.json(), { source: "live", required: 3, span: 1, exposure: 2 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.upstox.com/v2/charges/margin");
    assert.equal(calls[0].init.method, "POST");
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), { instruments: [{ instrument_key: "NSE_FO|53750", quantity: 75, transaction_type: "SELL", product: "D" }] });
  });
  it("refuses a key that is not a derivative and a quantity that is not whole, without calling Upstox", async () => {
    for (const q of ["key=NSE_EQ%7CINE002A01018&qty=1", "key=NSE_FO%7C53750&qty=0", "key=NSE_FO%7C53750&qty=1.5", "key=NSE_FO%7C53750", "key=NSE_FO%7C53750&qty=-3", "qty=75"]) assert.equal((await ask(q)).status, 400, q);
    assert.equal(calls.length, 0);
  });
  it("says unavailable (200) without a token, on an error, and on an answer with no figure", async () => {
    delete process.env.UPSTOX_ANALYTICS_TOKEN;
    assert.deepEqual(await (await ask("key=NSE_FO%7C1&qty=75")).json(), { source: "unavailable" });
    assert.equal(calls.length, 0);
    process.env.UPSTOX_ANALYTICS_TOKEN = "test-token";
    reply = () => new Response("{}", { status: 401 });
    assert.deepEqual(await (await ask("key=NSE_FO%7C1&qty=75")).json(), { source: "unavailable" });
    reply = () => new Response(JSON.stringify({ data: { required_margin: 0 } }), { status: 200 });
    assert.deepEqual(await (await ask("key=NSE_FO%7C1&qty=75")).json(), { source: "unavailable" });
  });
  it("pauses after a 429 and does not call again; the pause is its own, not the quotes'", async () => {
    reply = () => new Response("{}", { status: 429, headers: { "retry-after": "45" } });
    assert.deepEqual(await (await ask("key=NSE_FO%7C1&qty=75")).json(), { source: "unavailable" });
    assert.equal(calls.length, 1);
    await assert.rejects(fetchShortMargin("t", "NSE_FO|1", 75), /paused/);
    assert.equal(calls.length, 1);
  });
  it("is left alone, not called, when its own call budget is nearly used", async () => {
    reply = () => new Response(JSON.stringify({ data: { required_margin: 9 } }), { status: 200 });
    for (let i = 0; i < Math.ceil(LIMIT_PER_MINUTE * 0.9); i++) { try { spendUpstoxCall("margin"); } catch { break; } }
    assert.deepEqual(await (await ask("key=NSE_FO%7C1&qty=75")).json(), { source: "unavailable" });
    assert.equal(calls.length, 0);
  });
});
