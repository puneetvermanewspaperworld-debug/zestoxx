import { BUILDUP_ORDER, atmRow, legBuildup, type Buildup, type ChainRow, type OptionLeg } from "@/lib/options";
import { oiLevels, type OiLevels } from "@/lib/oi-levels";

/**
 * The numbers behind the open-interest change chart on the Buildup page: one pair of bars per strike near the money, an overview of the same
 * strikes, and the strikes with the most call and put open interest among them. Everything comes from the rows it is given (the option chain's
 * rows for "since the previous close", or the rows /api/buildup-window builds from the per-minute candles for a chosen window): open interest and
 * the open interest it started from, the last price and the price it started from, and the volume. Nothing is estimated.
 */

/** How many strikes each side of the money the chart, the overview and the table cover. The same band /api/buildup-window reads. */
export const BAND = 12;

/** One side of one strike. `kind` is null when the contract has hardly traded (see isLiquid in lib/options) or its price or open interest did not move. */
export interface OiBar {
  /** open interest at the end of the window minus its value at the start, in contracts */
  oiChange: number;
  /** open interest at the end of the window */
  oi: number;
  /** the premium's change over the same window in percent; null when either price is missing */
  priceChangePct: number | null;
  kind: Buildup | null;
}

export interface OiStrike {
  strike: number;
  isAtm: boolean;
  call: OiBar | null;
  put: OiBar | null;
  /** the strike with the highest call open interest among those drawn */
  mostCallOi: boolean;
  /** the strike with the highest put open interest among those drawn */
  mostPutOi: boolean;
}

export interface OiOverview {
  /** the sum of the call open-interest changes over every strike that has both figures; null when none has */
  netCallOiChange: number | null;
  netPutOiChange: number | null;
  spot: number;
  atmStrike: number;
  /** how many strikes were counted for the net figures, per side */
  callStrikes: number;
  putStrikes: number;
  /** contracts in each buildup state */
  calls: Record<Buildup, number>;
  puts: Record<Buildup, number>;
  /** the strike with the most open interest on each side at the end of the window, and how much; null when none has any */
  mostCallOi: { strike: number; oi: number } | null;
  mostPutOi: { strike: number; oi: number } | null;
  /** the same strikes read by the rule the Options page's Levels use (lib/oi-levels.ts), with the window they were read in and the next strike on each side */
  levels: OiLevels | null;
}

/**
 * The rule that names the "highest call OI" and "highest put OI" strikes: the one Options Levels use, so the two screens agree. `atmIv` is in per cent and `days`
 * runs to the expiry's close. `rows` is what the levels are read from: the whole chain for "since the previous close" (the chart itself draws only the band
 * around the money), and the chart's own rows for a time window (the minute data covers only the band).
 */
export interface LevelRule {
  atmIv: number | null | undefined;
  days: number;
  rows?: readonly ChainRow[];
}

export interface OiChart {
  /** ascending by strike */
  strikes: OiStrike[];
  /** the largest absolute change drawn; 0 when every bar is flat or missing */
  maxAbs: number;
  /** where the spot falls on the strike axis, in strikes from the first (0 is the first strike's centre); null when it is outside the strikes drawn */
  spotIndex: number | null;
  overview: OiOverview;
}

const zeroCounts = (): Record<Buildup, number> => ({ "long-buildup": 0, "short-covering": 0, "short-buildup": 0, "long-unwinding": 0 });

/** The strikes `each` either side of the one nearest the spot: the band every figure on the page is computed over. */
export function nearMoney(rows: ChainRow[], spot: number, each = BAND): ChainRow[] {
  const atm = atmRow(rows, spot);
  if (!atm) return [];
  const i = rows.indexOf(atm);
  return rows.slice(Math.max(0, i - each), i + each + 1);
}

/** A contract's change needs both open-interest figures; with either missing there is no change to draw. */
function bar(leg: OptionLeg): OiBar | null {
  if (!(leg.oi > 0) || !(leg.prevOi > 0)) return null;
  return {
    oiChange: leg.oi - leg.prevOi,
    oi: leg.oi,
    priceChangePct: leg.ltp > 0 && leg.prevClose > 0 ? ((leg.ltp - leg.prevClose) / leg.prevClose) * 100 : null,
    kind: legBuildup(leg).kind,
  };
}

/** `each` strikes either side of the money (the band). Null for no rows. Rows already cut to the band pass through unchanged. */
export function oiChangeChart(rows: ChainRow[], spot: number, each: number, rule: LevelRule): OiChart | null {
  const band = nearMoney(rows, spot, each);
  const atm = atmRow(band, spot);
  if (!atm) return null;
  // The strikes are the ones Options Levels name (calls at or above the spot, puts at or below it, inside the window around it, the nearer strike on a tie).
  // They used to be the most open interest among the strikes drawn on either side of the money, which could name a different strike on the same page.
  const levels = oiLevels(rule.rows ?? band, spot, rule.atmIv, rule.days);
  const pickTop = (t: { strike: number; oi: number } | null | undefined) => (t ? { strike: t.strike, oi: t.oi } : null);
  const mostCall = pickTop(levels?.call.top);
  const mostPut = pickTop(levels?.put.top);

  const strikes: OiStrike[] = band.map((r) => ({
    strike: r.strike,
    isAtm: r.strike === atm.strike,
    call: bar(r.call),
    put: bar(r.put),
    mostCallOi: mostCall?.strike === r.strike,
    mostPutOi: mostPut?.strike === r.strike,
  }));
  const maxAbs = strikes.reduce((m, s) => Math.max(m, Math.abs(s.call?.oiChange ?? 0), Math.abs(s.put?.oiChange ?? 0)), 0);

  let spotIndex: number | null = null;
  for (let i = 0; i < strikes.length; i++) {
    const a = strikes[i].strike;
    if (spot === a) spotIndex = i;
    else if (i + 1 < strikes.length && spot > a && spot < strikes[i + 1].strike) spotIndex = i + (spot - a) / (strikes[i + 1].strike - a);
    if (spotIndex != null) break;
  }

  let netCall = 0;
  let netPut = 0;
  let callStrikes = 0;
  let putStrikes = 0;
  const calls = zeroCounts();
  const puts = zeroCounts();
  for (const s of strikes) {
    if (s.call) {
      netCall += s.call.oiChange;
      callStrikes += 1;
      if (s.call.kind) calls[s.call.kind] += 1;
    }
    if (s.put) {
      netPut += s.put.oiChange;
      putStrikes += 1;
      if (s.put.kind) puts[s.put.kind] += 1;
    }
  }
  return {
    strikes,
    maxAbs,
    spotIndex,
    overview: {
      netCallOiChange: callStrikes ? netCall : null,
      netPutOiChange: putStrikes ? netPut : null,
      spot,
      atmStrike: atm.strike,
      callStrikes,
      putStrikes,
      calls,
      puts,
      mostCallOi: mostCall,
      mostPutOi: mostPut,
      levels,
    },
  };
}

/** The number of contracts in a state table, for a caption. */
export const stateTotal = (c: Record<Buildup, number>): number => BUILDUP_ORDER.reduce((s, k) => s + c[k], 0);

/**
 * A vertical axis through zero: "nice" ticks (1, 2 or 5 times a power of ten) from at or below the lowest value to at or above the highest, with
 * zero always inside. Null when there is nothing to scale (every value zero).
 */
export function niceScale(lo: number, hi: number, target = 4): { ticks: number[]; lo: number; hi: number } | null {
  const min = Math.min(0, lo);
  const max = Math.max(0, hi);
  if (!(max - min > 0)) return null;
  const raw = (max - min) / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  return { ticks, lo: start, hi: end };
}

/** A short label for an axis: "−2.5 L", "80k", "0" (a lakh is 1,00,000, a crore 1,00,00,000). */
export function fmtAxisOi(n: number): string {
  if (n === 0) return "0";
  const a = Math.abs(n);
  const trim = (x: number) => String(Number(x.toFixed(2)));
  const s = a >= 1e7 ? `${trim(a / 1e7)} Cr` : a >= 1e5 ? `${trim(a / 1e5)} L` : a >= 1e3 ? `${trim(a / 1e3)}k` : String(Math.round(a));
  return (n < 0 ? "−" : "+") + s;
}
