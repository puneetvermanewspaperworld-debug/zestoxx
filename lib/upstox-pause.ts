/**
 * The pause after Upstox answers 429 ("too many requests"), shared between server instances.
 *
 * One instance's 429 is every instance's: the limit is Upstox's, per user, not per server. Each instance used to remember its own pause only, so the
 * others went on calling and kept the account over the limit (repeated 429s can suspend access). Now the pause is written to a table, and an instance
 * that is not itself paused looks the table up (at most every `LOOKUP_EVERY_MS`, and only for a scope it holds no pause for) before it calls.
 *
 * The table is optional: until it exists (or whenever the database does not answer) every function here works from this instance's memory alone, which
 * is the earlier behaviour. A failed or timed-out lookup or write is not an error. Each of the two answers to its own retry timer: after a failed or
 * timed-out lookup, lookups are left alone for `DB_RETRY_MS`, and likewise writes after a failed or timed-out write, so a failed read does not switch
 * off writes. Neither call waits longer than `pauseTiming.dbTimeoutMs` for the database, so the price routes that ask (and the response to a 429 that
 * records a pause) never wait on a slow one.
 *
 *   CREATE TABLE IF NOT EXISTS "UpstoxPause" ("scope" TEXT PRIMARY KEY, "until" TIMESTAMPTZ NOT NULL, "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now());
 *
 * `scope` names the API that said 429 ("ltp", "candles-minute", ...), as the limits are per API.
 */
export interface PauseStore {
  /** the end of the shared pause for `scope` (ms since the epoch), or null when there is none */
  read(scope: string): Promise<number | null>;
  /** record a pause for `scope` until `untilMs`; never shortens a longer one already recorded */
  write(scope: string, untilMs: number): Promise<void>;
}

export const LOOKUP_EVERY_MS = 5_000;
export const DB_RETRY_MS = 60_000;
/** The longest a read or a write waits for the database (a field so that tests can shorten it). */
export const pauseTiming = { dbTimeoutMs: 1_500 };

const until = new Map<string, number>();
const lastLookup = new Map<string, number>();
let readDownUntil = 0; // no lookups before this time (after a failed or timed-out one)
let writeDownUntil = 0; // no writes before this time (after a failed or timed-out one)
let store: PauseStore | null | undefined; // undefined: not chosen yet (the database one is made on first use)

/** The store in use. The default one talks to the database with plain SQL, so nothing here needs the table to be in Prisma's schema. */
async function theStore(): Promise<PauseStore | null> {
  if (store !== undefined) return store;
  if (!process.env.DATABASE_URL) return (store = null);
  const { prisma } = await import("./db");
  store = {
    async read(scope) {
      const rows = await prisma.$queryRaw<{ until: Date }[]>`SELECT "until" FROM "UpstoxPause" WHERE "scope" = ${scope} AND "until" > now()`;
      return rows[0] ? new Date(rows[0].until).getTime() : null;
    },
    async write(scope, untilMs) {
      const at = new Date(untilMs);
      await prisma.$executeRaw`INSERT INTO "UpstoxPause" ("scope", "until") VALUES (${scope}, ${at}) ON CONFLICT ("scope") DO UPDATE SET "until" = GREATEST("UpstoxPause"."until", ${at}), "updatedAt" = now()`;
    },
  };
  return store;
}

/**
 * Run `work`, but give up on it after `pauseTiming.dbTimeoutMs` (rejecting). Whatever `work` answers later is dropped: nothing here acts on a late result,
 * so a slow query that finishes after the timeout cannot touch this instance's pause.
 */
function within<T>(work: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the pause table did not answer in time")), pauseTiming.dbTimeoutMs);
    const done = <A extends unknown[]>(f: (...a: A) => void) => (...a: A) => {
      clearTimeout(timer);
      f(...a);
    };
    try {
      work().then(done(resolve), done(reject));
    } catch (e) {
      done(reject)(e);
    }
  });
}

/** Use another store (tests), or `null` for memory only. */
export function setPauseStore(s: PauseStore | null): void {
  store = s;
}

/** Forget this instance's memory (tests); the store is left as it is. */
export function resetPauseMemory(): void {
  until.clear();
  lastLookup.clear();
  readDownUntil = 0;
  writeDownUntil = 0;
}

const leftSeconds = (ms: number, now: number): number => Math.max(0, Math.ceil((ms - now) / 1000));

/** Seconds left of this instance's own knowledge of a pause (no lookup), or 0. */
export function pauseSecondsHere(scope: string, now: number = Date.now()): number {
  return leftSeconds(until.get(scope) ?? 0, now);
}

/**
 * Seconds left of a pause on `scope`, whether this instance or another one met the 429, or 0. Asks the store at most every `LOOKUP_EVERY_MS` while
 * this instance knows of no pause.
 */
export async function pauseSeconds(scope: string, now: number = Date.now()): Promise<number> {
  const here = pauseSecondsHere(scope, now);
  if (here > 0) return here;
  if (now < readDownUntil || now - (lastLookup.get(scope) ?? -Infinity) < LOOKUP_EVERY_MS) return 0;
  lastLookup.set(scope, now);
  try {
    const end = await within(async () => {
      const s = await theStore();
      return s ? s.read(scope) : null;
    });
    // a pause recorded here while the lookup was out (a 429 met meanwhile) is never shortened by what the table said
    if (end !== null && end > now) until.set(scope, Math.max(until.get(scope) ?? 0, end));
  } catch {
    readDownUntil = now + DB_RETRY_MS; // no table, no database, or too slow: memory only, and do not ask again for a while
  }
  return pauseSecondsHere(scope, now);
}

/** Record that Upstox said 429 on `scope`: paused here at once, and for every other instance as soon as the store has it. Never throws, and waits at most `pauseTiming.dbTimeoutMs` for the database. */
export async function pauseFor(scope: string, seconds: number, now: number = Date.now()): Promise<void> {
  const end = now + seconds * 1000;
  until.set(scope, Math.max(until.get(scope) ?? 0, end));
  if (now < writeDownUntil) return;
  try {
    await within(async () => {
      const s = await theStore();
      if (s) await s.write(scope, end);
    });
  } catch {
    writeDownUntil = now + DB_RETRY_MS; // the write is not retried for a while; the store keeps the longer pause if a late write does land
  }
}
