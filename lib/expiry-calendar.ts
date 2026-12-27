import { CALENDAR, HOLIDAYS, MUHURAT_PENDING, SPECIAL_SESSIONS, calendarCovers, calendarYearsText, previousTradingDay } from "./market-calendar";

/**
 * The expiry and holiday calendar. Two sources, never mixed up:
 *
 *   - expiry dates come from the exchange's contract list through Upstox (lib/upstox.ts fetchOptionExpiries). They are never worked out by a
 *     rule here: when the feed has none, the page says so;
 *   - holidays and special sessions come from lib/market-calendar.ts, the same table the market-hours code uses. It covers one year
 *     (CALENDAR.years), and says so on the page rather than guessing the next.
 *
 * The one thing derived from both is a "moved" flag: an expiry that falls on a different weekday from the series' usual one, on the day before a
 * holiday that sits on that usual weekday. It is flagged only when both halves are in the data, so a date that merely differs from the usual
 * weekday is shown as it is, without a reason that nothing supports.
 */

const DAY_MS = 86_400_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();
const addDays = (date: string, n: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const dayDiff = (a: string, b: string): number => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS);

export const weekdayName = (date: string): string => WEEKDAYS[weekdayOf(date)];

/** "Mon 9 Nov", or "Mon 9 Nov 2026" with `withYear` */
export function fmtDay(date: string, withYear = false): string {
  const [y, m, d] = date.split("-").map(Number);
  const base = `${WEEKDAYS[weekdayOf(date)].slice(0, 3)} ${d} ${MONTHS[m - 1]}`;
  return withYear ? `${base} ${y}` : base;
}

/** "today", "tomorrow", "in 6 days" */
export function fmtAway(days: number): string {
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
}

/**
 * The weekday most of these expiries fall on, or null when that cannot be told: fewer than three dates, or no single weekday that
 * beats every other. A series with one shifted date among several ordinary ones has a clear answer; two dates on different days do not.
 */
export function usualWeekday(dates: string[]): number | null {
  if (dates.length < 3) return null;
  const count = new Map<number, number>();
  for (const d of dates) count.set(weekdayOf(d), (count.get(weekdayOf(d)) ?? 0) + 1);
  const ranked = [...count.entries()].sort((a, b) => b[1] - a[1]);
  if (ranked[0][1] < 2) return null;
  if (ranked.length > 1 && ranked[1][1] === ranked[0][1]) return null;
  return ranked[0][0];
}

export interface ExpiryRow {
  date: string;
  weekday: string;
  /** calendar days from today (0 = today) */
  daysAway: number;
  /** set only on evidence: the usual weekday's date that this expiry moved from, and why that day is closed */
  movedFrom: { date: string; holiday: string } | null;
  /** the feed's date is itself listed as an exchange holiday: the feed and the holiday list disagree, which the page shows rather than hides */
  onHoliday: string | null;
}

/** Annotates the feed's dates. `today` is the IST date. Dates must be soonest first, as the feed gives them. */
export function annotateExpiries(dates: string[], today: string): ExpiryRow[] {
  const usual = usualWeekday(dates);
  return dates.map((date) => {
    let movedFrom: ExpiryRow["movedFrom"] = null;
    if (usual !== null && weekdayOf(date) !== usual) {
      // the next date on the usual weekday after this one, within the same week
      let u = addDays(date, 1);
      for (let i = 0; i < 6 && weekdayOf(u) !== usual; i++) u = addDays(u, 1);
      if (weekdayOf(u) === usual && calendarCovers(u) && HOLIDAYS[u] && previousTradingDay(u) === date) movedFrom = { date: u, holiday: HOLIDAYS[u] };
    }
    return {
      date,
      weekday: weekdayName(date),
      daysAway: dayDiff(date, today),
      movedFrom,
      onHoliday: calendarCovers(date) ? (HOLIDAYS[date] ?? null) : null,
    };
  });
}

export interface CalendarEntry {
  date: string;
  weekday: string;
  /** "holiday": closed all day. "special": a session on a day that would otherwise be closed. */
  kind: "holiday" | "special";
  name: string;
  /** the special session's hours, as "14:20–15:40" (IST) */
  hours: string | null;
  /** a holiday that falls on a Saturday or Sunday changes nothing on a weekday */
  weekend: boolean;
  /** something the exchange has said about the day that is not yet in the table (a Muhurat session whose timings are not announced), or null */
  note: string | null;
}

const hhmm = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Every listed holiday and special session of the calendar's years, soonest first. A special session on a holiday is one entry, "special", named for the holiday. */
export function calendarEntries(): CalendarEntry[] {
  const dates = new Set([...Object.keys(HOLIDAYS), ...Object.keys(SPECIAL_SESSIONS)]);
  return [...dates].sort().map((date) => {
    const sp = (SPECIAL_SESSIONS as Record<string, { open: number; close: number; label: string }>)[date];
    const wd = weekdayOf(date);
    return {
      date,
      weekday: WEEKDAYS[wd],
      kind: sp ? "special" : "holiday",
      name: sp ? (HOLIDAYS[date] ? `${HOLIDAYS[date]}: ${sp.label}` : sp.label) : HOLIDAYS[date],
      hours: sp ? `${hhmm(sp.open)}–${hhmm(sp.close)}` : null,
      weekend: wd === 0 || wd === 6,
      note: MUHURAT_PENDING[date] ?? null,
    };
  });
}

/**
 * The entries split at today: what is still to come (in any year the table covers), and what has passed this year. Days of an earlier year are in
 * neither, so "earlier this year" stays true.
 */
export function splitEntries(entries: CalendarEntry[], today: string): { upcoming: CalendarEntry[]; past: CalendarEntry[] } {
  const year = today.slice(0, 4);
  return { upcoming: entries.filter((e) => e.date >= today), past: entries.filter((e) => e.date < today && e.date.startsWith(`${year}-`)) };
}

export interface CoverageNote {
  /** the holiday list covers today's year */
  coversToday: boolean;
  text: string;
}

/** What the holiday list can and cannot say, in words for the page. */
export function coverageNote(today: string): CoverageNote {
  const coversToday = calendarCovers(today);
  const base = `Holidays and special sessions are the exchange's list for ${calendarYearsText()}, last checked against it on ${fmtDay(CALENDAR.verifiedOn, true)}.`;
  return {
    coversToday,
    text: coversToday
      ? `${base} Dates in other years are not listed: for those the page cannot say whether a day is a holiday, and it does not guess.`
      : `${base} Today is outside those years, so no holidays are shown as upcoming and no expiry can be checked against a holiday.`,
  };
}
