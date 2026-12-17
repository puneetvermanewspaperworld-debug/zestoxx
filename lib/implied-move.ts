import { atmRow, type ChainRow } from "./options";

/**
 * The implied move: what the at-the-money straddle for the chosen expiry costs, the call and the put at the strike nearest the spot, bought together. It is
 * what the options market is charging for a move of the underlying either way by that expiry, so it is a rough size of the move the prices allow for, not a
 * forecast of where the price will go. The basis is stated with the figure; nothing stands in for a price that is missing. Pure.
 */
export interface ImpliedMove {
  /** the at-the-money strike: the one nearest the spot */
  strike: number;
  call: number;
  put: number;
  /** call + put, in rupees */
  straddle: number;
  /** the straddle as a share of the spot, in per cent */
  pct: number;
  /** the spot the strike was chosen against */
  spot: number;
  /** the spot less and plus the straddle: the span the prices allow for */
  low: number;
  high: number;
}

/** The implied move from one expiry's rows, or null when there is no at-the-money strike or either of its two prices is missing (a leg that has not traded). */
export function impliedMove(rows: readonly ChainRow[], spot: number): ImpliedMove | null {
  if (!(spot > 0)) return null;
  const atm = atmRow(rows as ChainRow[], spot);
  if (!atm) return null;
  const call = atm.call.ltp;
  const put = atm.put.ltp;
  if (!(call > 0) || !(put > 0) || !Number.isFinite(call) || !Number.isFinite(put)) return null;
  const straddle = call + put;
  return { strike: atm.strike, call, put, straddle, pct: (straddle / spot) * 100, spot, low: spot - straddle, high: spot + straddle };
}

const money = (n: number): string => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const level = (n: number): string => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });

/** "±₹312.40 (±1.26%)": the figure on the screen */
export const impliedMoveFigure = (m: ImpliedMove): string => `±₹${money(m.straddle)} (±${m.pct.toFixed(2)}%)`;

/** The basis, in words: which strike, which prices, which expiry, and what the figure is not. */
export function impliedMoveBasis(m: ImpliedMove, expiryText: string): string {
  return `The ${level(m.strike)} straddle for the ${expiryText} expiry: call ₹${money(m.call)} + put ₹${money(m.put)} = ₹${money(m.straddle)}, ${m.pct.toFixed(2)}% of the spot of ${level(m.spot)}. That is the move, either way, the option prices allow for by that expiry (about ${level(m.low)} to ${level(m.high)}); it is not a forecast.`;
}

/** Why there is no figure. */
export const NO_IMPLIED_MOVE = "Needs a price for both the call and the put at the at-the-money strike";
export const SIMULATED_NO_FIGURE = "Not shown for a simulated chain";
