import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { previousOi } from "./upstox-futures";
import { resetBudget } from "./upstox-budget";
import { resetPauseMemory } from "./upstox-pause";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  resetBudget();
  resetPauseMemory();
});

const answer = (candles: unknown[][], status = 200) => {
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ status: "success", data: { candles } }), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return urls;
};
const candle = (date: string, oi: number) => [`${date}T00:00:00+05:30`, 25510, 25593.5, 25344, 25404.6, 4755270, oi];

test("the open interest at the previous close is the last column of the previous trading day's candle", async () => {
  const urls = answer([candle("2026-12-29", 11_392_030), candle("2026-12-28", 8_382_335)]);
  const r = await previousOi("t", "NSE_FO|1", "2026-12-30");
  assert.deepEqual(r, { oi: 11_392_030, date: "2026-12-29" });
  assert.match(urls[0], /\/v3\/historical-candle\/NSE_FO%7C1\/days\/1\/2026-12-30\/2026-12-16$/);
});

test("the day after a weekend looks for the Friday candle, and the day after Christmas for the 24th", async () => {
  answer([candle("2027-01-15", 5_000_000), candle("2027-01-14", 4_000_000)]);
  assert.equal((await previousOi("t", "NSE_FO|1", "2027-01-18")).oi, 5_000_000);
  answer([candle("2026-12-24", 5_903_560), candle("2026-12-23", 3_651_375)]);
  assert.deepEqual(await previousOi("t", "NSE_FO|1", "2026-12-28"), { oi: 5_903_560, date: "2026-12-24" });
});

test("an older candle is not taken for the previous close", async () => {
  answer([candle("2026-12-24", 5_903_560)]);
  assert.deepEqual(await previousOi("t", "NSE_FO|1", "2026-12-30"), { oi: null, date: null });
});

test("a candle without a positive open interest gives none", async () => {
  answer([candle("2026-12-29", 0)]);
  assert.equal((await previousOi("t", "NSE_FO|1", "2026-12-30")).oi, null);
  answer([["2026-12-29T00:00:00+05:30", 1, 2, 1, 2, 3]]);
  assert.equal((await previousOi("t", "NSE_FO|1", "2026-12-30")).oi, null);
});

test("an error from the feed throws instead of guessing", async () => {
  answer([], 500);
  await assert.rejects(() => previousOi("t", "NSE_FO|1", "2026-12-30"), /upstox daily candles 500/);
});
