/**
 * The order of the Portfolio's rows. One sort at a time, kept on this device: tap a choice to use it, tap the same choice again to flip
 * ascending and descending, "Clear" goes back to the A to Z order the page starts with. A pure module (no React) so the rules are tested.
 */

export type SortKey = "name" | "chg" | "ltp" | "pnl" | "pnlpct" | "invested";
export type SortDir = "asc" | "desc";
export interface SortState {
  key: SortKey;
  dir: SortDir;
}

export const PF_SORT_KEY = "zestoxx:portfolio-sort:v1";

/** The six choices, in the order the Sort sheet lists them. */
export const SORT_CHOICES: { key: SortKey; label: string }[] = [
  { key: "name", label: "A to Z" },
  { key: "chg", label: "Day change %" },
  { key: "ltp", label: "Last price" },
  { key: "pnl", label: "Profit and loss ₹" },
  { key: "pnlpct", label: "Profit and loss %" },
  { key: "invested", label: "Invested" },
];

/** A name starts A to Z; a number starts with the biggest. */
export const firstDir = (key: SortKey): SortDir => (key === "name" ? "asc" : "desc");

/** Tap a choice: a new one starts in its own first direction; the one in use flips. */
export function nextSort(current: SortState | null, key: SortKey): SortState {
  if (current && current.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { key, dir: firstDir(key) };
}

/** What the page uses when nothing is chosen. */
export const DEFAULT_SORT: SortState = { key: "name", dir: "asc" };

/** What was saved on this device, or null (nothing saved, or something that is not a sort). */
export function readSort(raw: unknown): SortState | null {
  if (typeof raw !== "string") return null;
  try {
    const v = JSON.parse(raw) as Partial<SortState> | null;
    if (!v || typeof v !== "object") return null;
    if (!SORT_CHOICES.some((c) => c.key === v.key)) return null;
    if (v.dir !== "asc" && v.dir !== "desc") return null;
    return { key: v.key as SortKey, dir: v.dir };
  } catch {
    return null;
  }
}

export interface SortableRow {
  name: string;
  /** the day's change in per cent, or null when there is no previous close to measure it from */
  chg: number | null;
  ltp: number;
  pnl: number;
  /** profit and loss over what it cost, or null when nothing was invested */
  pnlpct: number | null;
  invested: number;
}

/** The rows in the chosen order. A row with no value for the chosen number goes last, whichever way it is sorted. Equal values keep A to Z. */
export function sortRows<T extends SortableRow>(rows: T[], sort: SortState | null): T[] {
  const s = sort ?? DEFAULT_SORT;
  const byName = (a: T, b: T) => a.name.localeCompare(b.name);
  const out = [...rows];
  out.sort((a, b) => {
    if (s.key === "name") return s.dir === "asc" ? byName(a, b) : byName(b, a);
    const x = a[s.key];
    const y = b[s.key];
    if (x == null && y == null) return byName(a, b);
    if (x == null) return 1;
    if (y == null) return -1;
    if (x === y) return byName(a, b);
    return s.dir === "asc" ? x - y : y - x;
  });
  return out;
}

/** "Sorted by Profit and loss ₹, high to low" for a screen reader and the sheet. */
export function describeSort(sort: SortState | null): string {
  const s = sort ?? DEFAULT_SORT;
  const label = SORT_CHOICES.find((c) => c.key === s.key)!.label;
  const word = s.key === "name" ? (s.dir === "asc" ? "A to Z" : "Z to A") : s.dir === "desc" ? "high to low" : "low to high";
  return s.key === "name" ? `Sorted ${word}` : `Sorted by ${label}, ${word}`;
}
