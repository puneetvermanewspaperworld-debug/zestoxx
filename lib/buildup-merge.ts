import type { MinuteBar } from "./buildup-window";

/**
 * Folding a fresh read of a contract's minute bars into the bars already held for the session, so a live refresh need not start from nothing.
 *
 * Upstox's intraday candle call answers the whole day for one contract (it takes no start time), so what is saved is not the size of the answer but
 * the number of contracts asked about. What is taken from an answer is its tail only: every bar from `OVERLAP` minutes before the last held bar on
 * (the last held bar may still have been forming when it was read, so it is taken again). Older held bars are never touched, and a held bar is never
 * dropped because the newer read lacks that minute.
 *
 *   - a repeated minute: the newer read replaces the held one (the forming bar's close, volume and open interest moved);
 *   - a gap (a minute in which the contract did not trade has no bar): it stays a gap, no bar is made up for it;
 *   - a new session (the newer read is of another day): the held bars are dropped, they belong to a day that is over;
 *   - nothing held: the whole read is taken.
 * `held` and `incoming` are sorted oldest first; so is the result. Neither argument is changed.
 */
export const MERGE_OVERLAP_MIN = 2;

export function mergeBars(held: MinuteBar[] | undefined, incoming: MinuteBar[], overlap: number = MERGE_OVERLAP_MIN): MinuteBar[] {
  if (incoming.length === 0) return held ?? [];
  if (!held || held.length === 0) return incoming;
  // another day: the held bars are of a session that has ended
  if (held[held.length - 1].date !== incoming[incoming.length - 1].date) return incoming;
  const cut = held[held.length - 1].m - Math.max(0, overlap);
  const byMinute = new Map(held.map((b) => [b.m, b] as const));
  for (const b of incoming) if (b.m >= cut) byMinute.set(b.m, b);
  return [...byMinute.values()].sort((a, b) => a.m - b.m);
}
