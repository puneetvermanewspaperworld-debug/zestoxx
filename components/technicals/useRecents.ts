"use client";

import { useMemo, useSyncExternalStore } from "react";
import { RECENTS_CHANGED, RECENTS_KEY, parseRecents, type Recent } from "@/lib/technicals/recents";

const subscribe = (notify: () => void) => {
  window.addEventListener("storage", notify); // another tab changed them
  window.addEventListener(RECENTS_CHANGED, notify); // this tab did
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(RECENTS_CHANGED, notify);
  };
};
const snapshot = (): string => {
  try {
    return window.localStorage.getItem(RECENTS_KEY) ?? "";
  } catch {
    return "";
  }
};

/** The symbols last searched for, from this device's storage: none on the server and in the first paint, then what is kept, and again whenever it changes. */
export function useRecents(): Recent[] {
  const raw = useSyncExternalStore(subscribe, snapshot, () => "");
  return useMemo(() => parseRecents(raw), [raw]);
}
