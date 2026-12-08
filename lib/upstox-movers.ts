import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { UPSTOX_KEYS, fetchQuotesBatch, istToday, type RawQuote } from "./upstox";
import { EQUITY_FILTER } from "./movers";
import type {
  FutureMover,
  FutureMovers,
  OptionContract,
  OptionKind,
  OptionMovers,
  StockMover,
  StockMovers,
} from "./movers";

/**
 * Market-wide movers. Server-only.
 *
 * The F&O universe and each month's *current* futures/options keys come from Upstox's
 * public NSE instrument master (~1.9 MB gzipped, ~0.8 s to download and parse). It is
 * re-read every few hours, so new expiries and new F&O stocks appear on their own —
 * there's no static list to go stale.
 */

const MASTER_URL = "https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz";
/**
 * The BSE file (about 0.9 MB gzipped) is read for its INDICES only (Sensex, Bankex and the other BSE indices): no BSE stock or fund is kept, so the
 * parsed rows are dropped as soon as the indices are picked out. If it cannot be read the NSE list works as before, without the BSE indices.
 */
const BSE_MASTER_URL = "https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz";
/** The master is rebuilt by Upstox before each market day (about 6 AM IST); a copy is kept for at most this long as well. */
const MASTER_MAX_AGE = 24 * 3_600_000;
/** From this time of day (IST, minutes after midnight) the day's master is the one to use. */
const MASTER_PUBLISHED_AT = 6 * 60 + 30;

/**
 * Whether a copy of the master loaded at `loadedAt` is still the right one at `now`: loaded after the latest 06:30 IST (when the day's
 * file is out) and not older than a day. So it is fetched again once a day, soon after Upstox refreshes it, and not on every request.
 */
export function masterIsFresh(loadedAt: number, now: number): boolean {
  if (now - loadedAt >= MASTER_MAX_AGE) return false;
  const ist = (ms: number) => ms + 5.5 * 3_600_000;
  const day = Math.floor(ist(now) / 86_400_000) * 86_400_000;
  const minutes = (ist(now) - day) / 60_000;
  // the most recent 06:30 IST at or before `now`
  const boundary = day - 5.5 * 3_600_000 + MASTER_PUBLISHED_AT * 60_000 - (minutes < MASTER_PUBLISHED_AT ? 86_400_000 : 0);
  return loadedAt >= boundary;
}

const MIN_TURNOVER = EQUITY_FILTER.minTurnoverCr * 1e7; // ₹ Cr -> ₹
const TOP_N = 20;
const OPTSTK_UNDERLYINGS = 25;
const OPTION_ROWS = 100;
const INDEX_OPTION_UNDERLYINGS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"];
const INDEX_FUTURES = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50"];

/* ------------------------------------------------------------- universe ----- */

export interface StockInfo {
  symbol: string;
  name: string;
  key: string;
  lot?: number;
  /** the exchange's friendlier fund name, when it has one (ETFs) */
  shortName?: string;
  /** "INF…" ISINs are fund units (ETFs); equities are "INE…" */
  isin?: string;
}

interface FutInfo {
  symbol: string;
  name: string;
  key: string;
  expiry: string;
  lot: number;
  isIndex: boolean;
}

interface OptRef {
  key: string;
  strike: number;
  type: "CE" | "PE";
}

interface OptionSeries {
  lot: number;
  isIndex: boolean;
  byExpiry: Map<string, OptRef[]>;
}

export interface Universe {
  allEq: StockInfo[];
  /** every NSE index (Nifty 50 and Bank Nifty under the ids the app charts), keyed by watchlist symbol */
  indices: Map<string, StockInfo>;
  /** the underlyings that have futures and options: stocks and indices, by watchlist symbol */
  fnoSymbols: Set<string>;
  bySymbol: Map<string, StockInfo>;
  fnoStocks: StockInfo[];
  futures: FutInfo[];
  options: Map<string, OptionSeries>;
}

interface MasterItem {
  segment?: string;
  instrument_type?: string;
  instrument_key: string;
  trading_symbol?: string;
  name?: string;
  short_name?: string;
  isin?: string;
  lot_size?: number;
  expiry?: number;
  underlying_symbol?: string;
  underlying_key?: string;
  underlying_type?: string;
  strike_price?: number;
}

const gunzipAsync = promisify(gunzip);

/** The two indices the app already charts keep their ids; the master calls them NIFTY and BANKNIFTY. */
const INDEX_IDS: Record<string, string> = { NIFTY: "NIFTY50", BANKNIFTY: "BANKNIFTY" };

async function loadMaster(url: string): Promise<MasterItem[]> {
  // Not run through Next's data cache: ~2 MB body, and we keep the parsed result ourselves.
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`instrument master ${res.status}`);
  return JSON.parse((await gunzipAsync(Buffer.from(await res.arrayBuffer()))).toString("utf8")) as MasterItem[];
}

/** The BSE indices of a BSE master, by watchlist id: Sensex keeps the id the app charts ("SENSEX"), the others are "IDX BSE " and the exchange's symbol. */
export function bseIndices(items: MasterItem[]): Map<string, StockInfo> {
  const out = new Map<string, StockInfo>();
  for (const i of items) {
    if (i.segment !== "BSE_INDEX" || i.instrument_type !== "INDEX" || !i.trading_symbol) continue;
    const id = i.trading_symbol === "SENSEX" ? "SENSEX" : `IDX BSE ${i.trading_symbol}`;
    if (/^[A-Z0-9& -]{1,35}$/.test(id)) out.set(id, { symbol: id, name: i.name ?? i.trading_symbol, key: i.instrument_key });
  }
  return out;
}

async function buildUniverse(): Promise<Universe> {
  const [raw, bse] = await Promise.all([
    loadMaster(MASTER_URL),
    loadMaster(BSE_MASTER_URL).catch((err) => {
      console.warn("[instrument master] the BSE list could not be read, so there are no BSE indices:", err instanceof Error ? err.message : err);
      return [] as MasterItem[];
    }),
  ]);

  const allEq: StockInfo[] = [];
  const indices = new Map<string, StockInfo>();
  const fnoSymbols = new Set<string>();
  const fno = new Map<string, StockInfo>();
  const futures: FutInfo[] = [];
  const options = new Map<string, OptionSeries>();

  for (const i of raw) {
    if (i.segment === "NSE_EQ" && i.instrument_type === "EQ" && i.trading_symbol) {
      allEq.push({
        symbol: i.trading_symbol,
        name: i.name ?? i.trading_symbol,
        key: i.instrument_key,
        shortName: i.short_name?.trim() || undefined,
        isin: i.isin,
      });
      continue;
    }
    if (i.segment === "NSE_INDEX" && i.instrument_type === "INDEX" && i.trading_symbol) {
      const id = INDEX_IDS[i.trading_symbol] ?? `IDX ${i.trading_symbol}`;
      if (/^[A-Z0-9& -]{1,35}$/.test(id)) indices.set(id, { symbol: id, name: i.name ?? i.trading_symbol, key: i.instrument_key });
      continue;
    }
    if (i.segment !== "NSE_FO" || !i.expiry || !i.underlying_symbol) continue;

    const sym = i.underlying_symbol;
    fnoSymbols.add(INDEX_IDS[sym] ?? sym);
    const expiry = new Date(i.expiry).toISOString().slice(0, 10);
    const isIndex = i.underlying_type === "INDEX";

    if (!isIndex && i.underlying_key && !fno.has(sym)) {
      fno.set(sym, { symbol: sym, name: i.name ?? sym, key: i.underlying_key, lot: i.lot_size });
    }

    if (i.instrument_type === "FUT") {
      futures.push({ symbol: sym, name: i.name ?? sym, key: i.instrument_key, expiry, lot: i.lot_size ?? 1, isIndex });
    } else if (i.instrument_type === "CE" || i.instrument_type === "PE") {
      let series = options.get(sym);
      if (!series) options.set(sym, (series = { lot: i.lot_size ?? 1, isIndex, byExpiry: new Map() }));
      const list = series.byExpiry.get(expiry);
      const ref: OptRef = { key: i.instrument_key, strike: i.strike_price ?? 0, type: i.instrument_type };
      if (list) list.push(ref);
      else series.byExpiry.set(expiry, [ref]);
    }
  }

  for (const [id, info] of bseIndices(bse)) indices.set(id, info);
  // Sensex is one of the app's own symbols, with a fixed key: it is searchable and chartable even when the BSE list could not be read
  if (!indices.has("SENSEX")) indices.set("SENSEX", { symbol: "SENSEX", name: "BSE Sensex", key: UPSTOX_KEYS.SENSEX });

  return {
    allEq,
    indices,
    fnoSymbols,
    bySymbol: new Map(allEq.map((s) => [s.symbol, s])),
    fnoStocks: [...fno.values()],
    futures,
    options,
  };
}

let universe: { at: number; promise: Promise<Universe> } | null = null;

export function getUniverse(): Promise<Universe> {
  if (universe && masterIsFresh(universe.at, Date.now())) return universe.promise;
  const promise = buildUniverse();
  const entry = { at: Date.now(), promise };
  universe = entry;
  // A failed load must not be remembered for the day.
  promise.catch(() => {
    if (universe === entry) universe = null;
  });
  return promise;
}

/* ------------------------------------------------------- tiny result memo ---- */

const memo = new Map<string, { at: number; value: Promise<unknown> }>();

/** Share one computation between concurrent/near-simultaneous callers for `ttlMs`. */
export function memoized<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = fn();
  const entry = { at: Date.now(), value };
  memo.set(key, entry);
  value.catch(() => {
    if (memo.get(key) === entry) memo.delete(key);
  });
  return value;
}

/* --------------------------------------------------------------- helpers ----- */

const pctChange = (ltp: number, cp: number) => ((ltp - cp) / cp) * 100;

/** Nearest expiry that hasn't passed, per call (IST). */
function nearest<T extends { expiry: string }>(items: T[]): T | undefined {
  const today = istToday();
  return items.filter((i) => i.expiry >= today).sort((a, b) => (a.expiry < b.expiry ? -1 : 1))[0];
}

const nearestFutures = (u: Universe, symbols?: string[]): FutInfo[] => {
  const bySymbol = new Map<string, FutInfo[]>();
  for (const f of u.futures) {
    if (symbols && !symbols.includes(f.symbol)) continue;
    const list = bySymbol.get(f.symbol);
    if (list) list.push(f);
    else bySymbol.set(f.symbol, [f]);
  }
  return [...bySymbol.values()].map((l) => nearest(l)).filter((f): f is FutInfo => !!f);
};

const live = (q: RawQuote | undefined): q is RawQuote => !!q && q.ltp > 0 && q.cp > 0 && q.volume > 0;

/* --------------------------------------------------------------- rankers ----- */

export async function equityMovers(token: string, scope: "all" | "fno"): Promise<StockMovers> {
  const u = await getUniverse();
  const list = scope === "all" ? u.allEq : u.fnoStocks;
  const lots = new Map(u.fnoStocks.map((s) => [s.symbol, s.lot]));
  const quotes = await fetchQuotesBatch(token, list.map((s) => s.key));

  const rows: StockMover[] = [];
  for (const s of list) {
    const q = quotes.get(s.key);
    if (!live(q)) continue;
    const value = q.ltp * q.volume;
    if (scope === "all" && (q.ltp < EQUITY_FILTER.minPrice || value < MIN_TURNOVER)) continue;
    rows.push({
      symbol: s.symbol,
      name: s.name,
      ltp: q.ltp,
      change: q.ltp - q.cp,
      changePct: pctChange(q.ltp, q.cp),
      volume: q.volume,
      value,
      lot: lots.get(s.symbol),
    });
  }

  return {
    gainers: rows.filter((r) => r.changePct > 0).sort((a, b) => b.changePct - a.changePct).slice(0, TOP_N),
    losers: rows.filter((r) => r.changePct < 0).sort((a, b) => a.changePct - b.changePct).slice(0, TOP_N),
    active: [...rows].sort((a, b) => b.value - a.value).slice(0, TOP_N),
    ranked: rows.length,
    scanned: list.length,
  };
}

async function futureRows(token: string, futs: FutInfo[]): Promise<FutureMover[]> {
  const quotes = await fetchQuotesBatch(token, futs.map((f) => f.key));
  const rows: FutureMover[] = [];
  for (const f of futs) {
    const q = quotes.get(f.key);
    if (!live(q)) continue;
    rows.push({
      symbol: f.symbol,
      name: f.name,
      expiry: f.expiry,
      ltp: q.ltp,
      change: q.ltp - q.cp,
      changePct: pctChange(q.ltp, q.cp),
      volume: q.volume,
      lot: f.lot,
      isIndex: f.isIndex,
    });
  }
  return rows;
}

export async function futuresMovers(token: string): Promise<FutureMovers> {
  const u = await getUniverse();
  const stocks = nearestFutures(u).filter((f) => !f.isIndex);
  const indices = nearestFutures(u, INDEX_FUTURES);
  const futs = [...stocks, ...indices];
  const rows = await futureRows(token, futs);
  return {
    gainers: rows.filter((r) => r.changePct > 0).sort((a, b) => b.changePct - a.changePct).slice(0, TOP_N),
    losers: rows.filter((r) => r.changePct < 0).sort((a, b) => a.changePct - b.changePct).slice(0, TOP_N),
    scanned: futs.length,
  };
}

export async function optionsMovers(token: string, kind: OptionKind): Promise<OptionMovers> {
  const u = await getUniverse();

  let underlyings: string[];
  if (kind === "OPTIDX") {
    underlyings = INDEX_OPTION_UNDERLYINGS.filter((s) => u.options.get(s)?.isIndex);
  } else {
    // Stock options: take the stocks whose futures trade the most value today.
    const futs = nearestFutures(u).filter((f) => !f.isIndex && u.options.get(f.symbol));
    const quotes = await fetchQuotesBatch(token, futs.map((f) => f.key));
    underlyings = futs
      .map((f) => ({ symbol: f.symbol, turnover: (quotes.get(f.key)?.ltp ?? 0) * (quotes.get(f.key)?.volume ?? 0) }))
      .sort((a, b) => b.turnover - a.turnover)
      .slice(0, OPTSTK_UNDERLYINGS)
      .map((x) => x.symbol);
  }

  const today = istToday();
  const refs: { symbol: string; expiry: string; lot: number; ref: OptRef }[] = [];
  for (const symbol of underlyings) {
    const series = u.options.get(symbol);
    if (!series) continue;
    const expiry = [...series.byExpiry.keys()].filter((e) => e >= today).sort()[0];
    if (!expiry) continue;
    for (const ref of series.byExpiry.get(expiry) ?? []) refs.push({ symbol, expiry, lot: series.lot, ref });
  }

  const quotes = await fetchQuotesBatch(token, refs.map((r) => r.ref.key));
  const contracts: OptionContract[] = [];
  for (const r of refs) {
    const q = quotes.get(r.ref.key);
    if (!q || q.ltp <= 0 || q.volume <= 0) continue;
    const hasPrev = q.cp > 0;
    contracts.push({
      symbol: r.symbol,
      expiry: r.expiry,
      strike: r.ref.strike,
      type: r.ref.type,
      ltp: q.ltp,
      change: hasPrev ? q.ltp - q.cp : 0,
      changePct: hasPrev ? pctChange(q.ltp, q.cp) : null,
      volume: q.volume,
      value: q.ltp * q.volume,
      lot: r.lot,
    });
  }

  return {
    contracts: contracts.sort((a, b) => b.value - a.value).slice(0, OPTION_ROWS),
    underlyings,
    scanned: refs.length,
  };
}
