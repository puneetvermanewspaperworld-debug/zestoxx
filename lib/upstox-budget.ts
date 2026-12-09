import { BudgetUsedError } from "./fresh";

/**
 * A count of the calls this server instance makes to Upstox, per route family, per minute and per 30 minutes.
 *
 * Upstox's published limits for the standard APIs (https://upstox.com/developer/api-documentation/rate-limiting): 50 a second, 500 a minute and 2,000
 * in 30 minutes, "per API and per user"; a request over any of the three is answered 429, and repeated 429s can suspend access. A family here is a
 * group of calls to the same API, so each family is counted against its own limits.
 *
 *   - at 70 % of either limit, one warning is logged (per family and window, until the count falls back under);
 *   - at 90 % ("nearly used"), `spendUpstoxCall` refuses with `BudgetUsedError`: the caller serves what it holds, with that answer's real time, or
 *     nothing ("--"). A price is never made up to fill the gap;
 *   - the count is of this instance only: several instances share the one limit, so the real total is higher than any one instance sees. The shared
 *     429 pause (lib/upstox-pause.ts) is what the instances do share.
 */
export type CallFamily = "ltp" | "candles-minute" | "candles-chart" | "candles-daily" | "chain";

export const LIMIT_PER_MINUTE = 500;
export const LIMIT_PER_30_MIN = 2_000;
export const WARN_AT = 0.7;
export const NEARLY_USED_AT = 0.9;

const MINUTE = 60_000;
const WINDOW_30 = 30 * MINUTE;

/** one timestamp per call, oldest first; trimmed to the last 30 minutes */
const calls = new Map<CallFamily, number[]>();
const warned = new Set<string>();

function trim(family: CallFamily, now: number): number[] {
  const all = calls.get(family) ?? [];
  let i = 0;
  while (i < all.length && now - all[i] >= WINDOW_30) i++;
  if (i > 0) all.splice(0, i);
  calls.set(family, all);
  return all;
}

export interface BudgetCount {
  perMinute: number;
  per30Min: number;
}

export function callCounts(family: CallFamily, now: number = Date.now()): BudgetCount {
  const all = trim(family, now);
  return { perMinute: all.filter((t) => now - t < MINUTE).length, per30Min: all.length };
}

/** Whether the family is at 90 % of the per-minute or the 30-minute limit. */
export function budgetNearlyUsed(family: CallFamily, now: number = Date.now()): boolean {
  const c = callCounts(family, now);
  return c.perMinute >= NEARLY_USED_AT * LIMIT_PER_MINUTE || c.per30Min >= NEARLY_USED_AT * LIMIT_PER_30_MIN;
}

function warnOnce(family: CallFamily, window: "minute" | "30 minutes", used: number, limit: number): void {
  const k = `${family}:${window}`;
  if (used < WARN_AT * limit) {
    warned.delete(k);
    return;
  }
  if (warned.has(k)) return;
  warned.add(k);
  console.warn(`[upstox-budget] ${family}: ${used} calls in the last ${window} on this instance, ${Math.round((100 * used) / limit)}% of Upstox's limit of ${limit}`);
}

/**
 * Count one call about to be made, or refuse it. Throws `BudgetUsedError` (and counts nothing) when the family is nearly used. Call it right before
 * the `fetch`.
 */
export function spendUpstoxCall(family: CallFamily, now: number = Date.now()): void {
  if (budgetNearlyUsed(family, now)) throw new BudgetUsedError(family);
  trim(family, now).push(now);
  const c = callCounts(family, now);
  warnOnce(family, "minute", c.perMinute, LIMIT_PER_MINUTE);
  warnOnce(family, "30 minutes", c.per30Min, LIMIT_PER_30_MIN);
}

/** Forget every count (tests). */
export function resetBudget(): void {
  calls.clear();
  warned.clear();
}
