import type { ChainRow } from "./options";

/**
 * The strikes with the most open interest, read from one expiry's chain: the highest call OI at or above the spot and the highest put OI at or below it, each within a
 * window around the spot. Pure, so a test can set the spot, the IV and the days.
 *
 * What this is not: a price floor or a ceiling. It says where the most contracts are open, nothing about where a price will stop, so the wording never calls a
 * strike "support" or "resistance". (An earlier reading took the second-highest OI over the whole chain, whichever side of the spot it was on and however far away.)
 *
 * The window is two one-standard-deviation moves to expiry, spot x ATM IV x sqrt(days / 365), twice, as a share of the spot: wide enough to hold the strikes people
 * trade, narrow enough that a strike from the far end of the chain is never shown as a level. It is never narrower than 1.5% or wider than 8%, and with no ATM IV
 * it is a fixed 3%.
 */
export const WINDOW_FLOOR_PCT = 1.5;
export const WINDOW_CAP_PCT = 8;
export const WINDOW_FALLBACK_PCT = 3;

export const LEVELS_NOTE = "Where the most contracts are open. Not a price floor or ceiling.";
export const NO_LEVEL_REASON = "No open interest within the usual range";

/** the expiry's last moment: the market closes at 15:30 IST on the day */
const EXPIRY_CLOSE = "T15:30:00+05:30";

/** Days from `nowMs` to the close of the expiry day (a fraction; 0 once it has passed or for a date that is not one). */
export function daysToExpiryAt(expiry: string, nowMs: number): number {
  const t = Date.parse(`${expiry}${EXPIRY_CLOSE}`);
  return Number.isFinite(t) && Number.isFinite(nowMs) ? Math.max(0, (t - nowMs) / 86_400_000) : 0;
}

export interface OiWindow {
  /** how far either side of the spot is read, as a per cent of the spot */
  pct: number;
  /** "iv": worked out from the ATM IV; "fallback": the ATM IV is not there, so the fixed window */
  basis: "iv" | "fallback";
}

/** The window around the spot: `atmIv` is in per cent (13.26 is 13.26%). */
export function oiWindow(atmIv: number | null | undefined, days: number): OiWindow {
  if (atmIv == null || !Number.isFinite(atmIv) || atmIv <= 0 || !Number.isFinite(days)) return { pct: WINDOW_FALLBACK_PCT, basis: "fallback" };
  // atmIv is a per cent, so this is a per cent of the spot too
  const twoSd = 2 * atmIv * Math.sqrt(Math.max(0, days) / 365);
  return { pct: Math.min(WINDOW_CAP_PCT, Math.max(WINDOW_FLOOR_PCT, twoSd)), basis: "iv" };
}

export interface OiLevelRead {
  strike: number;
  oi: number;
  /** the strike's distance from the spot, in per cent of the spot: above is positive */
  pct: number;
}

export interface OiSide {
  /** the highest open interest in the window on this side of the spot; null when there is none */
  top: OiLevelRead | null;
  /** the next highest, shown as a smaller line */
  second: OiLevelRead | null;
}

export interface OiLevels {
  window: OiWindow;
  call: OiSide;
  put: OiSide;
}

/**
 * Calls only at or above the spot, puts only at or below it, both within the window; the highest open interest first, a tie going to the strike nearer the spot.
 * Null for a spot that is not a price. A side with nothing in the window has no level (never a far-away strike in its place).
 */
export function oiLevels(rows: readonly ChainRow[], spot: number, atmIv: number | null | undefined, days: number): OiLevels | null {
  if (!(spot > 0) || !Number.isFinite(spot)) return null;
  const window = oiWindow(atmIv, days);
  const side = (kind: "call" | "put"): OiSide => {
    const reads: OiLevelRead[] = [];
    for (const r of rows) {
      const oi = kind === "call" ? r.call.oi : r.put.oi;
      if (!(oi > 0)) continue;
      const pct = ((r.strike - spot) / spot) * 100;
      if (kind === "call" ? pct < 0 : pct > 0) continue;
      if (Math.abs(pct) > window.pct) continue;
      reads.push({ strike: r.strike, oi, pct });
    }
    reads.sort((a, b) => b.oi - a.oi || Math.abs(a.pct) - Math.abs(b.pct) || a.strike - b.strike);
    return { top: reads[0] ?? null, second: reads[1] ?? null };
  };
  return { window, call: side("call"), put: side("put") };
}

/** "0.9% above", "2.9% below", or "at the spot" when it rounds to nothing. */
export function distanceText(pct: number): string {
  if (!Number.isFinite(pct) || Math.abs(pct) < 0.05) return "at the spot";
  return `${Math.abs(pct).toFixed(1)}% ${pct > 0 ? "above" : "below"}`;
}

/**
 * The one short line that says how far from the spot the strikes were read. How the range is worked out (two standard deviations to expiry, from the ATM IV)
 * is in the FAQ ("What are Highest call OI and Highest put OI?"), which the screens link to; when the ATM IV is missing the line says why the range is fixed.
 */
export function windowText(w: OiWindow): string {
  return w.basis === "iv"
    ? `Read within ${w.pct.toFixed(1)}% of the spot either way.`
    : `Read within ${WINDOW_FALLBACK_PCT}% of the spot either way: the ATM IV is not available, so the range is fixed.`;
}

/** The one line of the closed Levels row (put first, as the row has always had it). */
export function levelsLine(l: OiLevels): string {
  return `Highest put OI ${l.put.top?.strike ?? "--"} · Highest call OI ${l.call.top?.strike ?? "--"}`;
}
