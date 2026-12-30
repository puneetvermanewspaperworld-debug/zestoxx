"use client";

import React, { useEffect, useState } from "react";

/** The swipe between the tabs of a page (the watchlists, Portfolio, Orders): one pager shared by the pages that have one. */

/**
 * The swipe between lists. How far a finger must travel sideways, in px, for a swipe to change the list; how much more sideways than up or down it must be at the
 * end; how much more sideways than up or down it must be at the start for the page to follow the finger (a mostly vertical drag is the page's scroll and is never
 * followed); how far from either edge of the screen a touch must come down (the browser's own back gesture lives in that edge); and how far, of the finger's
 * travel, the page moves when there is no list that way (it gives a little and springs back).
 */
export const SWIPE_MIN = 64;
export const SWIPE_RATIO = 2;
export const LOCK_RATIO = 1.5;
export const LOCK_SLOP = 8;
export const EDGE = 24;
export const RUBBER = 0.25;
export const SETTLE_MS = 150;

/** the list names, the open list and whether a swipe may start, as the page holds them now (the touch handlers read them without being set up again) */
export type Live = { names: string[]; active: string; swipeable: boolean; go: (name: string, dir: "next" | "prev") => void; preview: (name: string | null) => void };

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
 * The page's swipe, with the page following the finger. A horizontal drag that starts under the search and the tabs moves `mover` with transform only (nothing is
 * laid out again); let go past SWIPE_MIN with a list that way and the area slides off, the next list slides in from the other side; otherwise (or with no list that
 * way) it springs back. A vertical start is left to the page's scroll; a touch that starts within EDGE px of the screen's edge, on a field, or on something that scrolls
 * sideways is not ours; a second finger (a pinch) lets go. Reduced motion: no following, no slide: the list just changes.
 */
export function useSwipePager(pagerEl: React.RefObject<HTMLDivElement | null>, moverEl: React.RefObject<HTMLDivElement | null>, live: React.RefObject<Live>) {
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
export function usePagerHeight(rootEl: React.RefObject<HTMLDivElement | null>, pagerEl: React.RefObject<HTMLDivElement | null>, moverEl: React.RefObject<HTMLDivElement | null>): React.CSSProperties | undefined {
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
