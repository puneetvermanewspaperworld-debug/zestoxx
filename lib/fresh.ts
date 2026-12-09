/**
 * A cache with a hard maximum age. An entry older than `ttlMs` is never served: the caller waits for a fresh load (and callers who arrive while
 * that load is under way share it). A load that fails is forgotten, so the next caller tries again; nothing old is served in its place.
 *
 * This is the opposite of Next's `fetch(..., { next: { revalidate } })`, which serves an entry of any age to the first request after a quiet
 * spell and refreshes it in the background: after a few minutes without a visitor that first answer is minutes old.
 *
 * It lives in one server instance's memory. The CDN shares an answer between visitors for what is left of its age (see `cacheControlFor`).
 */
interface Entry {
  /** when the load that produced the value began: the value is at least this fresh */
  at: number;
  value: Promise<unknown>;
}
const memo = new Map<string, Entry>();

/** The shortest time between two forced reloads of the same key: a visitor cannot make the server call the feed faster than this. */
export const FORCE_MIN_AGE_MS = 5_000;

export interface Fresh<T> {
  value: T;
  /** when the load began (ms since the epoch): how old the answer is */
  at: number;
}

export async function freshMemo<T>(key: string, ttlMs: number, load: () => Promise<T>, opts: { force?: boolean; forceAfterMs?: number } = {}): Promise<Fresh<T>> {
  const now = Date.now();
  const hit = memo.get(key);
  // `force` skips a still-valid entry, but only one older than `forceAfterMs` (FORCE_MIN_AGE_MS unless said otherwise)
  if (hit && now - hit.at < ttlMs && !(opts.force && now - hit.at >= (opts.forceAfterMs ?? FORCE_MIN_AGE_MS))) {
    return { value: (await hit.value) as T, at: hit.at };
  }
  const value = load();
  const entry: Entry = { at: now, value };
  memo.set(key, entry);
  value.catch(() => {
    if (memo.get(key) === entry) memo.delete(key);
  });
  return { value: await value, at: now };
}

/** Same as `freshMemo`, for a caller that wants only the value. */
export const memoized = <T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> => freshMemo(key, ttlMs, load).then((r) => r.value);

/** Forget everything (tests). */
export const clearFresh = (): void => memo.clear();

/**
 * The CDN header for an answer made at `at`: it may be shared for what is left of `ttlMs`, and not a second longer, with no stale-while-revalidate,
 * so what a visitor gets is never older than `ttlMs` however many layers it passed through.
 */
export function cacheControlFor(at: number, ttlMs: number, now: number = Date.now()): string {
  const left = Math.floor((at + ttlMs - now) / 1000);
  return left >= 1 ? `public, s-maxage=${left}` : "no-store";
}
