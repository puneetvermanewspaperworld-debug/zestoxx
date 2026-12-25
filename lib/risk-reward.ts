/**
 * Risk and reward on a premium. You enter at a price (an option's premium, or a strategy's net premium per unit); a stop-loss price is where you would
 * get out if it goes against you, a target price where you would take the profit. With a risk:reward ratio and either of the two, the other follows.
 * Max loss and max profit are the price differences times the quantity (lots times the lot size), before charges. Nothing here places anything.
 *
 *   long  (you paid the premium): stop-loss below the entry, target above it
 *   short (you received it):      stop-loss above the entry, target below it
 */

export type Side = "long" | "short";
export type RatioChoice = "1:1" | "1:2" | "1:3" | "custom";
export const RATIO_CHOICES: RatioChoice[] = ["1:1", "1:2", "1:3", "custom"];

/** the reward for each 1 of risk: 1:2 is 2 */
export function ratioValue(choice: RatioChoice, custom: number | null): number | null {
  if (choice === "1:1") return 1;
  if (choice === "1:2") return 2;
  if (choice === "1:3") return 3;
  return custom != null && Number.isFinite(custom) && custom > 0 ? custom : null;
}

const round = (n: number): number => Math.round(n * 100) / 100;

/** The target that goes with a stop-loss at a ratio; null when the stop-loss is on the wrong side of the entry (or the ratio is not usable). */
export function targetFor(entry: number, side: Side, stop: number, ratio: number | null): number | null {
  if (ratio == null || !(ratio > 0) || !Number.isFinite(stop)) return null;
  const risk = side === "long" ? entry - stop : stop - entry;
  if (!(risk > 0)) return null;
  const t = side === "long" ? entry + ratio * risk : entry - ratio * risk;
  return t > 0 ? round(t) : null;
}

/** The stop-loss that goes with a target at a ratio; null when the target is on the wrong side of the entry (or the ratio is not usable). */
export function stopFor(entry: number, side: Side, target: number, ratio: number | null): number | null {
  if (ratio == null || !(ratio > 0) || !Number.isFinite(target)) return null;
  const reward = side === "long" ? target - entry : entry - target;
  if (!(reward > 0)) return null;
  const s = side === "long" ? entry - reward / ratio : entry + reward / ratio;
  return s > 0 ? round(s) : null;
}

/** What is wrong with a stop-loss or a target, in words, or null when it is on the right side of the entry. */
export function sideProblem(entry: number, side: Side, kind: "stop" | "target", price: number): string | null {
  if (!Number.isFinite(price) || price <= 0) return "Enter a price above zero.";
  const below = kind === "stop" ? side === "long" : side === "short";
  if (below && !(price < entry)) return `A ${kind === "stop" ? "stop-loss" : "target"} for this trade must be below the entry price of ${round(entry)}.`;
  if (!below && !(price > entry)) return `A ${kind === "stop" ? "stop-loss" : "target"} for this trade must be above the entry price of ${round(entry)}.`;
  return null;
}

export interface RiskReward {
  /** the most lost if it is exited at the stop-loss, before charges (a positive amount) */
  maxLoss: number;
  /** the most made if it is exited at the target, before charges */
  maxProfit: number;
  /** reward for each 1 of risk */
  ratio: number;
  /** the premium at which it neither gains nor loses, before charges: the entry price */
  breakeven: number;
}

/** The numbers for a stop-loss and a target together; null while either is missing or on the wrong side of the entry. */
export function riskReward(entry: number, side: Side, stop: number, target: number, qty: number): RiskReward | null {
  if (!(entry > 0) || !(qty > 0)) return null;
  if (sideProblem(entry, side, "stop", stop) || sideProblem(entry, side, "target", target)) return null;
  const risk = Math.abs(entry - stop);
  const reward = Math.abs(target - entry);
  return { maxLoss: risk * qty, maxProfit: reward * qty, ratio: reward / risk, breakeven: entry };
}

/**
 * The entry price per unit of a set of option legs, and the side, when they can be read as one position: every leg has the same quantity, and the
 * premium paid and received do not cancel. A strategy whose legs differ in quantity has no single entry price, so it gets none.
 */
export function entryOf(legs: { qty: number; amount: number }[], net: number): { entry: number; qty: number; side: Side } | null {
  if (legs.length === 0 || !(Math.abs(net) > 0.005)) return null;
  const qty = legs[0].qty;
  if (!(qty > 0) || legs.some((l) => l.qty !== qty)) return null;
  return { entry: Math.abs(net) / qty, qty, side: net > 0 ? "long" : "short" };
}

/** The legs of the analyzer, as far as one entry price goes: the side, the quantity (lots times the lot size) and the price per unit the leg is entered at. */
export interface EntryLeg {
  side: "B" | "S";
  qty: number;
  entry: number;
  isOpt: boolean;
}

export type Position = { kind: "ok"; entry: number; qty: number; side: Side; instrument: "premium" | "futures" } | { kind: "none"; why: "quantities" | "mixed" | "cancel" | "price" | "empty" };

/**
 * The trade the analyzer holds, read as one position with one entry price per unit: the net premium over the quantity for options, the futures price for
 * a futures leg. It has one when every leg has the same quantity (a spread, a straddle with the same lots on both sides and a single option are all
 * "one position": the entry is what the package costs, or brings in, per unit). It has none when the legs have different quantities, when futures and
 * options are mixed (a premium and a futures price are not the same kind of price), when what is paid and received cancel, or when there is no price.
 */
export function positionOf(legs: EntryLeg[]): Position {
  if (legs.length === 0) return { kind: "none", why: "empty" };
  const qty = legs[0].qty;
  if (!(qty > 0) || legs.some((l) => l.qty !== qty)) return { kind: "none", why: "quantities" };
  if (legs.some((l) => l.isOpt !== legs[0].isOpt)) return { kind: "none", why: "mixed" };
  if (legs.some((l) => !(l.entry > 0))) return { kind: "none", why: "price" };
  const net = legs.reduce((s, l) => s + (l.side === "B" ? 1 : -1) * l.entry * l.qty, 0);
  if (!(Math.abs(net) > 0.005)) return { kind: "none", why: "cancel" };
  return { kind: "ok", entry: Math.abs(net) / qty, qty, side: net > 0 ? "long" : "short", instrument: legs[0].isOpt ? "premium" : "futures" };
}
