/**
 * The index strip under the phone's header: which indices or symbols it shows, in what order. The choice lives in this browser's localStorage under one
 * key, and nowhere else: no request, no account, no database (like the alerts that are "This device"). Every read and write is guarded: a browser that
 * refuses storage keeps the choice for this visit in memory, and nothing throws. The pure functions here are tested without a browser; React reads the
 * list through `useIndexStrip` (lib/useIndexStrip.ts).
 */
export const STRIP_KEY = "zestoxx:index-strip:v1";
/** the most symbols the strip holds */
export const MAX_STRIP = 6;
/** what a new device shows, and what "Reset to default" brings back */
export const DEFAULT_STRIP: readonly string[] = Object.freeze(["NIFTY50", "BANKNIFTY"]);
/** the label that says where the choice is kept */
export const STRIP_DEVICE_LABEL = "This device";

/** Short names for the symbols the app prices itself; any other symbol shows its own name ("IDX " dropped). */
const SHORT_NAMES: Readonly<Record<string, string>> = { NIFTY50: "Nifty 50", BANKNIFTY: "Bank Nifty", SENSEX: "Sensex" };
export const stripLabel = (symbol: string): string => SHORT_NAMES[symbol] ?? symbol.replace(/^IDX /, "");

/** The page a tap on a strip cell opens: the symbol's chart, the same page the watchlist sheet's "View chart" opens (an index id has spaces in it, so it is encoded). */
export const stripChartPath = (symbol: string): string => `/app/trade/${encodeURIComponent(symbol)}`;
/** What a screen reader hears for a strip cell's button. */
export const openChartLabel = (symbol: string): string => `Open ${stripLabel(symbol)} chart`;

/** A symbol worth keeping: letters, digits, spaces and a few marks, 1 to 40 characters (a hand-edited or older value never breaks the page). */
const validSymbol = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 40 && /^[A-Za-z0-9 &_.\-]+$/.test(s);

/** What a stored value means: its valid, distinct symbols (at most MAX_STRIP), or the default when it is not a list at all. An empty list is a choice. */
export function parseStrip(raw: string | null): string[] {
  if (raw == null) return [...DEFAULT_STRIP];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [...DEFAULT_STRIP];
    return [...new Set(v.filter(validSymbol))].slice(0, MAX_STRIP);
  } catch {
    return [...DEFAULT_STRIP];
  }
}

export type StripEdit = { ok: true; list: string[] } | { ok: false; reason: string };

/** Add a symbol at the end. Refused, with the reason, when it is already there or the strip is full. */
export function addToStrip(list: readonly string[], symbol: string): StripEdit {
  if (!validSymbol(symbol)) return { ok: false, reason: "That symbol cannot be added." };
  if (list.includes(symbol)) return { ok: false, reason: `${stripLabel(symbol)} is already in the strip.` };
  if (list.length >= MAX_STRIP) return { ok: false, reason: `The strip holds ${MAX_STRIP}. Remove one first.` };
  return { ok: true, list: [...list, symbol] };
}

export const removeFromStrip = (list: readonly string[], symbol: string): string[] => list.filter((s) => s !== symbol);

/** Move a symbol one place up (-1) or down (1); the same list when it is already at that end. */
export function moveInStrip(list: readonly string[], symbol: string, by: -1 | 1): string[] {
  const i = list.indexOf(symbol);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return [...list];
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/**
 * The change in points, from the price and the day's change in per cent (the same two real numbers the watchlist shows): the previous close is
 * price / (1 + pct / 100), and the change is what is left. null when either is missing, so a missing price is "--" and never a made-up figure.
 */
export function changePoints(price: number | null, changePct: number | null): number | null {
  if (price == null || changePct == null || !Number.isFinite(price) || !Number.isFinite(changePct) || changePct <= -100) return null;
  return price - price / (1 + changePct / 100);
}

// ---- the device's copy (the browser only) ----

const listeners = new Set<() => void>();
let cache: string[] | null = null;
let wired = false;
const emit = () => listeners.forEach((l) => l());

/** What is in storage now. */
export function readStrip(): string[] {
  try {
    return parseStrip(window.localStorage.getItem(STRIP_KEY));
  } catch {
    return [...DEFAULT_STRIP];
  }
}

const SERVER: readonly string[] = DEFAULT_STRIP;
/** The strip now: the same array until something changes, so a React hook can compare it. */
export function getStrip(): readonly string[] {
  if (typeof window === "undefined") return SERVER;
  return (cache ??= readStrip());
}
export const getServerStrip = (): readonly string[] => SERVER;

export function subscribeStrip(fn: () => void): () => void {
  listeners.add(fn);
  if (!wired && typeof window !== "undefined") {
    wired = true;
    // another tab of this browser changed it
    window.addEventListener("storage", (e) => {
      if (e.key === STRIP_KEY || e.key === null) {
        cache = null;
        emit();
      }
    });
  }
  return () => listeners.delete(fn);
}

function commit(next: string[]): void {
  cache = next;
  try {
    window.localStorage.setItem(STRIP_KEY, JSON.stringify(next));
  } catch {
    /* storage refused: the choice is kept in memory for this visit */
  }
  emit();
}

/** Add, remove, move or reset the strip of this device. `setStripAdd` returns an error message, or null when it was added. */
export function setStripAdd(symbol: string): string | null {
  const r = addToStrip(getStrip(), symbol);
  if (!r.ok) return r.reason;
  commit(r.list);
  return null;
}
export const setStripRemove = (symbol: string): void => commit(removeFromStrip(getStrip(), symbol));
export const setStripMove = (symbol: string, by: -1 | 1): void => commit(moveInStrip(getStrip(), symbol, by));
export const resetStrip = (): void => commit([...DEFAULT_STRIP]);
