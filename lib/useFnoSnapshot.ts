"use client";

import { useEffect, useState } from "react";
import { chainIsStale, isMarketOpen, type FnoSnapshot } from "./fno/snapshot";

const POLL_MS = 5_000;
/** How long the page holds back the results for a chain that is too old beside the index quote, before it shows them with the note that says so. */
export const UPDATING_MAX_MS = 20_000;

/**
 * Snapshot for an underlying + expiry (`expiry = null` → the nearest). Polls every 5 s while the
 * market is open (09:15–15:30 IST, weekdays); outside those hours it reads once (the numbers stay
 * labelled `delayed`) and starts polling by itself when the market opens.
 *
 * `snap` is the latest good answer *for this query*. If a later poll fails, `snap` is kept but
 * `feedLost` turns true, so the page can say so instead of silently showing stale numbers.
 *
 * With the market open, an answer whose option chain was fetched more than 30 s apart from its index quote (see chainIsStale) is not used: the
 * snapshot is asked for again once at once (`fresh=1`), `snap` stays the last answer that was fine (or null if there is none yet) and
 * `updating` is true, so the page says "Updating prices..." instead of showing results worked out from it. If the chain is still out of step after
 * UPDATING_MAX_MS, the answer is used anyway (the page's note says the two levels differ).
 */
export function useFnoSnapshot(
  underlying: string,
  expiry: string | null
): { snap: FnoSnapshot | null; loading: boolean; feedLost: boolean; updating: boolean } {
  const query = new URLSearchParams({ u: underlying, ...(expiry ? { expiry } : {}) }).toString();
  const [state, setState] = useState<{ query: string; snap: FnoSnapshot | null; lost: boolean; updating: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** when the chain first looked too old (null: it does not), and whether the one fresh ask of this spell has been made */
    let staleSince: number | null = null;
    let askedFresh = false;

    const load = async (fresh = false) => {
      let snap: FnoSnapshot | null = null;
      try {
        const res = await fetch(`/api/fno/snapshot?${query}${fresh ? "&fresh=1" : ""}`);
        if (res.ok) snap = (await res.json()) as FnoSnapshot;
      } catch {
        // treated as a lost feed below
      }
      if (cancelled) return;
      const stale = !!snap && chainIsStale(snap, isMarketOpen());
      if (!stale) {
        staleSince = null;
        askedFresh = false;
      } else if (staleSince == null) staleSince = Date.now();
      const hold = stale && Date.now() - (staleSince ?? Date.now()) < UPDATING_MAX_MS; // not used (yet): the page says "Updating prices..."
      setState((prev) => {
        const sameQuery = prev?.query === query;
        if (snap && !hold) return { query, snap, lost: false, updating: false };
        if (snap) return { query, snap: sameQuery ? prev.snap : null, lost: false, updating: true }; // the last good answer stays
        return { query, snap: sameQuery ? prev.snap : null, lost: true, updating: sameQuery ? prev.updating : false };
      });
      if (hold && !askedFresh) {
        askedFresh = true;
        void load(true); // once, at once; the regular polls go on after it
        return;
      }
      schedule();
    };

    // While the market is open, poll every 5 s. While shut, just check each minute whether it has
    // opened — no data is fetched until it has.
    // Nothing is asked while the tab is hidden (the chain is only looked at on this screen): it is parked, and asked again the moment the tab is shown.
    let parked = false;
    const shown = () => document.visibilityState !== "hidden";
    const schedule = () => {
      if (cancelled) return;
      if (!shown()) {
        parked = true;
        return;
      }
      timer = setTimeout(() => {
        if (!shown()) parked = true;
        else if (isMarketOpen()) void load();
        else schedule();
      }, isMarketOpen() ? POLL_MS : 60_000);
    };
    const wake = () => {
      if (!parked || !shown() || cancelled) return;
      parked = false;
      if (isMarketOpen()) void load();
      else schedule();
    };
    document.addEventListener("visibilitychange", wake);

    load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [query]);

  const ready = state?.query === query;
  return { snap: ready ? state.snap : null, loading: !ready, feedLost: ready ? state.lost : false, updating: ready ? state.updating : false };
}
