import type { OpenOrder, StopTrail } from "./types";
import { TOO_CLOSE } from "./stops";

/**
 * A trailing stop-loss: a stop-loss that follows the price up and never back down.
 *
 *   The rule      the stop sits one trail distance below the HIGHEST price seen since the stop was placed (the price when it was placed, or
 *                 any later live price Zestoxx saw while it was open). When a new high is seen the stop is raised to (high - distance), rounded
 *                 DOWN to the exchange's tick size, and only if that is above the stop it has now. It is never lowered: a price that falls
 *                 leaves it where it is, and the stop-loss sells when the price falls to it, exactly like an ordinary stop-loss (lib/stops.ts).
 *   The distance  a fixed amount in rupees, or a percentage of the highest price seen (so it widens as the price rises).
 *   Gaps          the check of a price against the stop happens FIRST (a price that has fallen to or past the stop sells, at that price, and the
 *                 stop is not moved), then the high is updated. So a gap up lifts the stop to the new high's level in one step, and a gap down
 *                 through the stop sells at the price it opened at, as an ordinary stop-loss does.
 *   Limits        a trailing stop-loss is a stop-loss at the market (SL-M): it carries no limit price.
 *   Away          it is simulated and it moves only while Zestoxx is open and has a live price: while the app is shut the stop stays at its last
 *                 level (the next visit checks the candles since it last moved, against that level).
 * Plain functions, so each rule can be tested by itself; the provider wires them to the live prices.
 */

/** The tick size used when the exchange's own is not known (the same 5 paise the chart rounds to). */
export const DEFAULT_TICK = 0.05;

const SCALE = 1_000_000;

/** `x` rounded DOWN to a multiple of `tick`, worked in whole millionths of a rupee so a price like 295.35 does not become 295.3499999. */
export function floorToTick(x: number, tick: number): number {
  const t = Math.round(tick * SCALE);
  if (!(t > 0) || !Number.isFinite(x)) return x;
  const steps = Math.floor(Math.round(x * SCALE) / t);
  return (steps * t) / SCALE;
}

/** How far below the highest price the stop sits, for this trail. */
export const trailDistance = (t: Pick<StopTrail, "by" | "amount">, high: number): number => (t.by === "percent" ? (high * t.amount) / 100 : t.amount);

/** Where a trailing stop sits for a highest price: (high - distance), rounded down to the tick. */
export const trailLevel = (t: Pick<StopTrail, "by" | "amount" | "tick">, high: number): number => floorToTick(high - trailDistance(t, high), t.tick);

/** The error for a trail that cannot be placed, or null. The level it gives is then checked like any stop-loss (stopError). */
export function trailError(o: { by: "rupees" | "percent"; amount: number; price: number; tick: number }): string | null {
  if (!(o.amount > 0) || !Number.isFinite(o.amount)) return o.by === "percent" ? "Enter how many percent to trail by, above 0." : "Enter how many rupees to trail by, above 0.";
  if (o.by === "percent" && o.amount >= 100) return "A trail of 100% or more would put the stop-loss at or below 0. Enter a smaller percentage.";
  if (!(o.price > 0)) return "There is no price for this symbol to place a stop-loss against.";
  const level = trailLevel({ by: o.by, amount: o.amount, tick: o.tick }, o.price);
  if (!(level > 0)) return "The stop-loss would be at or below 0. Enter a smaller amount to trail by.";
  if (level >= o.price || (o.price - level) / o.price < TOO_CLOSE) return "That trail is too close to the price now: the stop-loss would fire at once. Trail by a little more.";
  return null;
}

/** A new trailing stop's saved state, starting from the price now. */
export const startTrail = (o: { by: "rupees" | "percent"; amount: number; tick: number; price: number; now: number }): StopTrail => ({ by: o.by, amount: o.amount, tick: o.tick, high: o.price, at: o.now });

export interface TrailMove {
  /** the order's new trail state (the highest price seen, and when it was last moved) */
  trail: StopTrail;
  /** the order's trigger after the move (unchanged when only the highest price moved) */
  trigger: number;
  /** the stop was raised (not only the high) */
  raised: boolean;
}

/**
 * What one live price does to a trailing stop. Null when nothing changes (the price is not a new high). Call it AFTER the stop has been checked
 * against the price (decideTick said "wait"): a price that has reached the stop is a sale, not a move. The trigger only ever goes up.
 */
export function trailStep(o: Pick<OpenOrder, "limitPrice" | "trail">, price: number, now: number): TrailMove | null {
  const t = o.trail;
  if (!t || !(price > 0) || !Number.isFinite(price)) return null;
  if (price <= t.high) return null;
  const level = trailLevel(t, price);
  const raised = level > o.limitPrice;
  return { trail: { ...t, high: price, at: now }, trigger: raised ? level : o.limitPrice, raised };
}

/** The order with a move applied (an unchanged order if there is none). */
export function applyTrail<T extends OpenOrder>(o: T, move: TrailMove | null): T {
  return move && o.trail ? { ...o, limitPrice: move.trigger, trail: move.trail } : o;
}

/** True for a stop-loss that trails. */
export const isTrailing = (o: Pick<OpenOrder, "side" | "trigger" | "trail">): boolean => o.side === "sell" && o.trigger === "below" && o.trail != null;

/** "₹5.00" or "2%": the distance, as the person set it. */
export function trailAmountText(t: Pick<StopTrail, "by" | "amount">): string {
  return t.by === "percent" ? `${+t.amount.toFixed(2)}%` : `₹${t.amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The first candle time worth looking at on the next visit: after the order was placed and after the last time its stop moved. */
export const watchedFrom = (o: Pick<OpenOrder, "placedAtMs" | "trail">): number => Math.max(o.placedAtMs ?? 0, o.trail?.at ?? 0);

/** A trail saved as JSON text, back as an object; undefined for text that is not a valid trail (the stop-loss then simply does not trail). */
export function parseTrail(text: unknown): StopTrail | undefined {
  if (typeof text !== "string" || text.length > 400) return undefined;
  try {
    const t: unknown = JSON.parse(text);
    return validTrail(t) ? { by: t.by, amount: t.amount, tick: t.tick, high: t.high, at: t.at } : undefined;
  } catch {
    return undefined;
  }
}

/** Validity of a saved trail (what the portfolio route accepts). */
export function validTrail(t: unknown): t is StopTrail {
  if (!t || typeof t !== "object") return false;
  const o = t as Record<string, unknown>;
  return (
    (o.by === "rupees" || o.by === "percent") &&
    typeof o.amount === "number" && Number.isFinite(o.amount) && o.amount > 0 && (o.by === "rupees" || o.amount < 100) &&
    typeof o.tick === "number" && Number.isFinite(o.tick) && o.tick > 0 && o.tick <= 1000 &&
    typeof o.high === "number" && Number.isFinite(o.high) && o.high > 0 &&
    typeof o.at === "number" && Number.isFinite(o.at) && o.at >= 0
  );
}
