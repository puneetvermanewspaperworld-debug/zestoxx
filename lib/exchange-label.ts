import type { AssetType } from "./types";

/**
 * The exchange a watchlist row names under its symbol. The app holds no exchange field, so this is read from what it does know: every share and ETF on its
 * list is an NSE equity (the instrument list it prices from), the indices it prices are NSE's except the BSE Sensex, and a coin is not on an exchange at all.
 * `name` is the instrument's name as the feed gives it ("BSE Sensex").
 */
export function exchangeOf(type: AssetType, name: string): string {
  if (type === "crypto") return "Crypto";
  if (/^bse\b/i.test(name)) return "BSE";
  return "NSE";
}
