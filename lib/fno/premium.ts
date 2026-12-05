import { evaluate, type Market, type PreparedLeg, type PriceSource, type StaticResult } from "./engine";

/**
 * What a trade costs to put on, and its limits before charges: each option leg's premium (the price times the quantity: lots times the lot size),
 * the net of them (premium paid less premium received: a debit when you pay, a credit when you receive), and the most the trade can make and lose
 * if held to expiry, before brokerage and taxes. For a bull call spread (buy a lower strike call, sell a higher strike call):
 *
 *   net debit      = (price of the bought call - price of the sold call) x lot size
 *   maximum profit = (higher strike - lower strike) x lot size - net debit      (at or above the higher strike)
 *   maximum loss   = net debit                                                   (at or below the lower strike)
 *   break-even     = lower strike + the net debit per unit
 *
 * Futures have no premium and are left out of the premium lines. The page's "Best case" and "Worst case" are these two after charges.
 */

export interface LegCost {
  id: number;
  side: "B" | "S";
  type: PreparedLeg["type"];
  strike: number;
  lots: number;
  /** units: lots times the lot size */
  qty: number;
  /** the price per unit the trade is entered at */
  price: number;
  source: PriceSource;
  /** price times units, always positive */
  amount: number;
  /** a bought leg pays it, a sold leg receives it */
  direction: "paid" | "received";
}

export interface PremiumSummary {
  legs: LegCost[];
  /** premium on the bought options */
  paid: number;
  /** premium on the sold options */
  received: number;
  /** paid less received: positive is a debit (you pay), negative a credit (you receive) */
  net: number;
  kind: "debit" | "credit" | "none";
  /** futures legs have no premium: how many there are, so the page can say so */
  futures: number;
}

export function premiumSummary(P: PreparedLeg[]): PremiumSummary {
  const legs: LegCost[] = [];
  let paid = 0;
  let received = 0;
  let futures = 0;
  for (const L of P) {
    if (!L.isOpt) {
      futures++;
      continue;
    }
    const amount = L.entry * L.qty;
    legs.push({ id: L.id, side: L.side, type: L.type, strike: L.strike, lots: L.lots, qty: L.qty, price: L.entry, source: L.priceSource, amount, direction: L.side === "B" ? "paid" : "received" });
    if (L.side === "B") paid += amount;
    else received += amount;
  }
  const net = paid - received;
  return { legs, paid, received, net, kind: legs.length === 0 ? "none" : Math.abs(net) < 0.005 ? "none" : net > 0 ? "debit" : "credit", futures };
}

export interface GrossLimits {
  /** the most the trade can make held to expiry, before charges; null when it has no top (a long call, a naked short put's downside is bounded: see st) */
  maxProfit: number | null;
  /** the most it can lose, as a positive amount; null when it has no floor */
  maxLoss: number | null;
  /** break-even index levels before charges */
  breakeven: number[];
}

/** The profit and loss limits before charges, from the trade's value at expiry at every strike and at both ends. */
export function grossLimits(P: PreparedLeg[], m: Market, st: Pick<StaticResult, "unlimProfit" | "unlimLoss" | "beGross">): GrossLimits {
  const xs = [0.01, m.spot * 3, ...P.filter((L) => L.isOpt).map((L) => L.strike)];
  let best = -Infinity;
  let worst = Infinity;
  for (const x of xs) {
    const g = evaluate(P, m, x, m.dte, 0, m.exitStyle).gross;
    if (g > best) best = g;
    if (g < worst) worst = g;
  }
  return { maxProfit: st.unlimProfit ? null : best, maxLoss: st.unlimLoss ? null : Math.max(0, -worst), breakeven: st.beGross };
}

/** A line for a leg: "Buy 1 lot (65) of 25250 CE". */
export const legWords = (c: Pick<LegCost, "side" | "lots" | "qty" | "strike" | "type">): string => `${c.side === "B" ? "Buy" : "Sell"} ${c.lots} lot${c.lots === 1 ? "" : "s"} (${c.qty}) of ${c.strike} ${c.type}`;

export const sourceWords = (s: PriceSource): string => (s === "typed" ? "your price" : s === "chain" ? "from the chain" : "model price");
