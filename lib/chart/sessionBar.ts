import { istParts, sessionOn } from "../market-calendar";

/**
 * The daily candle for a session that has just ended.
 *
 * The feed's history endpoint carries a day's bar only some while after the close, and the page keeps the daily candles for ten minutes, so for a time after
 * the bell the last daily bar was the day before's while the page said "Last session". This is the rule for when the day's own bar is due and may be asked for,
 * once. Pure (a clock in, a date or a number out), so a test can set the clock.
 */

/** Minutes after the close before the day's bar is taken as final: the closing prices are set and the closing session has run its course. */
export const FINAL_AFTER_MIN = 15;

/**
 * Minutes after the close before the session's last INTRADAY bar (the 15:25 to 15:30 one, on a 5-minute chart) is taken as complete. The bar is still filling in
 * while the bell rings: a page that read its candles in the last minute of trading holds that bar partly built, and the market being shut stops the page
 * asking again, so the bar stayed as it was. Short, because the feed hands over a finished intraday bar within a minute or so (lib/technicals/freshness.ts
 * allows the same lag), unlike the day's own bar.
 */
export const INTRADAY_FINAL_AFTER_MIN = 2;

const IST_MS = 5.5 * 3_600_000;

/** The moment, in ms, from which a session's bar is final: `afterMin` minutes after the close (null when `date` is not a trading day). */
export function finalAt(date: string, afterMin = FINAL_AFTER_MIN): number | null {
  const w = sessionOn(date).window;
  return w ? Date.parse(`${date}T00:00:00Z`) + (w.close + afterMin) * 60_000 - IST_MS : null;
}

/**
 * The date of the session whose daily bar is due now: today, once its close is FINAL_AFTER_MIN minutes behind. Null while the market is open, before
 * it opens, in the quarter hour after the close, and on a day it is shut (then the feed's own history has the last session).
 */
export function sessionBarDue(now: number, afterMin = FINAL_AFTER_MIN): string | null {
  const date = istParts(new Date(now)).date;
  const at = finalAt(date, afterMin);
  return at !== null && now >= at ? date : null;
}

/**
 * Whether candles read at `readAt` were read before the day's bar was due, though it is due now: they have to be read once more. `intraday` is for candles of
 * a bar shorter than a day, whose last bar is complete INTRADAY_FINAL_AFTER_MIN minutes after the close.
 */
export function readBeforeFinal(readAt: number, now: number, intraday = false): boolean {
  const after = intraday ? INTRADAY_FINAL_AFTER_MIN : FINAL_AFTER_MIN;
  const due = sessionBarDue(now, after);
  const at = due ? finalAt(due, after) : null;
  return at !== null && readAt < at;
}

/**
 * How long, in seconds, an answer with daily candles may be reused. Ten minutes, except that one given before the day's bar is due is not kept past the
 * moment it is (the page and anything between would otherwise keep serving the answer without it).
 */
export function dailyMaxAge(now: number, normal = 600, afterMin = FINAL_AFTER_MIN, floor = 30): number {
  const date = istParts(new Date(now)).date;
  const at = finalAt(date, afterMin);
  if (at === null || now >= at) return normal;
  return Math.max(floor, Math.min(normal, Math.ceil((at - now) / 1000) + (floor >= 30 ? 5 : 0)));
}

/** The ISO date a feed row ([ISO time, o, h, l, c, ...]) belongs to, or null for a row that is not one. */
export const rowDate = (row: unknown): string | null => (Array.isArray(row) && typeof row[0] === "string" ? row[0].slice(0, 10) : null);
