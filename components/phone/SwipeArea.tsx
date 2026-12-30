"use client";

import React, { useCallback, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { useSwipePager, usePagerHeight, type Live } from "./useSwipePager";

/**
 * The area under a page's tab strip, swipeable sideways to the next or the previous tab: the same swipe as the Watchlist page's (see useSwipePager), so it follows the finger,
 * leaves the page's own vertical scroll alone, leaves a touch that starts in the screen's edge, on a field or on something that scrolls sideways to that, and does not follow
 * the finger when the device asks for reduced motion. The tab strip itself stays the way to change tab by tap, keyboard or screen reader.
 */
export default function SwipeArea<T extends string>({ tabs, active, onGo, onPreview, swipeable = true, testId, children }: { tabs: readonly T[]; active: T; onGo: (tab: T) => void; onPreview?: (tab: T | null) => void; swipeable?: boolean; testId?: string; children: React.ReactNode }) {
  const rootEl = useRef<HTMLDivElement>(null);
  const pagerEl = useRef<HTMLDivElement>(null);
  const moverEl = useRef<HTMLDivElement>(null);
  const go = useCallback((name: string) => flushSync(() => (onGo(name as T), onPreview?.(null))), [onGo, onPreview]);
  const live = useRef<Live>(null as unknown as Live);
  useLayoutEffect(() => {
    live.current = { names: [...tabs], active, swipeable, go, preview: (n) => onPreview?.(n as T | null) };
  }, [tabs, active, swipeable, go, onPreview]);
  useSwipePager(pagerEl, moverEl, live);
  const pagerStyle = usePagerHeight(rootEl, pagerEl, moverEl);
  return (
    <div ref={rootEl} data-testid={testId}>
      <div ref={pagerEl} data-testid={testId ? `${testId}-pager` : undefined} style={pagerStyle} className="-mx-3 touch-pan-y touch-pinch-zoom overflow-x-clip">
        <div ref={moverEl} className="px-3">
          {children}
        </div>
      </div>
    </div>
  );
}
