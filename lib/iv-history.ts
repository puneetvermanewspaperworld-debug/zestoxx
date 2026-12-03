/**
 * The daily implied-volatility ingest. Nothing in the app keeps IV from earlier days, so the IV rank and IV percentile were left out of the chain;
 * this collects the history they need. Once a trading day, after the close, it stores (table IvDay, upserted by symbol and date):
 *   - India VIX's close;
 *   - for each index with options and for the day's 20 most traded F&O stocks, the at-the-money IV of the nearest expiry's chain (the mean of the
 *     call's and the put's, which is how the chain's own ATM IV is worked out).
 *
 * The date of a figure is never taken from the clock. It is the IST day on which the instruments last traded, as the exchange feed says, and a
 * figure is stored only when it really belongs to that session:
 *   - the session is the one in which the Nifty 50 last traded, and it must be over (that index's last trade at 15:29 IST or later), so a run during
 *     the day never stores an intraday value as a close;
 *   - an index's or stock's ATM call and put must both have last traded on that same day, and so must the underlying. A contract that did not trade
 *     in the session has an IV worked from an older price, so it is skipped, never stored under today's date;
 *   - a figure that is missing, zero, or implausible is skipped.
 * A day with no figure is simply not stored: nothing is invented, estimated or carried forward from another day.
 *
 * The cron runs twice a day (see vercel.json), so a second run only fetches what the first did not store. The source and the store are injected, so
 * the logic is tested without a network or a database.
 */

export const VIX_SYMBOL = "INDIAVIX";
/** the indices that have options, by the ids the option chain uses */
export const INDEX_UNDERLYINGS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"] as const;
/** how many of the most traded stocks that have options are kept each day */
export const TOP_STOCKS = 20;
/** the session is over when the Nifty 50 last traded at or after this many minutes past IST midnight (15:29) */
export const SESSION_OVER_MINUTES = 15 * 60 + 29;
/** an ATM IV outside this range (per cent) is a broken figure, not a volatility */
export const IV_RANGE = { min: 0.5, max: 400 } as const;

export type IvKind = "atm-iv" | "vix";

export interface IvRow {
  symbol: string;
  /** YYYY-MM-DD, the IST trading day */
  date: string;
  kind: IvKind;
  iv: number;
  expiry: string | null;
  atmStrike: number | null;
  spot: number | null;
}

/** What the feed says about one underlying's nearest-expiry chain at the at-the-money strike. */
export interface AtmReading {
  expiry: string;
  atmStrike: number;
  spot: number;
  callIv: number;
  putIv: number;
  /** when each last traded (ISO), null when the feed did not say */
  underlyingTrade: string | null;
  callTrade: string | null;
  putTrade: string | null;
}

export interface IvSource {
  /** when the Nifty 50 last traded (ISO), the clock the session is read from */
  sessionClock(): Promise<string | null>;
  /** India VIX's last value and when it last traded */
  vix(): Promise<{ value: number; trade: string | null } | null>;
  /** the stocks with options, most traded first (by traded value) */
  mostTraded(n: number): Promise<string[]>;
  /** the nearest expiry's chain at the money; null when the underlying has none */
  atm(symbol: string): Promise<AtmReading | null>;
}

export interface IvStore {
  /** the symbols already stored for the day */
  storedSymbols(date: string): Promise<Set<string>>;
  /** upsert by (symbol, date) */
  save(rows: IvRow[], fetchedAt: Date): Promise<void>;
}

export interface IvIngestDeps {
  /** null when the exchange feed has no token */
  source: IvSource | null;
  store: IvStore;
  now: Date;
  log: (level: "info" | "warn" | "error", message: string, data?: Record<string, unknown>) => void;
  /** how many underlyings are read at once */
  concurrency?: number;
}

export interface Skipped {
  symbol: string;
  reason: string;
}
export type IvOutcome =
  | { status: "stored"; date: string; stored: number; skipped: Skipped[] }
  | { status: "already-stored"; date: string }
  | { status: "nothing-stored"; date: string; skipped: Skipped[] }
  | { status: "session-open"; lastTrade: string }
  | { status: "no-session-data" }
  | { status: "no-token" }
  | { status: "failed"; reason: string };

const IST_MS = 5.5 * 3_600_000;
/** the IST calendar day of an ISO instant, or null when it is not a time */
export function istDateOf(iso: string | null | undefined): string | null {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? new Date(ms + IST_MS).toISOString().slice(0, 10) : null;
}
/** minutes past IST midnight of an ISO instant, or null */
export function istMinutesOf(iso: string | null | undefined): number | null {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms + IST_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** The stocks by traded value (last price times volume), most traded first, `n` of them. A stock with no price, no previous close or no volume has not traded and is left out. */
export function mostTradedStocks(stocks: { symbol: string; key: string }[], quotes: Map<string, { ltp: number; cp: number; volume: number }>, n: number): string[] {
  return stocks
    .map((s) => ({ symbol: s.symbol, value: (quotes.get(s.key)?.ltp ?? 0) * (quotes.get(s.key)?.volume ?? 0), live: (quotes.get(s.key)?.ltp ?? 0) > 0 && (quotes.get(s.key)?.cp ?? 0) > 0 && (quotes.get(s.key)?.volume ?? 0) > 0 }))
    .filter((s) => s.live && Number.isFinite(s.value) && s.value > 0)
    .sort((a, b) => b.value - a.value || (a.symbol < b.symbol ? -1 : 1))
    .slice(0, n)
    .map((s) => s.symbol);
}

const plausible = (iv: number) => Number.isFinite(iv) && iv >= IV_RANGE.min && iv <= IV_RANGE.max;

/** One underlying's reading as a row for `date`, or why it was skipped. */
export function atmRow(symbol: string, date: string, r: AtmReading): { row: IvRow } | { skip: string } {
  if (!(r.callIv > 0) || !(r.putIv > 0)) return { skip: "no IV on the call or the put at the money" };
  const days = { underlying: istDateOf(r.underlyingTrade), call: istDateOf(r.callTrade), put: istDateOf(r.putTrade) };
  for (const [what, d] of Object.entries(days)) {
    if (d === null) return { skip: `the feed gave no last trade time for the ${what}` };
    if (d !== date) return { skip: `the ${what} last traded on ${d}, not ${date}` };
  }
  const iv = (r.callIv + r.putIv) / 2;
  if (!plausible(iv)) return { skip: `an implausible IV (${iv})` };
  return { row: { symbol, date, kind: "atm-iv", iv, expiry: r.expiry, atmStrike: r.atmStrike, spot: r.spot > 0 ? r.spot : null } };
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i]);
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

/** The daily run: store what is still missing for the session that just ended. */
export async function ingestIv(deps: IvIngestDeps): Promise<IvOutcome> {
  const { source, store, now, log } = deps;
  if (!source) {
    log("warn", "no exchange feed token: nothing stored");
    return { status: "no-token" };
  }
  try {
    const clock = await source.sessionClock();
    const date = istDateOf(clock);
    const minutes = istMinutesOf(clock);
    if (!clock || !date || minutes === null || date > (istDateOf(now.toISOString()) as string)) {
      log("warn", "the feed gave no usable session time: nothing stored", { clock });
      return { status: "no-session-data" };
    }
    if (minutes < SESSION_OVER_MINUTES) {
      log("info", "the session is not over (the Nifty 50 last traded before 15:29 IST): nothing stored", { clock });
      return { status: "session-open", lastTrade: clock };
    }

    const have = await store.storedSymbols(date);
    const stocks = await source.mostTraded(TOP_STOCKS).catch((e: unknown) => {
      log("error", "the most traded stocks could not be listed", { reason: e instanceof Error ? e.message : "error" });
      return [] as string[];
    });
    const wanted = [VIX_SYMBOL, ...INDEX_UNDERLYINGS, ...stocks];
    const todo = wanted.filter((s) => !have.has(s));
    if (todo.length === 0) return { status: "already-stored", date };

    const rows: IvRow[] = [];
    const skipped: Skipped[] = [];
    if (todo.includes(VIX_SYMBOL)) {
      const v = await source.vix().catch(() => null);
      const day = istDateOf(v?.trade);
      if (!v || !(v.value > 0) || !Number.isFinite(v.value)) skipped.push({ symbol: VIX_SYMBOL, reason: "no India VIX value" });
      else if (day !== date) skipped.push({ symbol: VIX_SYMBOL, reason: day ? `India VIX last traded on ${day}, not ${date}` : "the feed gave no last trade time for India VIX" });
      else rows.push({ symbol: VIX_SYMBOL, date, kind: "vix", iv: v.value, expiry: null, atmStrike: null, spot: null });
    }
    const results = await mapLimit(
      todo.filter((s) => s !== VIX_SYMBOL),
      deps.concurrency ?? 5,
      async (symbol): Promise<{ row: IvRow } | { skip: Skipped }> => {
        try {
          const r = await source.atm(symbol);
          if (!r) return { skip: { symbol, reason: "no option chain" } };
          const a = atmRow(symbol, date, r);
          return "row" in a ? a : { skip: { symbol, reason: a.skip } };
        } catch (e) {
          return { skip: { symbol, reason: "the feed failed: " + (e instanceof Error ? e.message : "error") } };
        }
      }
    );
    for (const r of results) {
      if ("row" in r) rows.push(r.row);
      else skipped.push(r.skip);
    }

    if (rows.length === 0) {
      log("warn", "no figure could be stored", { date, skipped: skipped.length });
      return { status: "nothing-stored", date, skipped };
    }
    await store.save(rows, now);
    log("info", "implied volatility stored", { date, stored: rows.length, skipped: skipped.length });
    for (const s of skipped) log("info", `skipped ${s.symbol}: ${s.reason}`, { date });
    return { status: "stored", date, stored: rows.length, skipped };
  } catch (e) {
    const reason = e instanceof Error ? e.message : "error";
    log("error", "the implied volatility ingest failed", { reason });
    return { status: "failed", reason };
  }
}
