import { BUILDUP_ORDER, chainStats, legBuildup, type Buildup, type ChainRow, type OptionLeg } from "@/lib/options";

/**
 * The numbers behind the open-interest-change chart on the Buildup page: one bar per strike and side near the money, an overview of the
 * whole chain, and the strikes with the most open interest on each side. Everything comes from the rows the option chain already returns
 * (open interest, the previous session's open interest, the last price, the previous close and the volume); nothing is estimated.
 */

/** One side of one strike. `kind` is null when the contract does not trade enough to be classed (see isLiquid in lib/options) or its price did not move. */
export interface OiBar {
  /** open interest now minus the previous session's, in contracts */
  oiChange: number;
  kind: Buildup | null;
}

export interface OiStrike {
  strike: number;
  isAtm: boolean;
  call: OiBar | null;
  put: OiBar | null;
  /** the strike with the most call open interest in the whole chain (the level often read as resistance) */
  mostCallOi: boolean;
  /** the strike with the most put open interest in the whole chain (the level often read as support) */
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
  /** contracts in each buildup state, over the whole chain */
  calls: Record<Buildup, number>;
  puts: Record<Buildup, number>;
  /** the strike with the most open interest on each side, and how much; null when the chain has none */
  mostCallOi: { strike: number; oi: number } | null;
  mostPutOi: { strike: number; oi: number } | null;
}

export interface OiChart {
  /** ascending by strike */
  strikes: OiStrike[];
  /** the largest absolute change shown, the scale of the bars; 0 when every bar is flat */
  maxAbs: number;
  /** the last strike at or below the spot; the spot is drawn between it and the next. null when the spot is under every strike shown */
  spotAfter: number | null;
  overview: OiOverview;
}

const zeroCounts = (): Record<Buildup, number> => ({ "long-buildup": 0, "short-covering": 0, "short-buildup": 0, "long-unwinding": 0 });

/** A contract's change needs both open-interest figures from the feed; with either missing there is no change to draw. */
function bar(leg: OptionLeg): OiBar | null {
  if (!(leg.oi > 0) || !(leg.prevOi > 0)) return null;
  return { oiChange: leg.oi - leg.prevOi, kind: legBuildup(leg).kind };
}

/** `window` strikes each side of the money (the heatmap's 6 by default). Null for a chain with no rows. */
export function oiChangeChart(rows: ChainRow[], spot: number, window = 6): OiChart | null {
  const stats = chainStats(rows, spot);
  if (!stats) return null;
  const atmIdx = rows.findIndex((r) => r.strike === stats.atmStrike);
  const mostCall = stats.topCalls[0] ?? null;
  const mostPut = stats.topPuts[0] ?? null;

  const strikes: OiStrike[] = rows.slice(Math.max(0, atmIdx - window), atmIdx + window + 1).map((r) => ({
    strike: r.strike,
    isAtm: r.strike === stats.atmStrike,
    call: bar(r.call),
    put: bar(r.put),
    mostCallOi: mostCall?.strike === r.strike,
    mostPutOi: mostPut?.strike === r.strike,
  }));
  const maxAbs = strikes.reduce((m, s) => Math.max(m, Math.abs(s.call?.oiChange ?? 0), Math.abs(s.put?.oiChange ?? 0)), 0);
  const below = strikes.filter((s) => s.strike <= spot);
  const spotAfter = below.length ? below[below.length - 1].strike : null;

  let netCall = 0;
  let netPut = 0;
  let callStrikes = 0;
  let putStrikes = 0;
  const calls = zeroCounts();
  const puts = zeroCounts();
  for (const r of rows) {
    const c = bar(r.call);
    if (c) {
      netCall += c.oiChange;
      callStrikes += 1;
      if (c.kind) calls[c.kind] += 1;
    }
    const p = bar(r.put);
    if (p) {
      netPut += p.oiChange;
      putStrikes += 1;
      if (p.kind) puts[p.kind] += 1;
    }
  }
  return {
    strikes,
    maxAbs,
    spotAfter,
    overview: {
      netCallOiChange: callStrikes ? netCall : null,
      netPutOiChange: putStrikes ? netPut : null,
      spot,
      atmStrike: stats.atmStrike,
      callStrikes,
      putStrikes,
      calls,
      puts,
      mostCallOi: mostCall,
      mostPutOi: mostPut,
    },
  };
}

/** The number of contracts in a state table, for a caption. */
export const stateTotal = (c: Record<Buildup, number>): number => BUILDUP_ORDER.reduce((s, k) => s + c[k], 0);
