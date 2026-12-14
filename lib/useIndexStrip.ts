"use client";

import { useSyncExternalStore } from "react";
import { getServerStrip, getStrip, subscribeStrip } from "./index-strip";

/** The symbols of this device's index strip, kept up to date as they change (here, or in another tab of this browser). */
export function useIndexStrip(): readonly string[] {
  return useSyncExternalStore(subscribeStrip, getStrip, getServerStrip);
}
