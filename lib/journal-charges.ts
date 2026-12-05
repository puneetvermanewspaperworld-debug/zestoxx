import { RATES, computeCharges } from "./fno/charges";
import { parseContractId } from "./contract";
import { typeOf } from "./symbols";

/**
 * Estimated charges on a paper trade. The paper account charges nothing (cash moves by price x quantity only), so these are what the same
 * trade would have cost in a real account, worked out from published rates. They are shown beside the trade's real P&L and never taken from it.
 *
 *   - option contracts: the F&O analyzer's own rates (lib/fno/charges.ts RATES, one table, one date);
 *   - NSE equity delivery (the paper engine's shares are all delivery): the table below;
 *   - an index (no delivery) and crypto (a different tax regime): no estimate, said so rather than guessed.
 *
 * The equity rates are a broker's published schedule for delivery trades, read from https://zerodha.com/charges on 2026-12-06. The exchange's
 * own page could not be read that day, and the sources differ in the last digits of the exchange transaction charge (0.00297% to 0.00322%),
 * so treat the total as an estimate to within a few paise per lakh. When a rate changes, edit this table and the date.
 */
export const EQUITY_RATES = {
  verifiedOn: "2026-12-06",
  source: "zerodha.com/charges (a broker's published schedule; the exchange's own page was unreachable that day)",
  /** STT on delivery, both sides */
  stt: 0.001,
  /** NSE transaction charge, both sides */
  txn: 0.0000307,
  /** SEBI turnover fee: Rs 10 per crore */
  sebi: 1e-6,
  /** stamp duty, buy side only: 0.015% */
  stamp: 0.00015,
  gst: 0.18,
  /** depository charge per scrip on each day it is sold (CDSL 3.5 + broker 9.5 + GST 2.34): broker-specific, a typical value */
  dpPerSellDay: 15.34,
} as const;

/** What a trade needs to be priced: the money that went in and out, and the number of orders and distinct selling days. */
export interface ChargeInput {
  symbol: string;
  buyValue: number;
  sellValue: number;
  buyOrders: number;
  sellOrders: number;
  sellDays: number;
}

/** "options", "equity", or null when no estimate is made for this instrument */
export function chargeKind(symbol: string): "options" | "equity" | null {
  if (parseContractId(symbol)) return "options";
  return typeOf(symbol) === "stock" ? "equity" : null;
}

/** The estimated charges of a trade in rupees, or null when there is no estimate for the instrument. */
export function estimateTradeCharges(t: ChargeInput, brokeragePerOrder: number): number | null {
  const kind = chargeKind(t.symbol);
  if (kind === null) return null;
  const orders = t.buyOrders + t.sellOrders;
  if (kind === "options") {
    return computeCharges({ optBuy: t.buyValue, optSell: t.sellValue, futBuy: 0, futSell: 0, orders, sttExBase: 0 }, brokeragePerOrder).total;
  }
  const turnover = t.buyValue + t.sellValue;
  const brokerage = brokeragePerOrder * orders;
  const txn = EQUITY_RATES.txn * turnover;
  const sebi = EQUITY_RATES.sebi * turnover;
  const stt = EQUITY_RATES.stt * turnover;
  const stamp = EQUITY_RATES.stamp * t.buyValue;
  const gst = EQUITY_RATES.gst * (brokerage + txn + sebi);
  return brokerage + stt + txn + sebi + stamp + gst + EQUITY_RATES.dpPerSellDay * t.sellDays;
}

export { RATES as OPTION_RATES };
