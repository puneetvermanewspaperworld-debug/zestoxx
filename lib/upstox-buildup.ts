import {
  OPTION_UNDERLYINGS,
  UPSTOX_BASE,
  authHeaders,
  fetchOptionChain,
  fetchOptionExpiries,
  istToday,
} from "./upstox";
import { memoized } from "./upstox-movers";
import { BudgetUsedError, freshMemo } from "./fresh";
import { spendUpstoxCall } from "./upstox-budget";
import { pauseFor, pauseSeconds, pauseSecondsHere } from "./upstox-pause";
import { mergeBars } from "./buildup-merge";
import {
  barTime,
  packBars,
  windowFromBars,
  type BuildupBarsResponse,
  type BuildupWindowResponse,
  type MinuteBar,
  type WindowQuery,
} from "./buildup-window";

/**
 * Buildup over an intraday window. Server-only.
 *
 * Per-minute candles are the one Upstox feed that punishes bursts: a few hundred parallel
 * calls got this IP a Cloudflare "error 1015" ban with a ~5 minute Retry-After. So this module
 *   - only fetches the strikes around the money (BAND each side), nearest first,
 *   - paces requests (a fixed gap between starts, few in flight),
 *   - caches every contract's bars (a finished session never changes, a live one is re-read
 *     once a minute), and
 *   - on a 429 stops immediately, remembers the Retry-After (for every server instance, see lib/upstox-pause.ts), and refuses to call Upstox again
 *     until it has passed — answering with what it already has rather than hammering.
 *
 * The first read of a live session is the whole band, as above. After that a refresh is small (see `refreshLive`): the contracts nearest the money are
 * read again each minute and a few of the others in turn, and what is read is merged into the bars already held, so a refresh is about ten calls and
 * not fifty-odd. A contract not read for `MAX_LEG_AGE_MS` is left out, not shown as if it were current.
 */

const BAND = 12;
const GAP_MS = 160; // between request starts → ≤ ~6 requests/s
/** The gap in use: GAP_MS, except in tests, which have no wish to wait for it. */
export const pacing = { gapMs: GAP_MS };
const CONCURRENCY = 3;
const LIVE_TTL = 60_000;
const DONE_TTL = 6 * 3_600_000;
const SESSION_PROBE_TTL = 45_000; // short: a pre-open "no bars yet" answer must not outlive the open
const PROBE_LOOKBACK_DAYS = 6;
/** a live refresh reads the contracts of the strike at the money and this many strikes each side of it... */
const NEAR_STRIKES = 1;
/** ...and this many of the other contracts, the longest unread first (about ten minutes to go round the whole band at 25 strikes) */
const OUTER_PER_REFRESH = 4;
/** a contract whose bars were last read longer ago than this is not used (it shows no bars) and the answer says it is partial */
const MAX_LEG_AGE_MS = 15 * 60_000;
/** a live refresh is made at most this often per index and expiry, however many ask */
const REFRESH_MIN_MS = 45_000;

/* ----------------------------------------------------------- rate control ---- */

class RateLimited extends Error {
  constructor(readonly retryAfterSec: number) {
    super(`rate limited, retry in ${retryAfterSec}s`);
  }
}

let nextSlot = 0;
const SCOPE = "candles-minute";

/** Seconds left of a back-off, or 0 (as this instance knows it). */
export const backoffSeconds = (): number => pauseSecondsHere(SCOPE);

async function pace(): Promise<void> {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + pacing.gapMs;
  if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
}

async function getCandles(token: string, path: string): Promise<(string | number)[][]> {
  const paused = await pauseSeconds(SCOPE);
  if (paused > 0) throw new RateLimited(paused);
  spendUpstoxCall("candles-minute"); // throws BudgetUsedError when nearly used: nothing is called, the caller serves what it holds
  await pace();
  const res = await fetch(`${UPSTOX_BASE}${path}`, { headers: authHeaders(token), cache: "no-store" });
  if (res.status === 429) {
    const retry = Math.min(600, Math.max(30, Number(res.headers.get("retry-after")) || 120));
    await pauseFor(SCOPE, retry);
    throw new RateLimited(retry);
  }
  if (!res.ok) throw new Error(`upstox candles ${res.status}`);
  return ((await res.json()) as { data?: { candles?: (string | number)[][] } }).data?.candles ?? [];
}

/* ------------------------------------------------------------------- bars ---- */

const num = (v: unknown): number => (typeof v === "number" && isFinite(v) ? v : 0);

/** Upstox candles are `[stamp, o, h, l, c, volume, oi]`, newest first. Returns oldest first. */
function toBars(candles: (string | number)[][]): MinuteBar[] {
  const out: MinuteBar[] = [];
  for (const c of candles) {
    const t = barTime(String(c[0]));
    if (t) out.push({ date: t.date, m: t.m, o: num(c[1]), c: num(c[4]), v: num(c[5]), oi: num(c[6]) });
  }
  return out.reverse();
}

interface Session {
  date: string;
  live: boolean;
}

const addDays = (iso: string, n: number): string => new Date(Date.parse(iso) + n * 86_400_000).toISOString().slice(0, 10);

const enc = encodeURIComponent;

/**
 * Which trading day to read. Today's bars come from the intraday endpoint while the day is
 * in progress (and until midnight). Outside that — weekends, holidays, pre-open — fall back to
 * the latest earlier day the history endpoint has minute bars for, which lags by about a day.
 */
function resolveSession(token: string, probeKey: string): Promise<Session | null> {
  return memoized(`bw:session:${probeKey}:${istToday()}`, SESSION_PROBE_TTL, async () => {
    const today = await getCandles(token, `/v3/historical-candle/intraday/${enc(probeKey)}/minutes/1`);
    const todayBars = toBars(today).filter((b) => b.date === istToday());
    if (todayBars.length > 0) return { date: istToday(), live: true };

    const to = addDays(istToday(), -1);
    const from = addDays(istToday(), -PROBE_LOOKBACK_DAYS);
    const hist = toBars(await getCandles(token, `/v3/historical-candle/${enc(probeKey)}/minutes/1/${to}/${from}`));
    const latest = hist.reduce((d, b) => (b.date > d ? b.date : d), "");
    return latest ? { date: latest, live: false } : null;
  });
}

function barsFor(token: string, key: string, session: Session): Promise<MinuteBar[]> {
  return memoized(`bw:bars:${session.date}:${key}`, session.live ? LIVE_TTL : DONE_TTL, async () => {
    const path = session.live
      ? `/v3/historical-candle/intraday/${enc(key)}/minutes/1`
      : `/v3/historical-candle/${enc(key)}/minutes/1/${session.date}/${session.date}`;
    return toBars(await getCandles(token, path)).filter((b) => b.date === session.date);
  });
}

/* ------------------------------------------------------------ the session -- */

const unavailable = (reason: string): BuildupBarsResponse => ({ source: "unavailable", reason });

/** One contract's bars as held for a live session, and when they were last read from Upstox. */
interface HeldLeg {
  bars: MinuteBar[];
  at: number;
}

/**
 * A live session's bars as held in this instance's memory after its first full read, per index and expiry. A refresh reads only a few contracts and
 * merges them in (`refreshLive`). Another instance, or this one after a restart, has none and makes the first full read itself.
 */
interface HeldSession {
  date: string;
  legs: Map<string, HeldLeg>;
  /** when the contracts nearest the money were last read */
  refreshedAt: number;
}
const held = new Map<string, HeldSession>();

/** Forget the held sessions and the pacing (tests). */
export const clearBuildupSessions = (): void => {
  held.clear();
  nextSlot = 0;
};

interface Plan {
  band: { strike: number; call: { key?: string }; put: { key?: string } }[];
  /** the band's contract keys, nearest the money first */
  keys: string[];
  probeKey: string;
}

function respond(session: Session, probeBars: MinuteBar[], plan: Plan, bars: (key: string | undefined) => MinuteBar[] | undefined, partial: boolean, asOf: number): BuildupBarsResponse {
  const packed = (key: string | undefined) => {
    const b = bars(key);
    return b ? packBars(b) : null;
  };
  return {
    source: "live",
    date: session.date,
    liveSession: session.live,
    firstMin: probeBars[0].m,
    lastMin: probeBars[probeBars.length - 1].m + 1,
    asOf: new Date(asOf).toISOString(),
    partial,
    strikes: plan.band.map((r) => ({ strike: r.strike, call: packed(r.call.key), put: packed(r.put.key) })),
  };
}

/** Runs `todo` through the paced, few-at-a-time reader; stops at the first 429 or when the call budget is used. True when it was cut short. */
async function readAll(keys: string[], read: (key: string) => Promise<void>): Promise<boolean> {
  let cutShort = false;
  const queue = [...keys];
  const worker = async () => {
    for (let key = queue.shift(); key; key = queue.shift()) {
      if (cutShort) return;
      try {
        await read(key);
      } catch (err) {
        if (err instanceof RateLimited || err instanceof BudgetUsedError) cutShort = true;
        // any other failure just leaves that contract as it was
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return cutShort;
}

/**
 * The refresh of a live session already held: the contracts nearest the money, any the band has newly taken in, and the few others read longest ago,
 * each merged into the bars held. Every call is paced and stops on a 429 like the first read. When Upstox pushes back or the call budget is nearly used,
 * what is held is served as it is, with the time it was really read, and the answer says it is partial.
 */
async function refreshLive(token: string, h: HeldSession, plan: Plan): Promise<BuildupBarsResponse> {
  const session: Session = { date: h.date, live: true };
  const near = new Set(plan.keys.slice(0, 2 * (2 * NEAR_STRIKES + 1)));
  const fresh = plan.keys.filter((k) => !h.legs.has(k));
  const rest = plan.keys
    .filter((k) => !near.has(k) && h.legs.has(k))
    .sort((a, b) => (h.legs.get(a)?.at ?? 0) - (h.legs.get(b)?.at ?? 0))
    .slice(0, OUTER_PER_REFRESH);
  // right after a read (the first full one, or an earlier refresh) only a contract the band has newly taken in is read
  const due = Date.now() - h.refreshedAt >= REFRESH_MIN_MS;
  const todo = due ? [...new Set([...near, ...fresh, ...rest])] : fresh;

  const done = new Set<string>();
  const cutShort = await readAll(todo, async (key) => {
    const path = `/v3/historical-candle/intraday/${enc(key)}/minutes/1`;
    const incoming = toBars(await getCandles(token, path)).filter((b) => b.date === h.date);
    h.legs.set(key, { bars: mergeBars(h.legs.get(key)?.bars, incoming), at: Date.now() });
    done.add(key);
  });
  const now = Date.now();
  if (due && [...near].every((k) => done.has(k))) h.refreshedAt = now; // the contracts nearest the money were all read in this round

  // a contract not read for a long time is not shown as if it were current
  const usable = (key: string | undefined) => {
    const l = key ? h.legs.get(key) : undefined;
    return l && now - l.at <= MAX_LEG_AGE_MS ? l.bars : undefined;
  };
  const probeBars = usable(plan.probeKey);
  if (!probeBars || probeBars.length === 0) return unavailable("that window has no data");
  const dropped = plan.keys.some((k) => h.legs.has(k) && !usable(k));
  return respond(session, probeBars, plan, usable, cutShort || dropped || plan.keys.some((k) => !h.legs.has(k)), h.refreshedAt);
}

/**
 * The whole session's per-minute bars for the strikes around the money (BAND each side), nearest first, as the page needs them to work out any window
 * itself. Answers once however many windows are then looked at. The first read of a session reads the whole band; a live session is afterwards kept up
 * with by `refreshLive`. The pacing, the concurrency, the per-contract caches and the stop-on-429 rule above apply to every call: this is the only place
 * that talks to Upstox for minute bars.
 */
export async function buildupBars(token: string, underlying: string, expiry: string | null): Promise<BuildupBarsResponse> {
  const underlyingKey = OPTION_UNDERLYINGS[underlying];
  if (!underlyingKey) return unavailable("unknown underlying");

  const { expiries } = await fetchOptionExpiries(token, underlyingKey);
  const exp = expiry && expiries.includes(expiry) ? expiry : expiries[0];
  if (!exp) return unavailable("no expiry");
  const chain = await fetchOptionChain(token, underlyingKey, exp);
  if (chain.rows.length === 0 || chain.spot <= 0) return unavailable("no option chain");

  // The strikes around the money, nearest first.
  const atmIdx = chain.rows.reduce(
    (best, r, i) => (Math.abs(r.strike - chain.spot) < Math.abs(chain.rows[best].strike - chain.spot) ? i : best),
    0
  );
  const band = chain.rows.slice(Math.max(0, atmIdx - BAND), atmIdx + BAND + 1);
  const nearestFirst = [...band].sort(
    (a, b) => Math.abs(a.strike - chain.spot) - Math.abs(b.strike - chain.spot)
  );

  const probeKey = chain.rows[atmIdx].call.key;
  if (!probeKey) return unavailable("no instrument key");
  const plan: Plan = { band, keys: nearestFirst.flatMap((r) => [r.call.key, r.put.key]).filter((k): k is string => !!k), probeKey };
  const sk = `${underlying}|${exp}`;

  try {
    // a live session already held for today: a small refresh (at most every REFRESH_MIN_MS, however many ask), not another full read
    const h = held.get(sk);
    if (h && h.date === istToday()) {
      return await freshMemo(`bw:refresh:${sk}`, REFRESH_MIN_MS, () => refreshLive(token, h, plan)).then((r) => r.value);
    }

    const session = await resolveSession(token, probeKey);
    if (!session) return unavailable("no minute data for any recent session");

    const probeBars = await barsFor(token, probeKey, session);
    if (probeBars.length === 0) return unavailable("that window has no data");

    const legBars = new Map<string, MinuteBar[]>();
    const partial = await readAll(plan.keys, async (key) => {
      legBars.set(key, await barsFor(token, key, session));
    });

    // a complete first read of a live session is what later refreshes merge into
    if (session.live && !partial) {
      const at = Date.now();
      held.set(sk, { date: session.date, legs: new Map([...legBars].map(([k, bars]) => [k, { bars, at }])), refreshedAt: at });
    }
    return respond(session, probeBars, plan, (key) => (key ? legBars.get(key) : undefined), partial, Date.now());
  } catch (err) {
    if (err instanceof RateLimited) {
      return unavailable(`Upstox is rate-limiting minute data — try again in about ${Math.ceil(err.retryAfterSec / 60)} min`);
    }
    if (err instanceof BudgetUsedError) return unavailable("Upstox minute-data budget is nearly used — try again in a minute");
    throw err;
  }
}

/** One window, computed on the server (what /api/buildup-window answers); the page computes its own windows from `buildupBars` instead. */
export async function buildupWindow(
  token: string,
  underlying: string,
  expiry: string | null,
  query: WindowQuery
): Promise<BuildupWindowResponse> {
  const bars = await buildupBars(token, underlying, expiry);
  if (bars.source !== "live") return bars;
  return windowFromBars(bars, query) ?? { source: "unavailable", reason: "that window has no data" };
}
