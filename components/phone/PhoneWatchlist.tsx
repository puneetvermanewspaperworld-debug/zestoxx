"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowDown, ArrowUp, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { fmtFor, fmtSigned } from "@/lib/helpers";
import { exchangeOf } from "@/lib/exchange-label";
import { changePoints } from "@/lib/index-strip";
import { MAX_LIST_NAME, MAX_SYMBOLS_PER_LIST, PRIMARY_LIST, STARTER_WATCHLIST_NAMES, type SearchResult } from "@/lib/watchlists";
import SymbolSheet from "./SymbolSheet";
import { useRowQuotes } from "./useRowQuotes";
import type { AssetType } from "@/lib/types";

const tone = (n: number | null) => (n == null || n === 0 ? "text-slate-500" : n > 0 ? "text-emerald-600" : "text-rose-500");

/**
 * The swipe between lists. How far a finger must travel sideways, in px, for a swipe to change the list; how much more sideways than up or down it must be at the
 * end; how much more sideways than up or down it must be at the start for the page to follow the finger (a mostly vertical drag is the page's scroll and is never
 * followed); how far from either edge of the screen a touch must come down (the browser's own back gesture lives in that edge); and how far, of the finger's
 * travel, the page moves when there is no list that way (it gives a little and springs back).
 */
const SWIPE_MIN = 64;
const SWIPE_RATIO = 2;
const LOCK_RATIO = 1.5;
const LOCK_SLOP = 8;
const EDGE = 24;
const RUBBER = 0.25;
const SETTLE_MS = 150;

/** the list names, the open list and whether a swipe may start, as the page holds them now (the touch handlers read them without being set up again) */
type Live = { names: string[]; active: string; swipeable: boolean; go: (name: string, dir: "next" | "prev") => void; preview: (name: string | null) => void };

/** true when the device asks for less motion */
const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** true when the touch came down on something that scrolls sideways by hand (a swipe there is its own), or on a field (a drag there selects text) */
function ownsTheDrag(target: EventTarget | null, stop: HTMLElement): boolean {
  let el = target instanceof Element ? target : null;
  while (el && el !== stop) {
    if (el instanceof HTMLElement) {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable) return true;
      if (el.scrollWidth > el.clientWidth + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowX)) return true;
    }
    el = el.parentElement;
  }
  return false;
}

/**
 * The phone's home screen, top to bottom: (the header and the index strip above it), a search that adds any NSE equity, ETF or index (and shows which
 * have futures and options) to the open list, with the list's count against its limit; your watchlists as tabs (stored in your paper account) with New list at the
 * end of the strip; and the rows, each with live price and change. A swipe left or right anywhere on the page under the tabs (the rows, their header, the empty
 * space under a short list) goes to the next or the previous list, and the whole area follows the finger; the tabs do the same, and are the way for a keyboard or a
 * screen reader. Edit moves rows up and down or removes them. Tapping a row opens its sheet.
 */
export default function PhoneWatchlist() {
  const { watchlist, lists, createList, deleteList, addToAnyList, removeFromAnyList, moveInList, resetWatchlist } = useZestoxx();
  const names = useMemo(() => [PRIMARY_LIST, ...lists.map((l) => l.name)], [lists]);
  const [current, setCurrent] = useState(PRIMARY_LIST);
  const active = names.includes(current) ? current : PRIMARY_LIST;
  const symbols = active === PRIMARY_LIST ? watchlist : (lists.find((l) => l.name === active)?.symbols ?? []);
  const quotes = useRowQuotes(symbols, { lastKnown: true });
  const [editing, setEditing] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  // a swipe on the page: the slide the list that follows comes in with, and the tab the finger is carrying the page to (it lights before the finger lets go)
  const [slide, setSlide] = useState<{ name: string; dir: "next" | "prev" } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const tabEls = useRef<Record<string, HTMLButtonElement | null>>({});
  // what a row calls, kept the same function between renders so that a row whose own numbers did not change is not drawn again
  const latest = useRef({ active, moveInList, removeFromAnyList });
  useLayoutEffect(() => {
    latest.current = { active, moveInList, removeFromAnyList };
  });
  const onMove = useCallback((s: string, d: -1 | 1) => latest.current.moveInList(latest.current.active, s, d), []);
  const onRemove = useCallback((s: string) => latest.current.removeFromAnyList(latest.current.active, s), []);
  const rootEl = useRef<HTMLDivElement>(null);
  const pagerEl = useRef<HTMLDivElement>(null);
  const moverEl = useRef<HTMLDivElement>(null);
  const choose = useCallback((n: string, dir?: "next" | "prev") => {
    setCurrent(n);
    setEditing(false);
    setConfirmDelete(false);
    setConfirmReset(false);
    setSlide(dir ? { name: n, dir } : null);
    setPreview(null);
  }, []);
  const go = useCallback((n: string, dir: "next" | "prev") => flushSync(() => choose(n, dir)), [choose]);
  const shown = preview ?? active;
  // the tab of the open list is kept in sight in the strip, however the list was chosen
  useEffect(() => {
    tabEls.current[shown]?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [shown]);
  const swipeable = names.length >= 2 && !editing && !creating && !opened;
  const live = useRef<Live>(null as unknown as Live);
  useLayoutEffect(() => {
    live.current = { names, active, swipeable, go, preview: setPreview };
  }, [names, active, swipeable, go]);
  useSwipePager(pagerEl, moverEl, live);
  const pagerStyle = usePagerHeight(rootEl, pagerEl, moverEl);

  return (
    <div ref={rootEl} className="-mt-3 space-y-2" data-testid="phone-watchlist">
      <h1 className="pointer-events-none absolute h-px w-px text-[13px] opacity-0">Watchlist</h1>
      <AddSearch listName={active} taken={symbols} onAdd={(sym) => addToAnyList(active, sym)} full={symbols.length >= MAX_SYMBOLS_PER_LIST} count={symbols.length} limit={MAX_SYMBOLS_PER_LIST} />

      {/* the lists: a strip 36 px tall that scrolls sideways, with New list at its end; each chip is 28 px and keeps a 44 px tap area */}
      <div data-testid="wl-tabs" className="flex h-[var(--tab-strip)] items-center gap-1.5 overflow-x-auto">
        <div role="tablist" aria-label="Watchlists" className="flex shrink-0 gap-1.5">
          {names.map((n) => (
            <button key={n} ref={(el) => { tabEls.current[n] = el; }} type="button" role="tab" data-compact aria-selected={active === n} data-testid={`wl-tab-${n}`} onClick={() => choose(n)} className={"h-[var(--chip-h)] shrink-0 whitespace-nowrap rounded-full border px-3.5 text-[13px] font-medium " + (shown === n ? "border-primary-600 bg-primary text-on-primary" : "border-slate-200 bg-surface text-slate-600")}>
              {n}
            </button>
          ))}
        </div>
        <button type="button" data-compact onClick={() => (setCreating((v) => !v), setCreateError(null))} aria-expanded={creating} data-testid="wl-new" className="flex h-[var(--chip-h)] shrink-0 items-center gap-1 rounded-full border border-dashed border-primary-300 px-3 text-[13px] font-medium text-primary-700">
          <Plus size={13} aria-hidden /> New list
        </button>
      </div>

      {creating && (
        <form
          data-testid="wl-new-form"
          className="space-y-1.5 rounded-xl border border-slate-200 bg-surface p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const err = createList(newName);
            if (err) return setCreateError(err);
            setCurrent(newName.trim());
            setNewName("");
            setCreating(false);
          }}
        >
          <label htmlFor="wl-name" className="text-[12px] text-slate-500">
            Name of the new list
          </label>
          <div className="flex gap-2">
            <input id="wl-name" data-testid="wl-name" value={newName} maxLength={MAX_LIST_NAME} onChange={(e) => (setNewName(e.target.value), setCreateError(null))} placeholder="e.g. Banks" className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-[14px] outline-none focus:border-primary-400" />
            <button type="submit" data-testid="wl-create" className="min-h-[44px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-on-primary">
              Create
            </button>
          </div>
          {createError && <p role="alert" data-testid="wl-create-error" className="text-[12px] text-rose-500">{createError}</p>}
        </form>
      )}

      {/* the page under the search and the tabs: one area for a swipe, as tall as the screen allows (so the empty space under a short list is in it), and everything in it
          (the controls, the rows) follows the finger together. A drag up or down is still the page's scroll and a pinch is still a zoom (touch-action), and nothing here scrolls sideways. */}
      <div ref={pagerEl} data-testid="wl-pager" style={pagerStyle} className="-mx-3 touch-pan-y touch-pinch-zoom overflow-x-clip">
      <div ref={moverEl} data-testid="wl-pager-mover" className="space-y-2 px-3">
      <div data-testid="wl-controls" className="flex h-[var(--control-row)] items-center justify-end px-1 text-[12px] text-slate-500">
        <span className="flex items-center gap-2">
        {active === PRIMARY_LIST && (
          <button type="button" data-compact data-testid="wl-reset" onClick={() => setConfirmReset((v) => !v)} aria-expanded={confirmReset} className="rounded-md px-2 py-1 text-[13px] font-medium text-primary-700">
            Reset to starter list
          </button>
        )}
        {editing && active !== PRIMARY_LIST && (
          <span className="flex items-center gap-2">
            {confirmDelete ? (
              <>
                <button type="button" data-testid="wl-delete-confirm" onClick={() => (deleteList(active), setCurrent(PRIMARY_LIST), setConfirmDelete(false), setEditing(false))} className="min-h-[44px] rounded-lg bg-down-600 px-3 text-[12.5px] font-semibold text-white">
                  Delete {active}
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="min-h-[44px] rounded-lg border border-slate-200 px-3 text-[12.5px] text-slate-600">
                  Cancel
                </button>
              </>
            ) : (
              <button type="button" data-compact data-testid="wl-delete" onClick={() => setConfirmDelete(true)} className="flex items-center gap-1 rounded-lg px-2 text-[12.5px] text-rose-600">
                <Trash2 size={14} aria-hidden /> Delete this list
              </button>
            )}
          </span>
        )}
        <button type="button" data-compact onClick={() => (setEditing((v) => !v), setConfirmDelete(false))} aria-pressed={editing} data-testid="wl-edit" className={"flex items-center gap-1 rounded-md px-2 py-1 text-[13px] font-medium " + (editing ? "bg-primary-50 text-primary-700" : "text-primary-700")}>
          <Pencil size={13} aria-hidden /> {editing ? "Done" : "Edit"}
        </button>
        </span>
      </div>

      {confirmReset && active === PRIMARY_LIST && (
        <div role="alertdialog" aria-label="Reset to starter list" data-testid="wl-reset-panel" className="space-y-2 rounded-xl border border-slate-200 bg-surface p-3">
          <p className="text-[13px] leading-snug text-slate-700">
            Replace {PRIMARY_LIST} with the starter list ({STARTER_WATCHLIST_NAMES})? Your other lists are not changed.
          </p>
          <div className="flex gap-2">
            <button type="button" data-testid="wl-reset-confirm" onClick={() => (resetWatchlist(), setConfirmReset(false), setEditing(false))} className="min-h-[44px] flex-1 rounded-lg bg-primary px-3 text-[13px] font-semibold text-on-primary">
              Reset
            </button>
            <button type="button" data-testid="wl-reset-cancel" onClick={() => setConfirmReset(false)} className="min-h-[44px] flex-1 rounded-lg border border-slate-200 px-3 text-[13px] font-medium text-slate-700">
              Cancel
            </button>
          </div>
        </div>
      )}

      <div data-testid="wl-list-area" className="-mx-3">
      <div key={active} data-testid="wl-slide" data-slide={slide && slide.name === active ? slide.dir : undefined}>
      {symbols.length === 0 ? (
        <p data-testid="wl-empty" className="mx-3 rounded-xl border border-dashed border-slate-300 bg-surface px-4 py-8 text-center text-[13px] text-slate-500">
          Nothing here yet. Search above for a stock, ETF or index and tap it to add it to {active}.
        </p>
      ) : (
        <ul className="border-y border-slate-200 bg-surface" data-testid="wl-rows">
          {symbols.map((s, i) => {
            const q = quotes[s];
            return <WatchRow key={s} s={s} last={i === symbols.length - 1} first={i === 0} editing={editing} active={active} name={q.name} type={q.type} price={q.price} changePct={q.changePct} asOf={q.asOf} stamp={q.stamp} onOpen={setOpened} onMove={onMove} onRemove={onRemove} />;
          })}
        </ul>
      )}
      </div>
      </div>
      </div>
      </div>

      {opened && quotes[opened] && <SymbolSheet symbol={opened} quote={quotes[opened]} onClose={() => setOpened(null)} />}
    </div>
  );
}

interface WatchRowProps {
  s: string;
  first: boolean;
  last: boolean;
  editing: boolean;
  active: string;
  name: string;
  type: AssetType;
  price: number | null;
  changePct: number | null;
  asOf: number | null;
  stamp: string | null;
  onOpen: (s: string) => void;
  onMove: (s: string, d: -1 | 1) => void;
  onRemove: (s: string) => void;
}

/** One row. Memoised: a price tick draws only the rows whose own price, change or label moved (the handlers it is given are the same functions every time). */
const WatchRow = React.memo(function WatchRow({ s, first, last, editing, active, name, type, price, changePct, asOf, stamp, onOpen, onMove, onRemove }: WatchRowProps) {
  const pts = changePoints(price, changePct);
  return (
    <li data-testid={`wl-row-${s}`} className="flex items-center border-b border-slate-200 last:border-b-0">
      <button type="button" onClick={() => !editing && onOpen(s)} data-testid={`wl-open-${s}`} disabled={editing} aria-label={`${s.replace(/^IDX /, "")}, ${name}`} className="flex min-h-[var(--row-min)] min-w-0 flex-1 items-center justify-between gap-3 px-4 text-left disabled:cursor-default">
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-normal leading-tight text-slate-900">{s.replace(/^IDX /, "")}</span>
          <span data-testid={`wl-exch-${s}`} className="mt-1 block truncate text-[12px] leading-tight text-slate-500">{exchangeOf(type, name)}</span>
        </span>
        <span className="shrink-0 text-right">
          <span data-testid={`wl-price-${s}`} data-stale={asOf != null ? "" : undefined} className={"block font-mono text-[13px] font-normal leading-tight " + (asOf != null ? "text-slate-500" : tone(changePct))}>
            {price == null ? "--" : fmtFor(s, price, type)}
          </span>
          <span data-testid={`wl-chg-${s}`} className={"mt-1 block font-mono leading-tight " + (asOf != null ? "text-[12px] text-slate-500" : "text-[12px] " + tone(changePct))}>
            {stamp != null ? stamp : changePct == null || pts == null ? "--" : `${fmtSigned(pts, 2)} (${fmtSigned(changePct, 2, "%")})`}
          </span>
        </span>
      </button>
      {editing && (
        <span className="flex shrink-0 items-center">
          <button type="button" aria-label={`Move ${s} up`} disabled={first} onClick={() => onMove(s, -1)} data-testid={`wl-up-${s}`} className="flex h-11 w-11 items-center justify-center text-slate-600 disabled:opacity-30">
            <ArrowUp size={17} aria-hidden />
          </button>
          <button type="button" aria-label={`Move ${s} down`} disabled={last} onClick={() => onMove(s, 1)} data-testid={`wl-down-${s}`} className="flex h-11 w-11 items-center justify-center text-slate-600 disabled:opacity-30">
            <ArrowDown size={17} aria-hidden />
          </button>
          <button type="button" aria-label={`Remove ${s} from ${active}`} onClick={() => onRemove(s)} data-testid={`wl-remove-${s}`} className="flex h-11 w-11 items-center justify-center text-rose-500">
            <X size={18} aria-hidden />
          </button>
        </span>
      )}
    </li>
  );
});

/**
 * The page's swipe, with the page following the finger. A horizontal drag that starts under the search and the tabs moves `mover` with transform only (nothing is
 * laid out again); let go past SWIPE_MIN with a list that way and the area slides off, the next list slides in from the other side; otherwise (or with no list that
 * way) it springs back. A vertical start is left to the page's scroll; a touch that starts within EDGE px of the screen's edge, on a field, or on something that scrolls
 * sideways is not ours; a second finger (a pinch) lets go. Reduced motion: no following, no slide: the list just changes.
 */
function useSwipePager(pagerEl: React.RefObject<HTMLDivElement | null>, moverEl: React.RefObject<HTMLDivElement | null>, live: React.RefObject<Live>) {
  useEffect(() => {
    const pager = pagerEl.current;
    const mover = moverEl.current;
    if (!pager || !mover) return;
    type G = { x: number; y: number; mode: "wait" | "h" | "v"; to: string | null; dir: "next" | "prev" };
    let g: G | null = null;
    let busy = false;
    let timer: number | null = null;
    let finish: (() => void) | null = null; // what the slide in progress does when it is over
    const move = (px: number | null, ms: number) => {
      mover.style.transition = ms ? `transform ${ms}ms ease-out` : "none";
      mover.style.transform = px == null ? "" : `translate3d(${px}px,0,0)`;
    };
    const rest = () => {
      mover.style.transition = "";
      mover.style.transform = "";
      mover.style.willChange = "";
      busy = false;
    };
    const after = (ms: number, fn: () => void) => {
      if (timer != null) window.clearTimeout(timer);
      finish = fn;
      timer = window.setTimeout(() => ((timer = null), (finish = null), fn()), ms);
    };
    /** a finger comes down while the page is still settling (a quick second swipe): the slide is finished on the spot, so no swipe is lost */
    const settleNow = () => {
      while (finish) {
        if (timer != null) window.clearTimeout(timer);
        timer = null;
        const f = finish;
        finish = null;
        f();
      }
    };
    const neighbour = (dx: number) => {
      const { names, active } = live.current;
      const i = names.indexOf(active) + (dx < 0 ? 1 : -1);
      return i >= 0 && i < names.length ? names[i] : null;
    };
    const springBack = () => {
      live.current.preview(null);
      if (mover.style.transform === "") return rest();
      move(0, SETTLE_MS);
      busy = true;
      after(SETTLE_MS + 30, rest);
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length > 1) {
        // a second finger (a pinch): let go of a swipe that was following the first
        if (g) springBack();
        g = null;
        return;
      }
      g = null;
      if (busy) settleNow();
      if (!live.current.swipeable) return;
      const t = e.touches[0];
      if (t.clientX < EDGE || t.clientX > window.innerWidth - EDGE) return;
      if (ownsTheDrag(e.target, pager)) return;
      g = { x: t.clientX, y: t.clientY, mode: "wait", to: null, dir: "next" };
    };
    const onMove = (e: TouchEvent) => {
      if (!g) return;
      if (e.touches.length > 1) {
        g = null;
        return springBack();
      }
      const t = e.touches[0];
      const dx = t.clientX - g.x;
      const dy = t.clientY - g.y;
      if (g.mode === "wait") {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < LOCK_SLOP) return;
        g.mode = Math.abs(dx) >= Math.abs(dy) * LOCK_RATIO ? "h" : "v";
        if (g.mode === "h") mover.style.willChange = "transform";
      }
      if (g.mode !== "h") return;
      const to = neighbour(dx);
      g.to = to;
      g.dir = dx < 0 ? "next" : "prev";
      const past = to != null && Math.abs(dx) >= SWIPE_MIN && Math.abs(dx) >= Math.abs(dy) * SWIPE_RATIO;
      live.current.preview(past ? to : null);
      if (!reducedMotion()) move(to ? dx : dx * RUBBER, 0);
    };
    const onEnd = (e: TouchEvent) => {
      const s = g;
      g = null;
      if (!s || s.mode !== "h") return;
      const t = e.changedTouches[0];
      const dx = t.clientX - s.x;
      const dy = t.clientY - s.y;
      const to = neighbour(dx);
      const dir = dx < 0 ? "next" : "prev";
      if (!to || Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * SWIPE_RATIO) return springBack();
      if (reducedMotion()) {
        live.current.go(to, dir);
        return rest();
      }
      // the area slides off the way the finger went, then the next list comes in from the other side
      const w = pager.clientWidth;
      const out = dx < 0 ? -w : w;
      live.current.preview(to);
      busy = true;
      move(out, SETTLE_MS);
      after(SETTLE_MS + 30, () => {
        live.current.go(to, dir);
        move(-out, 0);
        void mover.offsetWidth; // (the jump to the far side is laid down before it moves)
        move(0, SETTLE_MS);
        after(SETTLE_MS + 30, rest);
      });
    };
    const onCancel = () => {
      g = null;
      springBack();
    };
    pager.addEventListener("touchstart", onStart, { passive: true });
    pager.addEventListener("touchmove", onMove, { passive: true });
    pager.addEventListener("touchend", onEnd, { passive: true });
    pager.addEventListener("touchcancel", onCancel, { passive: true });
    return () => {
      pager.removeEventListener("touchstart", onStart);
      pager.removeEventListener("touchmove", onMove);
      pager.removeEventListener("touchend", onEnd);
      pager.removeEventListener("touchcancel", onCancel);
      if (timer != null) window.clearTimeout(timer);
      rest();
    };
  }, [pagerEl, moverEl, live]);
}

/**
 * The swipe area reaches down to the bottom of the screen even when the list is short, so the empty space under it is part of it. The page keeps its own room for the bar at the
 * bottom of its scroll (its bottom padding); the area takes that room too, with a negative margin of the same size, so a short list still makes a page that does not scroll. When the
 * list is long enough to scroll the area is just as tall as the list. Worked out again when the page, anything above the area, or the list changes size.
 */
function usePagerHeight(rootEl: React.RefObject<HTMLDivElement | null>, pagerEl: React.RefObject<HTMLDivElement | null>, moverEl: React.RefObject<HTMLDivElement | null>): React.CSSProperties | undefined {
  const [fit, setFit] = useState<{ min: number; bleed: number } | null>(null);
  useEffect(() => {
    const root = rootEl.current;
    const pager = pagerEl.current;
    const mover = moverEl.current;
    const host = root?.closest<HTMLElement>('[data-testid="app-content"]');
    if (!root || !pager || !mover || !host) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const top = pager.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop;
      const room = host.clientHeight - top;
      const bleed = parseFloat(getComputedStyle(host).paddingBottom || "0");
      const next = room > 0 && mover.offsetHeight <= room ? { min: Math.round(room), bleed: Math.round(bleed) } : null;
      setFit((was) => (was?.min === next?.min && was?.bleed === next?.bleed ? was : next));
    };
    const later = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    later();
    const ro = new ResizeObserver(later);
    const watch = () => {
      ro.disconnect();
      ro.observe(host);
      ro.observe(mover);
      for (const c of Array.from(host.children)) ro.observe(c);
    };
    watch();
    // (a notice that comes or goes above the list moves it without resizing it)
    const mo = new MutationObserver(() => (watch(), later()));
    mo.observe(host, { childList: true });
    window.addEventListener("resize", later);
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", later);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [rootEl, pagerEl, moverEl]);
  return fit ? { minHeight: fit.min, marginBottom: -fit.bleed } : undefined;
}

/** The search field: type a name or symbol, and tap a result to add it to the open list. */
function AddSearch({ listName, taken, onAdd, full, count, limit }: { listName: string; taken: string[]; onAdd: (symbol: string) => string | null; full: boolean; count: number; limit: number }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [more, setMore] = useState(false); // there are results beyond the ones shown
  const [expanded, setExpanded] = useState(false); // "Show more" was tapped: up to 100 results
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    const term = q.trim();
    if (!term) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/watchlist-search?q=${encodeURIComponent(term)}${expanded ? "&limit=100" : ""}`);
        const data = r.ok ? await r.json() : { results: [] };
        if (!cancelled) {
          setResults(data.results ?? []);
          setMore(!!data.more);
        }
      } catch {
        if (!cancelled) {
          setResults([]);
          setMore(false);
        }
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, expanded]);

  const shown = q.trim() ? results : [];
  return (
    <div className="relative" data-testid="wl-search">
      <div className="flex h-[var(--search-h)] items-center gap-2 rounded-lg border border-slate-200 bg-surface px-3">
        <Search size={16} className="shrink-0 text-slate-400" aria-hidden />
        <input aria-label="Search stocks, ETFs and indices to add" data-testid="wl-search-input" value={q} onChange={(e) => (setQ(e.target.value), setExpanded(false), setMessage(null))} placeholder="Search stocks, ETFs, indices…" autoCapitalize="off" autoCorrect="off" spellCheck={false} className="min-h-[44px] w-full bg-transparent text-[14px] text-slate-900 placeholder-slate-400 outline-none" />
        {/* the list's count against its limit: the app's own cap on a list's symbols (MAX_SYMBOLS_PER_LIST) */}
        <span data-testid="wl-count" aria-label={`${count} of ${limit} symbols in ${listName}`} className="shrink-0 font-mono text-[12px] text-slate-500">
          {count}/{limit}
        </span>
        {q && (
          <button type="button" aria-label="Clear search" onClick={() => (setQ(""), setResults([]))} data-compact className="flex h-8 w-8 shrink-0 items-center justify-center text-slate-400">
            <X size={16} aria-hidden />
          </button>
        )}
      </div>
      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} data-testid="wl-search-message" className={"mt-1 px-1 text-[12px] " + (message.kind === "error" ? "text-rose-500" : "text-emerald-600")}>
          {message.text}
        </p>
      )}
      {shown.length > 0 && (
        <ul data-testid="wl-results" className="absolute left-1/2 top-full z-40 mt-2 max-h-[60dvh] w-screen -translate-x-1/2 overflow-y-auto border-y border-slate-200 bg-surface shadow-md">
          {shown.map((r) => {
            const have = taken.includes(r.symbol);
            return (
              <li key={r.symbol}>
                <button
                  type="button"
                  disabled={have || full}
                  data-testid={`wl-result-${r.symbol}`}
                  onClick={() => {
                    const err = onAdd(r.symbol);
                    setMessage(err ? { kind: "error", text: err } : { kind: "ok", text: `${r.symbol.replace(/^IDX /, "")} added to ${listName}.` });
                    if (!err) {
                      setQ("");
                      setResults([]);
                    }
                  }}
                  className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3 text-left disabled:opacity-50"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[13.5px] font-semibold text-slate-900">{r.symbol.replace(/^IDX /, "")}</span>
                    <span className="block truncate text-[11.5px] text-slate-400">{r.name}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {r.kind !== "equity" && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-500">{r.kind === "etf" ? "ETF" : "Index"}</span>}
                    {r.fno && <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-on-accent">F&amp;O</span>}
                    <span className="text-[12px] font-semibold text-primary-600">{have ? "Added" : "Add"}</span>
                  </span>
                </button>
              </li>
            );
          })}
          {more && !expanded && (
            <li>
              <button type="button" data-testid="wl-show-more" onClick={() => setExpanded(true)} className="flex min-h-[48px] w-full items-center justify-center text-[13px] font-semibold text-primary-600">
                Show more
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

