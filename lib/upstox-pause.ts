/**
 * The pause after Upstox answers 429 ("too many requests"), shared between server instances.
 *
 * One instance's 429 is every instance's: the limit is Upstox's, per user, not per server. Each instance used to remember its own pause only, so the
 * others went on calling and kept the account over the limit (repeated 429s can suspend access). Now the pause is written to a table, and an instance
 * that is not itself paused looks the table up (at most every `LOOKUP_EVERY_MS`, and only for a scope it holds no pause for) before it calls.
 *
 * The table is optional: until it exists (or whenever the database does not answer) every function here works from this instance's memory alone, which
 * is the earlier behaviour. A failed lookup or write is not an error, it is remembered for `DB_RETRY_MS` and the database is left alone until then.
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

const until = new Map<string, number>();
const lastLookup = new Map<string, number>();
let dbDownUntil = 0;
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

/** Use another store (tests), or `null` for memory only. */
export function setPauseStore(s: PauseStore | null): void {
  store = s;
}

/** Forget this instance's memory (tests); the store is left as it is. */
export function resetPauseMemory(): void {
  until.clear();
  lastLookup.clear();
  dbDownUntil = 0;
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
  if (now < dbDownUntil || now - (lastLookup.get(scope) ?? -Infinity) < LOOKUP_EVERY_MS) return 0;
  lastLookup.set(scope, now);
  try {
    const s = await theStore();
    if (!s) return 0;
    const end = await s.read(scope);
    if (end !== null && end > now) {
      until.set(scope, end);
      return leftSeconds(end, now);
    }
  } catch {
    dbDownUntil = now + DB_RETRY_MS; // no table yet, or no database: memory only, and do not ask again for a while
  }
  return 0;
}

/** Record that Upstox said 429 on `scope`: paused here at once, and for every other instance as soon as the store has it. Never throws. */
export async function pauseFor(scope: string, seconds: number, now: number = Date.now()): Promise<void> {
  const end = now + seconds * 1000;
  until.set(scope, Math.max(until.get(scope) ?? 0, end));
  if (now < dbDownUntil) return;
  try {
    const s = await theStore();
    if (s) await s.write(scope, end);
  } catch {
    dbDownUntil = now + DB_RETRY_MS;
  }
}
