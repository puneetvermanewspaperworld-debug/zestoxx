import { istClock } from "./helpers";

/**
 * The last real quote this device saw for a watchlist row, kept in localStorage so the list can show something the moment the page opens, instead of
 * a blank, while the live price is on its way. It is only ever shown with the time it was taken ("as of 15:30"), and the live price replaces it as soon
 * as one arrives. Nothing here is made up: every entry was a real quote from a feed, with its own time.
 */

export const LAST_QUOTES_KEY = "zx.last-quotes.v1";
/** the most rows kept (the oldest go first) */
export const LAST_QUOTES_MAX = 80;

export interface SavedQuote {
  price: number;
  /** the day change at that time, per cent; null when there was no previous close */
  changePct: number | null;
  /** when it was taken, ms since epoch */
  at: number;
}

const isSaved = (v: unknown): v is SavedQuote => {
  const q = v as SavedQuote | null;
  return !!q && typeof q.price === "number" && q.price > 0 && isFinite(q.price) && typeof q.at === "number" && isFinite(q.at) && (q.changePct === null || (typeof q.changePct === "number" && isFinite(q.changePct)));
};

/** The saved quotes in a stored string (anything unreadable or malformed is dropped). */
export function parseSavedQuotes(raw: string | null): Record<string, SavedQuote> {
  try {
    const parsed = JSON.parse(raw || "{}") as Record<string, unknown>;
    const out: Record<string, SavedQuote> = {};
    if (parsed && typeof parsed === "object") for (const [k, v] of Object.entries(parsed)) if (isSaved(v)) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

export function readSavedQuotes(storage: Pick<Storage, "getItem"> | null = typeof window === "undefined" ? null : window.localStorage): Record<string, SavedQuote> {
  if (!storage) return {};
  try {
    return parseSavedQuotes(storage.getItem(LAST_QUOTES_KEY));
  } catch {
    return {};
  }
}

/** The stored string as it is, for useSyncExternalStore ("" when there is none or storage is unavailable). */
export function readSavedQuotesRaw(): string {
  try {
    return typeof window === "undefined" ? "" : (window.localStorage.getItem(LAST_QUOTES_KEY) ?? "");
  } catch {
    return "";
  }
}

/** `fresh` laid over `saved`, newest kept when there are more than `max` rows. */
export function mergeSavedQuotes(saved: Record<string, SavedQuote>, fresh: Record<string, SavedQuote>, max = LAST_QUOTES_MAX): Record<string, SavedQuote> {
  const all = { ...saved, ...fresh };
  const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, max);
  return Object.fromEntries(keep);
}

export function writeSavedQuotes(map: Record<string, SavedQuote>, storage: Pick<Storage, "setItem"> | null = typeof window === "undefined" ? null : window.localStorage): void {
  if (!storage) return;
  try {
    storage.setItem(LAST_QUOTES_KEY, JSON.stringify(map));
  } catch {
    // storage full or blocked: the list just starts blank next time
  }
}

/** "15:30" for a quote from today (IST), "Fri 15:30" for an earlier day. */
export function fmtQuoteTime(at: number, now: number = Date.now()): string {
  const t = istClock(new Date(at));
  const hhmm = `${String(Math.floor(t.minutes / 60)).padStart(2, "0")}:${String(t.minutes % 60).padStart(2, "0")}`;
  if (t.date === istClock(new Date(now)).date) return hhmm;
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][t.weekday]} ${hhmm}`;
}
