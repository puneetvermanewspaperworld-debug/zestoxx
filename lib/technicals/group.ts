import { istDay } from "./pivots";
import type { TEvent } from "./events";

/**
 * The events list, tidied: a run of events of the same kind on bars right next to each other (a rise that closes above the 20-bar high day after day)
 * becomes one row with "and N more" under it, and events older than three months are kept behind a button. Pure; nothing is dropped, only folded.
 */
export interface EventRun {
  /** the newest event of the run: the row that is shown */
  head: TEvent;
  /** the rest of the run, newest first: the events on the bars before the head's, each right next to the one before it */
  more: TEvent[];
}

/** Runs of the same kind on adjacent bars. Kinds are folded one at a time, so two kinds on the same bars do not get in each other's way. Newest run first. */
export function groupRuns(events: readonly TEvent[]): EventRun[] {
  const byKind = new Map<string, TEvent[]>();
  for (const e of events) {
    const list = byKind.get(e.kind);
    if (list) list.push(e);
    else byKind.set(e.kind, [e]);
  }
  const runs: EventRun[] = [];
  for (const list of byKind.values()) {
    const sorted = [...list].sort((a, b) => b.index - a.index);
    let cur: EventRun | null = null;
    for (const e of sorted) {
      const tail: TEvent | undefined = cur ? (cur.more.length ? cur.more[cur.more.length - 1] : cur.head) : undefined;
      if (cur && tail && tail.index - e.index === 1) cur.more.push(e);
      else runs.push((cur = { head: e, more: [] }));
    }
  }
  return runs.sort((a, b) => b.head.index - a.head.index || a.head.id.localeCompare(b.head.id));
}

/** The Indian date three calendar months before `ms` ("2026-08-11" for 11 Nov 2026). A 31st lands on the last day of a shorter month. */
export function threeMonthsBefore(ms: number): string {
  const [y, m, d] = istDay(ms).split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 - 3, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/**
 * The runs split by age: those whose newest event is within three months of the latest bar, and the older ones. A run is kept whole (it goes by its newest
 * event). Counted from the latest bar, not from today, so a symbol last traded long ago still shows its latest events.
 */
export function splitByAge(runs: readonly EventRun[], latestBarMs: number): { recent: EventRun[]; older: EventRun[] } {
  const cutoff = threeMonthsBefore(latestBarMs);
  const recent: EventRun[] = [];
  const older: EventRun[] = [];
  for (const r of runs) (istDay(r.head.t) >= cutoff ? recent : older).push(r);
  return { recent, older };
}

export const runSize = (r: EventRun): number => 1 + r.more.length;
