import { istClock } from "./helpers";

/**
 * When a price was read, said only when it is no longer fresh. A price the feed read within the last 10 s is shown as the price, with nothing beside it;
 * an older one (the call budget is nearly used, the feed is not answering, the tab was asleep) is shown with the time it was really read, so it is never
 * taken for a current one. Pure, so it is tested without a browser.
 */

/** A price older than this is shown with the time it was read. */
export const QUOTE_OLD_MS = 10_000;

/** True when a price read at `at` (ms since epoch) is older than `QUOTE_OLD_MS` at `now`. A missing time is not old: there is nothing to say. */
export function quoteIsOld(at: number | null | undefined, now: number = Date.now()): boolean {
  return typeof at === "number" && isFinite(at) && now - at > QUOTE_OLD_MS;
}

/** "10:04:12" for a time today (IST), "Fri 10:04:12" for an earlier day. */
export function fmtQuoteClock(at: number, now: number = Date.now()): string {
  const t = istClock(new Date(at));
  const h = String(Math.floor(t.minutes / 60)).padStart(2, "0");
  const m = String(t.minutes % 60).padStart(2, "0");
  const s = String(new Date(at).getUTCSeconds()).padStart(2, "0"); // IST is a whole-and-a-half hour ahead of UTC, so the seconds are the same
  const clock = `${h}:${m}:${s}`;
  if (t.date === istClock(new Date(now)).date) return clock;
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][t.weekday]} ${clock}`;
}

/** "as of 10:04:12" when the price is older than 10 s, otherwise null (nothing to say). */
export function quoteAgeLabel(at: number | null | undefined, now: number = Date.now()): string | null {
  return typeof at === "number" && quoteIsOld(at, now) ? `as of ${fmtQuoteClock(at, now)}` : null;
}
