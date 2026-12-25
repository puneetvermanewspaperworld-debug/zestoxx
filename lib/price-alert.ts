import type { PriceAlert } from "@/lib/types";
import { newId } from "@/lib/ids";

/**
 * A price alert saved with the account (the older "Set alert" kind, lib/types PriceAlert): a symbol, a side of the price, and a level. This is the one place
 * the stored shape is built from, or read into, the words the alert screens use (a side and a level), so the shape the account keeps is not touched.
 */
export type PriceSide = "above" | "below";

/** A new one, in the stored shape. `id` and `createdAt` are what the older Set alert screen gave it. */
export function newPriceAlert(symbol: string, side: PriceSide, level: number, id: number = newId(), createdAt: string = new Date().toLocaleTimeString("en-IN")): PriceAlert {
  return { id, symbol, condition: side, target: level, createdAt };
}

export const sideOfPriceAlert = (a: PriceAlert): PriceSide => a.condition;
export const levelOfPriceAlert = (a: PriceAlert): number => a.target;
