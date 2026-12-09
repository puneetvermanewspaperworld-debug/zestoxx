import { test } from "node:test";
import assert from "node:assert/strict";
import { quoteBackoffSeconds } from "./upstox";
import { fetchUpstoxQuotes } from "./price-cache";

test("the quote call stops on a 429 and does not ask Upstox again until the Retry-After has passed", async () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response("slow down", { status: 429, headers: { "retry-after": "90" } });
  }) as typeof fetch;
  try {
    await assert.rejects(() => fetchUpstoxQuotes("token"), /429/);
    assert.equal(calls, 1);
    assert.ok(quoteBackoffSeconds() > 80 && quoteBackoffSeconds() <= 90, "paused for what Upstox asked");
    for (let i = 0; i < 5; i++) await assert.rejects(() => fetchUpstoxQuotes("token"), /paused/);
    assert.equal(calls, 1, "five more requests from pages, none of them reached Upstox");
  } finally {
    globalThis.fetch = real;
  }
});
