import { BudgetUsedError, cacheControlShort, type Fresh } from "./fresh";
import { QUOTE_ONLY_KEYS, UPSTOX_KEYS, fetchQuotesBatch, type Quote, type RawQuote } from "./upstox";
import { pathCallCounts, type BudgetCount } from "./upstox-budget";

/**
 * One shared read of Upstox's last-traded prices for everything the app prices on screen: the twelve symbols it charts, any NSE equity, ETF or index
 * in a watchlist, and the symbol on the Trade page. Server-only.
 *
 * Why it exists. Each price route used to keep an answer of its own for its own set of symbols (10 or 15 s), so a price was up to 15 s old and every
 * different list was a call of its own. Here the answer is kept per instrument, and a refresh reads the UNION of what has been asked for lately in
 * one batched call (500 keys to a call, the most Upstox takes), however many people and lists asked.
 *
 *   - Hard maximum age. A price older than `PRICE_MAX_AGE_MS` (3 s) is never served. The first request after a quiet spell waits for a read that
 *     starts after it arrived; it does not get an old entry. Requests that come in while a read is under way share it.
 *   - One call per refresh. A refresh is one call to Upstox while the instruments asked for lately fit in 500 keys. More than that need more calls, and
 *     then the maximum age grows in step (3 s for each 500 keys), so the calls per minute stay where they were and the price says how old it is.
 *   - Counted. Every call is counted in the "ltp" family of lib/upstox-budget.ts (the limits are Upstox's, per API) and again under the path "prices",
 *     so this path's own calls per minute and per 30 minutes can be read (`priceStats`). The call budget and the shared 429 pause apply as they did:
 *     a call is refused when the budget is nearly used, and not made while the pause lasts.
 *   - Nothing is made up. An instrument Upstox has no recent trade for has no price here (null); one that was never read has none either.
 *     When the call budget is nearly used a caller that can show a time is given what is held, with the time it was really read, and never newer.
 *
 * The cache lives in one server instance's memory, like `freshMemo`. The CDN shares an answer between visitors for what is left of its age (3 s at most),
 * so what a visitor gets is never older than the maximum age however many layers it passed through (see `priceCacheControl`).
 */

/** The longest a price may be held and still served, for a refresh that is one call. */
export const PRICE_MAX_AGE_MS = 3_000;
/** Upstox's ceiling on instrument keys in one market-quote call. */
export const PRICE_CALL_KEYS = 500;
/** An instrument counts as wanted for this long after someone asked for it, and goes into every refresh meanwhile. */
export const ACTIVE_FOR_MS = 30_000;
/** The most instruments one refresh reads (five calls); the ones asked for most recently come first. */
export const MAX_ACTIVE_KEYS = 2_500;
/** A price this old is dropped from memory (it is only kept to be shown, with its time, when the call budget is nearly used). */
export const HELD_KEEP_MS = 10 * 60_000;
/** The name this path's calls are counted under. */
export const PRICE_PATH = "prices";

/**
 * The shortest time between the starts of two reads. A request for an instrument nobody has asked about lately needs a read of its own, so a stream of new
 * lists (a cold instance, a hundred people opening a hundred different lists) would be a stream of calls; with this gap they wait up to a second and share
 * one call instead, which keeps the path to 60 calls a minute at the very worst (and 20 when the same lists are being polled, as they are in practice).
 * `sleep` is replaceable so that the tests can move a clock by hand.
 */
export const priceTiming = {
  minReadGapMs: 1_000,
  sleep: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
};

interface Held {
  /** when the call that read it began: the price is at least this fresh */
  at: number;
  /** null: Upstox sent nothing for the instrument. One it sent with a last price of 0 has no recent trade (its previous close may still be known): check `ltp > 0` before showing a price. */
  quote: RawQuote | null;
}

const held = new Map<string, Held>();
/** instrument key -> when someone last asked for it */
const asked = new Map<string, number>();
let flight: Promise<void> | null = null;
let lastReadAt = -Infinity;

const callsFor = (keys: number): number => Math.max(1, Math.ceil(keys / PRICE_CALL_KEYS));

function activeCount(now: number): number {
  let n = 0;
  for (const t of asked.values()) if (now - t < ACTIVE_FOR_MS) n++;
  return Math.min(n, MAX_ACTIVE_KEYS);
}

/** How old a price may be when this many instruments are being read: 3 s for each call the refresh takes. */
export const priceMaxAgeMs = (activeKeys: number): number => PRICE_MAX_AGE_MS * callsFor(activeKeys);

function unionKeys(now: number, needed: string[]): string[] {
  const out = new Set<string>(needed);
  const recent = [...asked].filter(([, t]) => now - t < ACTIVE_FOR_MS).sort((a, b) => b[1] - a[1]);
  for (const [k] of recent) {
    if (out.size >= MAX_ACTIVE_KEYS) break;
    out.add(k);
  }
  for (const [k, t] of asked) if (now - t >= ACTIVE_FOR_MS) asked.delete(k);
  return [...out];
}

function startRefresh(token: string, needed: string[]): Promise<void> {
  const startedAt = Date.now();
  const readBefore = lastReadAt;
  lastReadAt = startedAt;
  const keys = unionKeys(startedAt, needed);
  const run = (async () => {
    try {
      const got = await fetchQuotesBatch(token, keys, PRICE_PATH);
      for (const k of keys) {
        const q = got.get(k);
        held.set(k, { at: startedAt, quote: q ?? null });
      }
      const now = Date.now();
      for (const [k, h] of held) if (now - h.at >= HELD_KEEP_MS) held.delete(k);
    } catch (err) {
      lastReadAt = readBefore; // a read that failed (a 429 and its pause, the feed down) does not hold the next one back: the pause and the budget do that
      throw err;
    } finally {
      flight = null;
    }
  })();
  flight = run;
  return run;
}

export interface Priced {
  /** what is held for each instrument asked for (one that is missing was not read) */
  quotes: Map<string, Held>;
  /** true when the call budget is nearly used and these are older than the maximum age: they carry the time they were really read */
  stale: boolean;
  /** the hard maximum age in force for this answer */
  maxAgeMs: number;
}

/**
 * The last prices of these instrument keys, none older than the maximum age. Waits for a read when any is older (or was never read). Rejects when the
 * read fails (a 429 and its pause, the feed down); with `allowStale`, a nearly-used call budget gives what is held, marked `stale`, instead.
 */
export async function pricesFor(token: string, keys: string[], opts: { allowStale?: boolean } = {}): Promise<Priced> {
  const want = [...new Set(keys)];
  const t0 = Date.now();
  for (const k of want) asked.set(k, t0);
  const collect = (stale: boolean): Priced => {
    const now = Date.now();
    const maxAgeMs = priceMaxAgeMs(activeCount(now));
    const quotes = new Map<string, Held>();
    for (const k of want) {
      const h = held.get(k);
      if (h && (stale || now - h.at < maxAgeMs)) quotes.set(k, h);
    }
    return { quotes, stale, maxAgeMs };
  };
  try {
    // a read already under way may not include these instruments (it was planned before they were asked for): look again when it ends, and start one
    // that does (after the gap above). Eight rounds are far more than that takes
    for (let round = 0; round < 8; round++) {
      const now = Date.now();
      const max = priceMaxAgeMs(activeCount(now));
      if (want.every((k) => { const h = held.get(k); return !!h && now - h.at < max; })) break;
      if (flight) {
        await flight;
        continue;
      }
      const wait = lastReadAt + priceTiming.minReadGapMs - now;
      if (wait > 0) {
        await priceTiming.sleep(wait); // a read began a moment ago: let the instruments that are waiting gather, and read them together
        continue;
      }
      await startRefresh(token, want);
    }
  } catch (err) {
    if (err instanceof BudgetUsedError && opts.allowStale) return collect(true);
    throw err;
  }
  return collect(false);
}

/** The CDN header for an answer whose oldest price was read at `at`: shared for 3 s at most, and never past what is left of its maximum age. */
export const priceCacheControl = (at: number, maxAgeMs: number, now: number = Date.now()): string => cacheControlShort(at, maxAgeMs, now);

/* ---------------------------------------------------- the twelve the app charts ---- */

const FIXED: Record<string, string> = { ...UPSTOX_KEYS, ...QUOTE_ONLY_KEYS };

/**
 * Last price and previous close of the symbols the app charts (and the indices that ride along: India VIX), with the time of the oldest of them.
 * Rejects when the call budget is nearly used: this answer has no place for a time per price, so nothing is shown rather than an old price.
 */
export async function fixedQuotesAt(token: string): Promise<Fresh<Record<string, Quote>> & { maxAgeMs: number }> {
  const syms = Object.keys(FIXED);
  const r = await pricesFor(token, syms.map((s) => FIXED[s]));
  const value: Record<string, Quote> = {};
  let at = Infinity;
  for (const s of syms) {
    const h = r.quotes.get(FIXED[s]);
    if (!h?.quote || h.quote.ltp <= 0) continue;
    value[s] = { price: h.quote.ltp, prevClose: h.quote.cp > 0 ? h.quote.cp : 0, at: h.at };
    at = Math.min(at, h.at);
  }
  return { value, at: Number.isFinite(at) ? at : Date.now(), maxAgeMs: r.maxAgeMs };
}

export async function fetchUpstoxQuotes(token: string): Promise<Record<string, Quote>> {
  return (await fixedQuotesAt(token)).value;
}

/* ---------------------------------------------------------------- the counter ---- */

export interface PriceStats {
  /** this instance's Upstox calls made for prices, in the last minute and the last 30 minutes (the limits are 500 and 2,000) */
  calls: BudgetCount;
  /** instruments asked for in the last 30 s: what the next refresh reads */
  activeKeys: number;
  /** the hard maximum age at present */
  maxAgeMs: number;
}

export function priceStats(now: number = Date.now()): PriceStats {
  const active = activeCount(now);
  return { calls: pathCallCounts(PRICE_PATH, now), activeKeys: active, maxAgeMs: priceMaxAgeMs(active) };
}

/** Forget everything (tests). */
export function resetPriceCache(): void {
  held.clear();
  asked.clear();
  flight = null;
  lastReadAt = -Infinity;
}
