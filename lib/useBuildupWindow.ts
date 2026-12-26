"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SESSION_CLOSE, windowFromBars, type BuildupBarsResponse, type BuildupWindowResponse, type WindowQuery } from "./buildup-window";
import { pollWhileVisible } from "./visible-poll";

/** What span of the day the buildup is measured over. */
export type RangeSel =
  | { kind: "prev" } // since the previous close (the default — needs no minute data)
  | { kind: "back"; minutes: number } // the last N minutes of the session so far
  | { kind: "custom"; from: number; to: number }; // chosen start/end, minutes after midnight IST

/**
 * A live session's bars are read again this often while a window is chosen (the answer is cached for 45 s by the server's CDN, so this costs Upstox
 * nothing extra). It is a few hundred KB uncompressed, so a page sitting on "Since prev close" does not keep re-reading it: choosing a window then
 * refreshes bars older than this, in the background, with the old ones on screen until the new ones arrive.
 */
const POLL_MS = 60_000;
/** While the page is only on "Since prev close", the minute bars are fetched this long after the chain, so they are ready before a window is chosen. */
const PREFETCH_DELAY_MS = 1_200;

const barsUrl = (underlying: string, expiry: string | null): string => {
  const q = new URLSearchParams({ underlying });
  if (expiry) q.set("expiry", expiry);
  return `/api/buildup-bars?${q}`;
};

/**
 * The buildup over the selected range, worked out in the browser from the session's per-minute bars, which are fetched once per index and expiry
 * (/api/buildup-bars; nothing for "prev"). Choosing another window, or dragging the slider, is then arithmetic on bars already here, so it is instant
 * and the chart, the overview and the table all see the same answer. `loading` is true only until the bars for this index and expiry have arrived
 * for the first time. A live session's bars are re-read every minute and swapped in without any loading state; a failed re-read keeps the bars
 * already on screen. A window whose end moves with the clock ("last N minutes") follows the newest bar.
 */
export function useBuildupWindow(
  underlying: string,
  expiry: string | null,
  sel: RangeSel,
  enabled: boolean
): { res: BuildupWindowResponse | null; loading: boolean } {
  const windowed = sel.kind !== "prev";
  const key = `${underlying}|${expiry ?? ""}`;
  const [state, setState] = useState<{ key: string; bars: BuildupBarsResponse } | null>(null);
  const latest = useRef(state);
  const windowedNow = useRef(windowed);
  const kick = useRef<(() => void) | null>(null);
  useEffect(() => {
    latest.current = state;
    windowedNow.current = windowed;
  });

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let started = false;
    let lastAt = 0;
    const load = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden" && latest.current?.key === key) return;
      let bars: BuildupBarsResponse = { source: "unavailable", reason: "couldn't reach the server" };
      try {
        const r = await fetch(barsUrl(underlying, expiry));
        if (r.ok) bars = (await r.json()) as BuildupBarsResponse;
      } catch {
        // keep the unavailable answer
      }
      if (cancelled) return;
      lastAt = Date.now();
      // a failed re-read never replaces bars that are already here
      setState((prev) => (bars.source === "unavailable" && prev?.key === key && prev.bars.source === "live" ? prev : { key, bars }));
    };
    // The first read starts at once if a window is already chosen, or a little after the chain otherwise (and at once if one is chosen meanwhile).
    const start = () => {
      if (started) return;
      started = true;
      clearTimeout(first);
      void load();
    };
    const first: ReturnType<typeof setTimeout> = setTimeout(start, windowedNow.current ? 0 : PREFETCH_DELAY_MS);
    // a window has just been chosen: start the first read now, or refresh bars that have gone stale
    const wake = () => {
      if (!started) start();
      else if (lastAt > 0 && Date.now() - lastAt >= POLL_MS && !settledNow()) void load();
    };
    kick.current = wake;
    const settledNow = () => {
      const cur = latest.current;
      return cur?.key === key && cur.bars.source === "live" && (!cur.bars.liveSession || cur.bars.lastMin >= SESSION_CLOSE);
    };
    const stop = pollWhileVisible(() => {
      // only a session still in progress changes; anything not read yet, or read badly, is tried again; and only while a window is chosen
      if (started && windowedNow.current && !settledNow()) void load();
    }, POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(first);
      stop();
      if (kick.current === wake) kick.current = null;
    };
  }, [enabled, underlying, expiry, key]);

  useEffect(() => {
    if (windowed && enabled) kick.current?.();
  }, [windowed, enabled, key]);

  // never bars for another index or expiry: their strikes would not be these
  const bars = enabled && state?.key === key ? state.bars : null;
  const minutes = sel.kind === "back" ? sel.minutes : 0;
  const from = sel.kind === "custom" ? sel.from : 0;
  const to = sel.kind === "custom" ? sel.to : 0;
  const kind = sel.kind;

  const res = useMemo<BuildupWindowResponse | null>(() => {
    if (kind === "prev" || !bars) return null;
    if (bars.source === "unavailable") return bars;
    const q: WindowQuery = kind === "back" ? { back: minutes } : { from, to };
    return windowFromBars(bars, q) ?? { source: "unavailable", reason: "that window has no data" };
  }, [bars, kind, minutes, from, to]);

  return { res, loading: windowed && enabled && !bars };
}
