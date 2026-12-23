"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * The underlying the three option pages (Buildup, Option chain, F&O analyzer) are showing. It is what was picked on any of them during this visit
 * (kept for the browser tab, so a reload keeps it); when nothing has been picked it is NIFTY 50. A choice from an earlier visit is never read:
 * it lives in sessionStorage, which a closed tab forgets, and nothing is written to localStorage or the account.
 *
 * The id is the app's own: "NIFTY50" for the Nifty 50, "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", or the stock's symbol. A page that names the Nifty 50
 * "NIFTY" (the analyzer, Buildup) uses `optionName`.
 */
export const VISIT_UNDERLYING_KEY = "zestoxx:underlying:visit";
export const DEFAULT_UNDERLYING = "NIFTY50";
const EVENT = "zestoxx:underlying";

let memory: string | null = null; // where it is kept when the browser will not store it

/** only a plain symbol is kept: letters, digits, "&" and "-" (M&M, BAJAJ-AUTO), at most 20 */
export const validUnderlying = (v: unknown): v is string => typeof v === "string" && /^[A-Z0-9&-]{1,20}$/.test(v);

const read = (): string => {
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(VISIT_UNDERLYING_KEY);
  } catch {
    raw = null;
  }
  raw = raw ?? memory;
  return validUnderlying(raw) ? raw : DEFAULT_UNDERLYING;
};
const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
};

/** The name the analyzer and Buildup give an underlying: "NIFTY" for the Nifty 50, else the id as it is. */
export const optionName = (id: string): string => (id === "NIFTY50" ? "NIFTY" : id);
/** The app's id for such a name. */
export const appId = (name: string): string => (name === "NIFTY" ? "NIFTY50" : name);

/** The underlying of this visit, and the way to change it. On the server, and until the browser answers, it is NIFTY 50. */
export function useVisitUnderlying(): [string, (id: string) => void] {
  const id = useSyncExternalStore(subscribe, read, () => DEFAULT_UNDERLYING);
  const set = useCallback((next: string) => {
    if (!validUnderlying(next)) return;
    memory = next;
    try {
      window.sessionStorage.setItem(VISIT_UNDERLYING_KEY, next);
    } catch {
      // kept in memory for the visit
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [id, set];
}
