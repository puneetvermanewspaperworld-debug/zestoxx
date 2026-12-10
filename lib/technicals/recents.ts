import { isChartableId } from "@/lib/dynamic-symbols";

/**
 * The symbols last searched for on the Technicals home, kept on this device only (local storage; nothing is sent anywhere). Newest first, at most five, a
 * symbol once. Whatever is read back is checked again, so a hand-edited or old item can neither break the page nor open an address that is not a symbol.
 */
export const RECENTS_KEY = "zestoxx:technicals-recent:v1";
export const MAX_RECENTS = 5;
/** sent on the window when this tab changes them, for the pages that show them */
export const RECENTS_CHANGED = "zestoxx:technicals-recent-changed";

export interface Recent {
  symbol: string;
  name: string;
}

/** The list that was saved, or an empty one when there is nothing, it is not readable, or an item is not a symbol that can open Technicals. */
export function parseRecents(raw: string | null | undefined): Recent[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: Recent[] = [];
  for (const e of data) {
    if (!e || typeof e !== "object") continue;
    const { symbol, name } = e as { symbol?: unknown; name?: unknown };
    if (typeof symbol !== "string" || !isChartableId(symbol) || out.some((r) => r.symbol === symbol)) continue;
    out.push({ symbol, name: typeof name === "string" ? name.slice(0, 80) : symbol.replace(/^IDX /, "") });
    if (out.length === MAX_RECENTS) break;
  }
  return out;
}

/** `list` with `item` first (and not twice), cut to five. */
export function addRecent(list: Recent[], item: Recent): Recent[] {
  return [item, ...list.filter((r) => r.symbol !== item.symbol)].slice(0, MAX_RECENTS);
}

function readRecents(): Recent[] {
  try {
    return parseRecents(window.localStorage.getItem(RECENTS_KEY));
  } catch {
    return []; // storage switched off: there are no recents, and the page works as before
  }
}

export function saveRecents(list: Recent[]): void {
  try {
    if (list.length === 0) window.localStorage.removeItem(RECENTS_KEY);
    else window.localStorage.setItem(RECENTS_KEY, JSON.stringify(list));
  } catch {
    // storage full or switched off: the searches are simply not remembered
  }
  window.dispatchEvent(new Event(RECENTS_CHANGED));
}

/** Remember a search; returns the list now kept. */
export function rememberSearch(item: Recent): Recent[] {
  const next = addRecent(readRecents(), item);
  saveRecents(next);
  return next;
}
