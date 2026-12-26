"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { SYMBOL_MAP } from "@/lib/symbols";
import { isCurrentQuote, mergeSavedQuotes, parseSavedQuotes, quoteStamp, readSavedQuotes, readSavedQuotesRaw, writeSavedQuotes, type SavedQuote } from "@/lib/last-quotes";
import { quoteAgeLabel, quoteIsOld } from "@/lib/quote-age";
import { useWatchRows } from "@/lib/useWatchlist";
import { QUOTE_FEED_INDICES } from "@/lib/watchlists";
import type { AssetType } from "@/lib/types";

const EMPTY_ROWS: ReadonlyMap<string, { symbol: string; name?: string; ltp?: number; changePct?: number; at?: number }> = new Map();

export interface RowQuote {
  name: string;
  type: AssetType;
  /** null until a real price has arrived (never a made-up one) */
  price: number | null;
  /** day change, per cent; null when there is no previous close to compare with */
  changePct: number | null;
  /** when `price` is this device's last known quote rather than a live one, or a live one the feed read more than 10 s ago: the time it was true (ms since epoch). null for a price read within the last 10 s. */
  asOf: number | null;
  /** the label for that time ("as of 10:04:12" when the feed read it then, "as of 15:30" when the feed gave a time, "received 15:30" when only this device's time is known); null when `asOf` is */
  stamp: string | null;
}

/** An index id from a watchlist ("IDX NIFTY PVT BANK") is an index; the app's own indices are in SYMBOL_MAP. */
export const typeOfWatch = (symbol: string): AssetType => SYMBOL_MAP[symbol]?.type ?? (symbol.startsWith("IDX ") ? "index" : "stock");

/** the symbols the app's own feeds price (/api/market-data), as opposed to /api/watchlist */
const fromMarketFeed = (s: string): boolean => !!SYMBOL_MAP[s] || s in QUOTE_FEED_INDICES;

/**
 * Real price and day change for a list of watchlist symbols. The symbols the app charts, and the indices that ride along in the same call
 * (QUOTE_FEED_INDICES), come from its own market feed; any other NSE symbol or index is priced by /api/watchlist (polled every 15 s). A symbol with
 * no real quote yet has price null, and that includes the app's own simulated prices: a simulation is never shown here as a price.
 *
 * With `lastKnown`, a row that has no live quote yet shows the last real quote this device saw for it, marked with `asOf` (the time it was taken) so
 * the screen can label it; the live price replaces it the moment one arrives. This hook then also keeps that record up to date.
 */
export function useRowQuotes(symbols: string[], opts: { lastKnown?: boolean } = {}): Record<string, RowQuote> {
  const { live, chgFor, hasFeedQuote, quoteAtFor, sharedQuoteIds, quoteNameFor } = useZestoxx();
  const lastKnown = !!opts.lastKnown;
  // A symbol the app already asks the quote feed about whatever is on screen (held, or with a resting order or an alert on it: ZestoxxProvider, every 3 s) is priced from that
  // answer and is not asked for a second time here; the others are asked of /api/watchlist as before.
  const others = useMemo(() => symbols.filter((s) => !fromMarketFeed(s) && !sharedQuoteIds.has(s)), [symbols, sharedQuoteIds]);
  const { res } = useWatchRows(others.length ? `symbols=${others.map(encodeURIComponent).join(",")}` : null);
  const fresh = useMemo(() => (res && res.source === "live" ? new Map(res.rows.map((r) => [r.symbol, r])) : null), [res]);
  // (the list asked for changes when something is bought or sold: until the answer for the new one is in, the last answer is kept, so no other row goes blank for a moment)
  const [kept, setKept] = useState(fresh);
  if (fresh && fresh !== kept) setKept(fresh);
  const rows = fresh ?? (res === null ? kept : null) ?? EMPTY_ROWS;

  // the clock the labels are judged by ("current" or "received 10:04"), moved on every few seconds
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);

  // this device's record of real quotes: read after hydration (the server renders without it), and re-read if another tab writes it
  const savedRaw = useSyncExternalStore(subscribeToStorage, () => (lastKnown ? readSavedQuotesRaw() : ""), () => "");
  const saved = useMemo(() => parseSavedQuotes(savedRaw), [savedRaw]);

  const base: Record<string, RowQuote> = {};
  for (const s of symbols) {
    if (fromMarketFeed(s)) {
      const info = SYMBOL_MAP[s];
      const real = hasFeedQuote(s) && live[s] > 0;
      const readAt = real ? quoteAtFor(s) : undefined;
      const old = quoteIsOld(readAt, now); // a price the feed read more than 10 s ago is shown with the time it was read
      base[s] = { name: info?.name ?? QUOTE_FEED_INDICES[s], type: typeOfWatch(s), price: real ? live[s] : null, changePct: real ? chgFor(s) : null, asOf: old ? (readAt as number) : null, stamp: old ? quoteAgeLabel(readAt, now) : null };
    } else if (sharedQuoteIds.has(s)) {
      const real = hasFeedQuote(s) && live[s] > 0;
      const readAt = real ? quoteAtFor(s) : undefined;
      const old = quoteIsOld(readAt, now);
      base[s] = { name: quoteNameFor(s) ?? s.replace(/^IDX /, ""), type: typeOfWatch(s), price: real ? live[s] : null, changePct: real ? chgFor(s) : null, asOf: old ? (readAt as number) : null, stamp: old ? quoteAgeLabel(readAt, now) : null };
    } else {
      const r = rows.get(s);
      const old = quoteIsOld(r?.at, now);
      base[s] = { name: r?.name ?? s.replace(/^IDX /, ""), type: typeOfWatch(s), price: r?.ltp ?? null, changePct: r?.changePct ?? null, asOf: old ? (r?.at as number) : null, stamp: old ? quoteAgeLabel(r?.at, now) : null };
    }
  }

  // Keep the device's record of real quotes up to date (only when a screen shows them as last-known). Each answer renews the time of the quotes in it,
  // even when the price did not change: the stamp says when the quote was last true, not when the price last moved. Written at most every 3 s.
  const sig = symbols.map((s) => `${s}:${base[s].price ?? ""}:${base[s].changePct ?? ""}`).join("|");
  const sigWritten = useRef("");
  const writtenAt = useRef(0);
  useEffect(() => {
    if (!lastKnown) return;
    const now = Date.now();
    if (sig === sigWritten.current && now - writtenAt.current < 3000) return;
    const fresh: Record<string, SavedQuote> = {};
    for (const s of symbols) if (base[s].price != null && base[s].asOf == null) fresh[s] = { price: base[s].price as number, changePct: base[s].changePct, at: now }; // an old price is not renewed
    if (Object.keys(fresh).length === 0) return;
    sigWritten.current = sig;
    writtenAt.current = now;
    writeSavedQuotes(mergeSavedQuotes(readSavedQuotes(), fresh));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, lastKnown, live, res]);

  if (!lastKnown) return base;
  const out: Record<string, RowQuote> = {};
  for (const s of symbols) {
    const q = base[s];
    const was = saved[s];
    if (q.price != null || !was) out[s] = q;
    else if (isCurrentQuote(was, now)) out[s] = { ...q, price: was.price, changePct: was.changePct }; // seconds old: the price, with no label
    else out[s] = { ...q, price: was.price, changePct: was.changePct, asOf: was.feedAt ?? was.at, stamp: quoteStamp(was, now) };
  }
  return out;
}

function subscribeToStorage(notify: () => void): () => void {
  window.addEventListener("storage", notify);
  return () => window.removeEventListener("storage", notify);
}
