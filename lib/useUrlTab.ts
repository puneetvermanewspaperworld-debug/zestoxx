"use client";

import { useCallback, useState } from "react";
import { useSearchParams } from "next/navigation";

/**
 * A page's open tab, kept in the address (?tab=positions) so that a reload, the browser's Back, and a link that is shared or bookmarked all open the same tab. The page holds the tab
 * itself (so it changes at once) and writes it to the address in place (no new history entry, so Back still leaves the page in one step; any other parameter is kept). When the
 * address changes under the page (a link from another screen that names a tab, or Back), the tab follows it. A missing or unknown tab is the fallback.
 */
export function useUrlTab<T extends string>(allowed: readonly T[], fallback: T): [T, (tab: T) => void] {
  const named = useSearchParams().get("tab");
  const fromUrl = allowed.find((t) => t === named) ?? fallback;
  const [tab, setTab] = useState<T>(fromUrl);
  const [seen, setSeen] = useState(named);
  if (named !== seen) {
    // the address named a different tab than it did (a link, or Back): follow it
    setSeen(named);
    setTab(fromUrl);
  }
  const choose = useCallback((next: T) => {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState(window.history.state, "", url);
  }, []);
  return [tab, choose];
}
