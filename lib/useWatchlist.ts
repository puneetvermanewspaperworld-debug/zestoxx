"use client";

import { useEffect, useState } from "react";
import { istDateString } from "./helpers";
import { isMarketOpen } from "./market-calendar";
import { simulatedExpiries } from "./options";
import { MIN_GAP_MS, equityPollMs, pollDelay } from "./quote-poll";
import type { WatchlistResponse } from "./watchlists";

/** how often a ranked popular list is asked again: the server works it out from the whole instrument list at most once per 15 s */
export const RANKED_LIST_POLL_MS = 15_000;

/**
 * Polls /api/watchlist?{query}. A list of symbols (`symbols=A,B,C`, a custom watchlist) is priced from the server's shared read, which never serves a price
 * older than 3 s, so it is asked at the pace of the app's own feed (lib/quote-poll.ts: every 3 s with the market open, once a minute when it is shut, and
 * longer after each failure in a row). A popular list (`list=<id>`) is asked every 15 s, as often as the server can change it. Nothing is asked while the
 * tab is hidden; it asks at once (not within 2 s of the last time) when the tab is visible again or the network is back. Pass null to stay idle. `res` is
 * null until the first answer for the current query arrives. A later failed poll never replaces live rows with an "unavailable" blip.
 */
export function useWatchRows(
  query: string | null,
  pollMs?: number
): { res: WatchlistResponse | null; loading: boolean } {
  const [state, setState] = useState<{ query: string; res: WatchlistResponse } | null>(null);

  useEffect(() => {
    if (!query) return;
    let cancelled = false;
    let failures = 0;
    let busy = false;
    const live = pollMs === undefined && query.startsWith("symbols=");
    const base = (): number => pollMs ?? (live ? equityPollMs(isMarketOpen(new Date())) : RANKED_LIST_POLL_MS);
    /** one answer; true when the rows came back live */
    const load = async (): Promise<boolean> => {
      let res: WatchlistResponse = { source: "unavailable" };
      try {
        const r = await fetch(`/api/watchlist?${query}`);
        if (r.ok) res = (await r.json()) as WatchlistResponse;
      } catch {
        // keep "unavailable"
      }
      if (cancelled) return res.source === "live";
      setState((prev) =>
        res.source === "unavailable" && prev?.query === query && prev.res.source === "live" ? prev : { query, res }
      );
      return res.source === "live";
    };
    const visible = () => document.visibilityState !== "hidden";
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = 0;
    const clear = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const schedule = () => {
      clear();
      if (cancelled || !visible()) return; // hidden: nothing is asked
      timer = setTimeout(() => void ask(), pollDelay(base(), failures));
    };
    const ask = async () => {
      if (busy || cancelled) return;
      busy = true;
      clear();
      last = Date.now();
      const ok = await load();
      busy = false;
      failures = ok ? 0 : failures + 1;
      schedule();
    };
    const wake = () => {
      if (!visible()) return clear();
      if (Date.now() - last >= MIN_GAP_MS) void ask(); // back in the foreground, or the network is: now, not at the next tick
      else schedule();
    };
    void ask();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      cancelled = true;
      clear();
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [query, pollMs]);

  const ready = !!query && state?.query === query;
  return { res: ready ? state.res : null, loading: !!query && !ready };
}

/**
 * Whether `underlying`'s nearest option expiry is today (IST). `null` until known, so a
 * server render and the first client render match; the calendar is Upstox's when
 * reachable and the generated one otherwise (same fallback as the options chain).
 */
export function useExpiryToday(underlying: string): boolean | null {
  const [state, setState] = useState<{ underlying: string; nearest: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let nearest: string | undefined;
      try {
        const r = await fetch(`/api/option-expiries?underlying=${encodeURIComponent(underlying)}`);
        const data = r.ok ? await r.json() : null;
        if (data?.source === "live") nearest = (data.expiries as string[])[0];
      } catch {
        // fall back below
      }
      nearest ??= simulatedExpiries(underlying)[0];
      if (!cancelled && nearest) setState({ underlying, nearest });
    })();
    return () => {
      cancelled = true;
    };
  }, [underlying]);

  return state?.underlying === underlying ? state.nearest === istDateString() : null;
}
