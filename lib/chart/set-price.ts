import { estimateTradeCharges } from "../journal-charges";
import { TOO_CLOSE } from "../stops";
import type { AssetType } from "../types";

/**
 * Picking a price on the chart for a stop-loss, a target or a GTT: the plain rules, apart from the screen. The order itself is placed by the
 * account's own flows (placeExit and createGtt in the provider), which check it again; this only decides what a tap on the chart may mean.
 */
export type SetKind = "stop" | "target" | "gtt";

export const SET_NAME: Record<SetKind, string> = { stop: "stop-loss", target: "target", gtt: "GTT" };

/**
 * The smallest step of the price. A share or ETF has its own on the exchange's instrument list (`listed`, in rupees: 5 paise for most, 10 paise for
 * the larger prices, 1 paisa for the ETFs, a rupee or more for the highest priced); until that is read, or if it cannot be, 5 paise, the commonest. Crypto
 * in this app is quoted to the paisa.
 */
export const tickFor = (type: AssetType, listed?: number | null): number => (type === "crypto" ? 0.01 : listed != null && listed > 0 ? listed : 0.05);

/** A price rounded to the nearest step of `tick` (and never below one step). */
export function roundToTick(price: number, tick: number): number {
  if (!Number.isFinite(price) || !(tick > 0)) return NaN;
  const steps = Math.max(1, Math.round(price / tick + 1e-9));
  return Math.round(steps * tick * 100) / 100;
}

const money = (n: number): string => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Whether the tapped price is allowed for this kind, as the words to show when it is not (the chart keeps waiting), or null.
 * A stop-loss sells when the price falls to it, so it is below the price now; a target sells when the price rises to it, so it is above; a GTT may
 * be on either side. A price so near the price now that it would fire at once is refused for all three (the same limit as the order itself).
 */
export function pickMessage(kind: SetKind, price: number, last: number): string | null {
  if (!(price > 0) || !Number.isFinite(price)) return "Tap inside the chart, on a price above 0.";
  if (!(last > 0)) return "There is no price for this symbol yet, so nothing can be placed against it.";
  if (kind === "stop" && price >= last) return `A stop-loss sells when the price falls, so it goes below the price now (${money(last)}). Tap lower on the chart.`;
  if (kind === "target" && price <= last) return `A target sells when the price rises, so it goes above the price now (${money(last)}). Tap higher on the chart.`;
  if (Math.abs(price - last) / last < TOO_CLOSE) return `That is too close to the price now (${money(last)}): it would fire at once. Tap a little further away.`;
  return null;
}

export interface TriggerResult {
  /** what the sale books against the average price, before any charges */
  gross: number;
  /** the estimated charges of the whole trade (buy and sell), or null when there is no estimate for the instrument */
  charges: number | null;
  /** gross less the estimated charges; null when there is no estimate */
  net: number | null;
  /** what the sale brings in */
  proceeds: number;
}

/**
 * What a sale of `qty` at `price` would book against the average price `avg`: before charges, and after the charges the Journal estimates for
 * the same trade (lib/journal-charges.ts). The paper account itself takes no charges; these are what a real account would have cost.
 */
export function resultIfTriggered(symbol: string, avg: number, qty: number, price: number, brokeragePerOrder = 0): TriggerResult {
  const gross = (price - avg) * qty;
  const charges = estimateTradeCharges({ symbol, buyValue: avg * qty, sellValue: price * qty, buyOrders: 1, sellOrders: 1, sellDays: 1 }, brokeragePerOrder);
  return { gross, charges, net: charges == null ? null : gross - charges, proceeds: price * qty };
}

/** A stop-loss limit is kept on a move only while it is still at or below the new trigger (the same rule as editing a GTT). */
export const keptStopLimit = (limit: number | undefined | null, trigger: number): number | null => (limit != null && limit <= trigger ? limit : null);
