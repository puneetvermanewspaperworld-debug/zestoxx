"use client";

import { useSyncExternalStore } from "react";
import { getAlerts, getServerAlerts, subscribe } from "./store";
import type { Alert } from "./types";

/** The alerts of this device, kept up to date as they change (here, or in another tab of this browser). */
export function useAlerts(): readonly Alert[] {
  return useSyncExternalStore(subscribe, getAlerts, getServerAlerts);
}

/** Fired alerts not looked at yet: the number the badge shows. */
export function useUnseenAlerts(): number {
  return useAlerts().filter((a) => a.status === "triggered" && !a.seen).length;
}
