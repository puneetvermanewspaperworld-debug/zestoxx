import type { IndexPE } from "../indexpe/types";
import type { QuoteLookup } from "./engine";

/**
 * What /api/fno/snapshot returns, and the small helpers both sides of it share.
 *
 * `source` is the honesty field:
 *   live       Upstox answered AND the exchange's own last-update time is under a minute old
 *   delayed    Upstox answered, but the feed hasn't ticked recently (market shut, an exchange holiday, or a
 *              stalled feed) — the numbers are the last ones received
 *   simulated  Upstox didn't answer; every number is generated. Never to be shown as real.
 *
 * "Live" is decided from the feed's timestamp, not the clock, so a holiday or a special session is
 * labelled correctly without keeping a holiday calendar.
 */

export type FnoSource = "live" | "delayed" | "simulated";

export interface FnoLeg {
  ltp: number;
  bid: number | null;
  ask: number | null;
  oi: number;
  /** percent */
  iv: number | null;
  delta: number | null;
  gamma: number | null;
  theta: number | null;
  vega: number | null;
  /** when this contract last traded (ISO); absent or null when the feed didn't say */
  lastTrade?: string | null;
}

export interface FnoStrike {
  strike: number;
  ce: FnoLeg;
  pe: FnoLeg;
}

export interface FnoSnapshot {
  /** when this response was built */
  asOf: string;
  /** the exchange's last update to the underlying (its last trade time); null if the feed didn't say */
  feedAsOf: string | null;
  /** when the option chain was fetched (ISO), and when the index quote was: the two are compared, see chainLagMs. Absent on a simulated snapshot. */
  chainAt?: string | null;
  indexAt?: string | null;
  source: FnoSource;
  underlying: string;
  /** the expiry this chain is for, YYYY-MM-DD */
  expiry: string;
  expiries: string[];
  /** the index quote's last price: the one spot shown anywhere in the analyzer (the same number as the watchlist's) */
  spot: number;
  /**
   * The index's P/E from NSE's daily close (index underlyings only): the close P/E, the same scaled to the live spot, and the
   * median of the stored history. Absent for stocks, a simulated feed, or when nothing is stored.
   */
  indexPE?: IndexPE | null;
  /**
   * The option chain's own underlying level, the index as it was when the option prices were quoted. Used inside the pricing
   * calculations only and never shown as "the spot"; absent or equal to `spot` when there is nothing to reconcile.
   */
  chainSpot?: number | null;
  vix: number | null;
  vixPrevClose: number | null;
  /** share of the past year's daily closes at or below today's VIX, 0–100 */
  vixPercentile: number | null;
  /** at-the-money implied volatility, percent — what the analyzer uses where there is no VIX (stocks) */
  atmIv: number | null;
  lot: number;
  step: number;
  /** total put OI ÷ total call OI */
  pcr: number | null;
  chain: FnoStrike[];
}

/** A feed older than this is no longer "live". */
export const LIVE_MAX_AGE_MS = 60_000;

/**
 * live vs delayed from the feed's own timestamp. No timestamp means freshness can't be shown, which
 * is treated as delayed — never the other way round. A timestamp far in the future is a clock
 * problem, not freshness, and is also delayed.
 */
export function classifySource(feedAsOf: string | null, now: Date = new Date(), maxAgeMs: number = LIVE_MAX_AGE_MS): "live" | "delayed" {
  if (!feedAsOf) return "delayed";
  const t = Date.parse(feedAsOf);
  if (!Number.isFinite(t)) return "delayed";
  const age = now.getTime() - t;
  return age >= -5 * 60_000 && age <= maxAgeMs ? "live" : "delayed";
}

/** The index quote and the option chain further apart than this, with the market open, are not priced together (see chainIsStale). */
export const CHAIN_LAG_MAX_MS = 30_000;

/** How much later the index quote was taken than the option chain, in ms; null when either time is missing. */
export function chainLagMs(snap: Pick<FnoSnapshot, "chainAt" | "indexAt">): number | null {
  if (!snap.chainAt || !snap.indexAt) return null;
  const c = Date.parse(snap.chainAt);
  const i = Date.parse(snap.indexAt);
  return Number.isFinite(c) && Number.isFinite(i) ? i - c : null;
}

/**
 * True when, with the market open, the chain was fetched more than CHAIN_LAG_MAX_MS apart from the index quote (either way round): its option
 * prices describe another moment than the spot they are read against, so results from it are not shown. A simulated snapshot, or one with no
 * times, is not judged here.
 */
export function chainIsStale(snap: FnoSnapshot, marketOpen: boolean): boolean {
  if (!marketOpen || snap.source === "simulated") return false;
  const lag = chainLagMs(snap);
  return lag != null && Math.abs(lag) > CHAIN_LAG_MAX_MS;
}

/* ------------------------------------------------------------------ time ---- */

// Market hours, holidays and "the last close" live in lib/market-calendar.ts (NSE's holiday list and
// the Muhurat session). Re-exported so existing imports keep working.
export { isMarketOpen, lastCloseTime } from "../market-calendar";

/** Days from `now` to 15:30 IST on `expiry` (YYYY-MM-DD), as a decimal, never below 0. */
export function daysToExpiry(expiry: string, now: Date = new Date()): number {
  const end = Date.parse(`${expiry}T15:30:00+05:30`);
  return Number.isFinite(end) ? Math.max(0, (end - now.getTime()) / 86_400_000) : 0;
}

/** When an expiry ends: 15:30 IST on its date (ms). */
export const expiryEndMs = (expiry: string): number => Date.parse(`${expiry}T15:30:00+05:30`);

/**
 * The expiries still open at `at` (the feed's last update): those whose 15:30 IST is after it, in order. An expiry that has
 * already ended never appears, so it can neither be the default nor be picked from the list.
 */
export function activeExpiries(expiries: string[], at: Date): string[] {
  return expiries.filter((e) => expiryEndMs(e) > at.getTime());
}

/** True when `expiry` falls on the same Indian calendar day as `at` (so it is the last day of that contract). */
export function expiresToday(expiry: string, at: Date): boolean {
  return new Date(at.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10) === expiry;
}

/** Strike gap: the most common difference between neighbouring strikes. */
export function strikeGap(strikes: number[]): number | null {
  const counts = new Map<number, number>();
  for (let i = 1; i < strikes.length; i++) {
    const d = Math.round((strikes[i] - strikes[i - 1]) * 100) / 100;
    if (d > 0) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  let best: number | null = null;
  let n = 0;
  for (const [d, c] of counts) if (c > n || (c === n && best != null && d < best)) { best = d; n = c; }
  return best;
}

/* ----------------------------------------------------- price quality ---- */

/** A bid-ask spread wider than this share of the mid makes the price (and the volatility read from it) unreliable. */
export const WIDE_SPREAD = 0.05;
/** A contract whose last trade is this much older than the freshest trade in the chain is treated as stale. */
export const STALE_TRADE_MS = 10 * 60_000;

/** Middle of the bid and ask, when both are there and make sense; else null. */
export function midPrice(l: Pick<FnoLeg, "bid" | "ask">): number | null {
  return l.bid != null && l.ask != null && l.bid > 0 && l.ask >= l.bid ? (l.bid + l.ask) / 2 : null;
}

/** The latest last-trade time in the chain (ms), the yardstick for "old"; null when no contract reported one. */
export function freshestTrade(chain: FnoStrike[]): number | null {
  let best: number | null = null;
  for (const r of chain)
    for (const l of [r.ce, r.pe]) {
      const t = l.lastTrade ? Date.parse(l.lastTrade) : NaN;
      if (Number.isFinite(t) && (best == null || t > best)) best = t;
    }
  return best;
}

/** Why a contract's price is shaky ("" when it isn't). Unknown trade time is never read as stale. */
export function legDoubts(l: FnoLeg, freshestMs: number | null): string[] {
  const out: string[] = [];
  const mid = midPrice(l);
  if (mid == null) out.push("no two-sided bid and ask");
  else if (((l.ask as number) - (l.bid as number)) / mid > WIDE_SPREAD) out.push(`wide bid-ask spread (${((((l.ask as number) - (l.bid as number)) / mid) * 100).toFixed(1)}%)`);
  const t = l.lastTrade ? Date.parse(l.lastTrade) : NaN;
  if (freshestMs != null && Number.isFinite(t) && freshestMs - t > STALE_TRADE_MS) {
    out.push(`last trade ${Math.round((freshestMs - t) / 60_000)} minutes older than the chain's latest`);
  }
  return out;
}

/* ------------------------------------------------ the forward the options imply ---- */

/**
 * ASSUMPTION, not a rule of the exchange: the range the yearly carry (r − q) of the index forward is taken to sit in, 3% to 10%. It is
 * set from what the futures showed on 4 Dec 2026: the NIFTY futures priced 7.5% (29 Dec), 8.1% (25 Jan) and 8.3% (23 Feb) over the index
 * close, against the 5.2% (6.5% less 1.3%) the Costs fields assume. A forward the options imply inside this band is read as the market's
 * carry being different from the Costs fields, not as something to warn about. Revisit the band when rates move.
 */
export const CARRY_BAND_LOW = 0.03;
export const CARRY_BAND_HIGH = 0.1;
/** Slack added to each end of the band's forward, as a share of the level: 0.05%, about 13 points on Nifty at 25,700. */
export const FORWARD_NOISE = 0.0005;
/** The parity forwards of the five strikes nearest the money agree when they span no more than this share of the level: 0.02%, about 5 points. */
export const PARITY_AGREE = 0.0002;
/** The chain's latest trade and the index's last update are called mismatched in time when they are further apart than this. */
export const TIME_MISMATCH_MS = 30 * 60_000;
/** Said in front of every warning from this check; the strike comparison shows it once for the whole chain. */
export const FORWARD_WARNING = "option prices may not match the index level";

export type ForwardVerdict =
  /** the options' forward is inside the carry band, or too close to call: nothing to say */
  | "consistent"
  /** the options agree with each other and are fresh, but their forward is outside the carry band: priced off their own forward, said in a note */
  | "offset"
  /** the parity estimates differ from one another: the prices may not belong to the same moment, so the volatilities are in doubt */
  | "disagree"
  /** the chain's latest trade and the index's last update are far apart in time */
  | "stale";

export interface ForwardCheck {
  /** the forward the option prices themselves imply, by put-call parity (the median of the five nearest strikes) */
  impliedForward: number;
  /** spot grown at the model's rate and dividend yield */
  modelForward: number;
  /** impliedForward − modelForward, in index points */
  gapPoints: number;
  /** highest less lowest of the five parity forwards, in points */
  spreadPoints: number;
  /** minutes between the chain's latest trade and the index's last update (positive: the chain is older); null when either time is unknown */
  minutesApart: number | null;
  verdict: ForwardVerdict;
  /**
   * The dividend yield (a fraction) that makes the model's forward equal the options' own: with it, a call and a put at one strike read the
   * same volatility. Meaningful when the verdict is "offset"; the engine prices the options with it then, and never otherwise.
   */
  optionsQ: number;
  /** the neutral note, only for "offset": measured numbers, no cause */
  note: string | null;
  /** the warning, only for "disagree" and "stale" */
  warning: string | null;
}

/**
 * Do the option prices describe a forward the model can reproduce? Put-call parity at the strikes nearest the money gives the forward the
 * options imply. Three things can be true:
 *
 *  - the five parity forwards disagree with one another, or the chain's latest trade is far from the index's last update in time: the
 *    prices may not belong together, so the implied volatilities are in doubt. This is the only time it warns ("disagree", "stale");
 *  - they agree and are fresh, and the forward is inside the carry band (`CARRY_BAND_LOW` to `CARRY_BAND_HIGH`, plus a little noise): the
 *    Costs fields' rate is just one value in a plausible range, nothing is said ("consistent");
 *  - they agree and are fresh, but the forward is outside the band: the options say something the rate fields cannot, and a call and a
 *    put at one strike would read different volatilities if priced off spot. The engine then prices them off the options' own forward
 *    (`optionsQ`) and a note states the two numbers ("offset"). No cause is claimed.
 *
 * NOT EXPLAINED: on Friday 4 Dec 2026 the 8 Dec (weekly) options implied a forward 53.9 points above the Nifty close; carry at the futures'
 * 7.5% would be 21, and 15 Dec and 8 Dec each leave about 28 to 33 points over. The futures curve cannot say whether that is something
 * about weekly options or about how the index closes. This code does not explain it; it only prices consistently and says the numbers.
 *
 * `snap.spot` is the level the option prices were quoted at (the chain's own underlying); `indexSpot` is the index quote, which the note
 * measures from when the two differ.
 */
export function chainForwardCheck(
  snap: Pick<FnoSnapshot, "spot" | "chain"> & { feedAsOf?: string | null },
  r: number,
  q: number,
  dte: number,
  indexSpot?: number
): ForwardCheck | null {
  const T = dte / 365;
  if (!(T > 0) || !(snap.spot > 0)) return null;
  const px = (l: FnoLeg) => midPrice(l) ?? (l.ltp > 0 ? l.ltp : null);
  const ests: number[] = [];
  const near = [...snap.chain].sort((a, b) => Math.abs(a.strike - snap.spot) - Math.abs(b.strike - snap.spot)).slice(0, 5);
  for (const row of near) {
    const c = px(row.ce), p = px(row.pe);
    if (c != null && p != null) ests.push(row.strike + Math.exp(r * T) * (c - p));
  }
  if (ests.length < 2) return null;
  ests.sort((a, b) => a - b);
  const S = snap.spot;
  const impliedForward = ests[Math.floor(ests.length / 2)];
  const modelForward = S * Math.exp((r - q) * T);
  const gapPoints = impliedForward - modelForward;
  const spreadPoints = ests[ests.length - 1] - ests[0];

  const spotAt = snap.feedAsOf ? Date.parse(snap.feedAsOf) : NaN;
  const tradeAt = freshestTrade(snap.chain);
  const minutesApart = Number.isFinite(spotAt) && tradeAt != null ? Math.round((spotAt - tradeAt) / 60_000) : null;

  const noise = S * FORWARD_NOISE;
  const outsideBand = impliedForward < S * Math.exp(CARRY_BAND_LOW * T) - noise || impliedForward > S * Math.exp(CARRY_BAND_HIGH * T) + noise;
  const verdict: ForwardVerdict =
    minutesApart != null && Math.abs(minutesApart) * 60_000 > TIME_MISMATCH_MS
      ? "stale"
      : spreadPoints > S * PARITY_AGREE
        ? "disagree"
        : outsideBand
          ? "offset"
          : "consistent";

  const pts = (v: number) => Math.round(Math.abs(v)).toLocaleString("en-IN");
  const from = indexSpot ?? S;
  const above = impliedForward - from;
  const carry = modelForward - S;
  return {
    impliedForward,
    modelForward,
    gapPoints,
    spreadPoints,
    minutesApart,
    verdict,
    optionsQ: r - Math.log(impliedForward / S) / T,
    note:
      verdict === "offset"
        ? `The options imply a forward ${pts(above)} points ${above >= 0 ? "above" : "below"} the index; carry at the assumed rate would be ${carry < 0 ? "−" : ""}${pts(carry)} points.`
        : null,
    warning:
      verdict === "stale"
        ? `${FORWARD_WARNING}: the chain's latest trade is ${Math.abs(minutesApart as number)} minutes ${(minutesApart as number) > 0 ? "older" : "newer"} than the index's last update, so implied volatility may read wrong`
        : verdict === "disagree"
          ? `${FORWARD_WARNING}: the parity forwards near the money span ${pts(spreadPoints)} points, so implied volatility may read wrong`
          : null,
  };
}

/** The check on a snapshot, with the chain's own underlying level as the base, and the time of the index's last update. */
export const snapshotForward = (snap: FnoSnapshot, r: number, q: number, dte: number): ForwardCheck | null =>
  chainForwardCheck({ spot: snap.chainSpot ?? snap.spot, chain: snap.chain, feedAsOf: snap.feedAsOf }, r, q, dte, snap.spot);

/**
 * A lookup into the chain for the analyzer. The price is the middle of the bid and ask when both are there (a last trade can be
 * minutes old and can even sit outside the bid-ask), else the last trade. `low` says why the price should be trusted less: a
 * wide spread, no two-sided quote, an old last trade, or (with `ctx`) the options disagreeing with one another about the forward, or the chain being far in time from the index quote. Null if the
 * contract has no price at all.
 */
export function quoteFromSnapshot(snap: FnoSnapshot | null, ctx?: { r: number; q: number; dte: number }): QuoteLookup | undefined {
  if (!snap || snap.source === "simulated") return undefined; // simulated prices are never used as "chain" prices
  const byStrike = new Map(snap.chain.map((r) => [r.strike, r]));
  const freshest = freshestTrade(snap.chain);
  // option prices relate to the chain's own underlying level, so the parity check is made against that, not the index quote
  // (only a warning comes out of it: an offset the options agree on is priced off their own forward, by the market the analyzer is given)
  const syncNote = ctx ? (snapshotForward(snap, ctx.r, ctx.q, ctx.dte)?.warning ?? null) : null;
  return (type, strike) => {
    const leg = byStrike.get(strike)?.[type === "CE" ? "ce" : "pe"];
    if (!leg) return null;
    const mid = midPrice(leg);
    const price = mid ?? leg.ltp;
    if (!(price > 0)) return null;
    const doubts = [...legDoubts(leg, freshest), ...(syncNote ? [syncNote] : [])];
    return { ltp: price, iv: leg.iv, basis: mid != null ? "mid" : "last", ...(doubts.length ? { low: doubts.join("; ") } : {}) };
  };
}
