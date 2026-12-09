import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { callCounts, budgetNearlyUsed, resetBudget, spendUpstoxCall, LIMIT_PER_MINUTE, LIMIT_PER_30_MIN } from "./upstox-budget";
import { BudgetUsedError } from "./fresh";

/** Upstox's published limits for the standard APIs are 50 a second, 500 a minute and 2,000 in 30 minutes. Time is moved by hand. */
let now = 10_000_000;
let warnings: string[] = [];
beforeEach(() => {
  resetBudget();
  now = 10_000_000;
  warnings = [];
  mock.method(console, "warn", (m: string) => warnings.push(String(m)));
});
afterEach(() => mock.restoreAll());

const spend = (n: number, family: Parameters<typeof spendUpstoxCall>[0] = "candles-minute") => {
  for (let i = 0; i < n; i++) spendUpstoxCall(family, now);
};

describe("the Upstox call counter", () => {
  it("counts calls per minute and per 30 minutes, and lets old calls fall out of each window", () => {
    spend(10);
    now += 61_000;
    spend(5);
    assert.deepEqual(callCounts("candles-minute", now), { perMinute: 5, per30Min: 15 });
    now += 30 * 60_000;
    assert.deepEqual(callCounts("candles-minute", now), { perMinute: 0, per30Min: 0 });
  });

  it("counts each route family against its own limits: minute candles do not use up the quote call's budget", () => {
    spend(400, "candles-minute");
    assert.equal(callCounts("ltp", now).perMinute, 0);
    assert.equal(budgetNearlyUsed("ltp", now), false);
  });

  it("logs one warning at 70% of the per-minute limit, naming the family, and not another for every call after it", () => {
    spend(Math.ceil(0.7 * LIMIT_PER_MINUTE) - 1);
    assert.equal(warnings.length, 0);
    spend(1);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /candles-minute/);
    assert.match(warnings[0], /70%|7\d%/);
    spend(20);
    assert.equal(warnings.length, 1, "one warning per window, not one per call");
  });

  it("warns again when the count has fallen back under 70% and risen to it again", () => {
    spend(Math.ceil(0.7 * LIMIT_PER_MINUTE));
    assert.equal(warnings.length, 1);
    now += 61_000;
    spend(1); // the minute window is empty again: this call clears the warning state
    spend(Math.ceil(0.7 * LIMIT_PER_MINUTE));
    assert.equal(warnings.length, 2);
  });

  it("warns at 70% of the 30-minute limit even when no single minute is busy", () => {
    for (let i = 0; i < Math.ceil(0.7 * LIMIT_PER_30_MIN); i++) {
      spendUpstoxCall("ltp", now);
      now += 1_200; // 50 a minute: far from the per-minute limit
    }
    assert.ok(warnings.some((w) => /30 minutes/.test(w)), warnings.join(" | "));
    assert.ok(!warnings.some((w) => /last minute/.test(w)));
  });

  it("at 90% it refuses the call with BudgetUsedError and counts nothing for it; it allows calls again when the window has moved on", () => {
    spend(Math.ceil(0.9 * LIMIT_PER_MINUTE));
    assert.equal(budgetNearlyUsed("candles-minute", now), true);
    const before = callCounts("candles-minute", now);
    assert.throws(() => spendUpstoxCall("candles-minute", now), BudgetUsedError);
    assert.deepEqual(callCounts("candles-minute", now), before);
    now += 61_000;
    assert.doesNotThrow(() => spendUpstoxCall("candles-minute", now));
  });

  it("never reaches the published limit however many callers ask", () => {
    let refused = 0;
    for (let i = 0; i < 2 * LIMIT_PER_MINUTE; i++) {
      try {
        spendUpstoxCall("candles-minute", now);
      } catch {
        refused++;
      }
    }
    assert.ok(callCounts("candles-minute", now).perMinute < LIMIT_PER_MINUTE);
    assert.ok(refused > LIMIT_PER_MINUTE);
  });
});
