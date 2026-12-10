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

const IST_MS = 5.5 * 3_600_000;

/** The moment, in ms, from which a session's daily bar is final (null when `date` is not a trading day). */
export function finalAt(date: string): number | null {
  const w = sessionOn(date).window;
  return w ? Date.parse(`${date}T00:00:00Z`) + (w.close + FINAL_AFTER_MIN) * 60_000 - IST_MS : null;
}

/**
 * The date of the session whose daily bar is due now: today, once its close is FINAL_AFTER_MIN minutes behind. Null while the market is open, before
 * it opens, in the quarter hour after the close, and on a day it is shut (then the feed's own history has the last session).
 */
export function sessionBarDue(now: number): string | null {
  const date = istParts(new Date(now)).date;
  const at = finalAt(date);
  return at !== null && now >= at ? date : null;
}

/** Whether candles read at `readAt` were read before the day's bar was due, though it is due now: they have to be read once more. */
export function readBeforeFinal(readAt: number, now: number): boolean {
  const due = sessionBarDue(now);
  const at = due ? finalAt(due) : null;
  return at !== null && readAt < at;
}

/**
 * How long, in seconds, an answer with daily candles may be reused. Ten minutes, except that one given before the day's bar is due is not kept past the
 * moment it is (the page and anything between would otherwise keep serving the answer without it).
 */
export function dailyMaxAge(now: number, normal = 600): number {
  const date = istParts(new Date(now)).date;
  const at = finalAt(date);
  if (at === null || now >= at) return normal;
  return Math.max(30, Math.min(normal, Math.ceil((at - now) / 1000) + 5));
}

/** The ISO date a feed row ([ISO time, o, h, l, c, ...]) belongs to, or null for a row that is not one. */
export const rowDate = (row: unknown): string | null => (Array.isArray(row) && typeof row[0] === "string" ? row[0].slice(0, 10) : null);
