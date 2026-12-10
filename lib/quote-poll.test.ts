import { test } from "node:test";
import assert from "node:assert/strict";
import { CRYPTO_POLL_MS, EQUITY_CLOSED_POLL_MS, EQUITY_OPEN_POLL_MS, MAX_POLL_MS, equityPollMs, pollDelay } from "./quote-poll";

test("a healthy feed is asked at its own pace: every few seconds while the market is open, now and then when it is shut", () => {
  assert.equal(equityPollMs(true), EQUITY_OPEN_POLL_MS);
  assert.equal(equityPollMs(false), EQUITY_CLOSED_POLL_MS);
  assert.equal(EQUITY_OPEN_POLL_MS, 3_000, "every 3 s with the market open: as often as the server's 3 s shared read can change");
  assert.equal(EQUITY_CLOSED_POLL_MS, 60_000, "once a minute when it is shut");
  assert.equal(pollDelay(EQUITY_OPEN_POLL_MS, 0), EQUITY_OPEN_POLL_MS);
  assert.equal(pollDelay(CRYPTO_POLL_MS, 0), CRYPTO_POLL_MS);
});

test("each failure in a row doubles the wait, up to a minute, so a feed that is failing is not hammered", () => {
  const waits = [0, 1, 2, 3, 4, 5, 6].map((n) => pollDelay(EQUITY_OPEN_POLL_MS, n));
  assert.deepEqual(waits, [3_000, 6_000, 12_000, 24_000, 48_000, 60_000, 60_000]);
  assert.equal(pollDelay(CRYPTO_POLL_MS, 9), MAX_POLL_MS);
  // 60 s of errors costs a handful of requests, not twenty
  let t = 0;
  let n = 0;
  for (let f = 0; t < 60_000; f++) {
    t += pollDelay(EQUITY_OPEN_POLL_MS, f);
    n++;
  }
  assert.ok(n <= 5, `${n} requests in a minute of errors`);
});

test("a bad count of failures does not break the wait", () => {
  assert.equal(pollDelay(5_000, -3), 5_000);
  assert.equal(pollDelay(5_000, Number.NaN), 5_000);
  assert.equal(pollDelay(5_000, 1e9), MAX_POLL_MS);
  assert.equal(pollDelay(120_000, 3), 120_000, "an interval longer than a minute is kept as it is");
});
