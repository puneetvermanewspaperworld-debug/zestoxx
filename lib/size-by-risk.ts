/**
 * Size by risk: how many shares (or lots) to buy so that, if the stop-loss price is reached, the loss is no more than the amount the user is willing to lose.
 *
 *   quantity = floor(risk / |entry price - stop price|)     (shares and ETFs: lot size 1)
 *   lots     = floor(risk / (|entry - stop| x lot size))    (options and futures: whole lots; the quantity is lots x lot size)
 *
 * then capped by what the virtual cash covers. Nothing here is advice and nothing is estimated: it is arithmetic on three numbers the user gave (the amount, the stop,
 * the entry price) and two the account has (the cash, the lot size).
 *
 * The sums run on whole units of one ten-thousandth of a rupee, not on floating point, so a risk of 1000 against a 2.50 stop never comes out as 399.99999 shares.
 */

const SCALE = 10_000;
const scaled = (rupees: number): number => Math.round(rupees * SCALE);

export interface SizeInput {
  /** the most the user is willing to lose, in rupees */
  risk: number;
  /** the price the order would fill at: the limit price, or the live price */
  entry: number | null;
  /** the stop-loss price */
  stop: number;
  /** units in one lot: 1 for a share or an ETF; the contract's lot size for an option or a future; null when not known yet */
  lotSize: number | null;
  /** the virtual cash available */
  cash: number;
  /** a buy (the stop is below the entry) or a sale (the stop is above it). The ticket sizes buys only: a sale closes a holding. */
  side?: "buy" | "sell";
}

export type SizeResult =
  | {
      ok: true;
      /** whole lots (equal to the quantity when the lot size is 1) */
      lots: number;
      /** shares or units: lots x lot size */
      units: number;
      /** the loss per unit if the stop is hit: |entry - stop| */
      perUnitLoss: number;
      /** the loss if the stop is hit at its price: units x |entry - stop| */
      lossIfStopHit: number;
      /** what the order would cost: units x entry */
      moneyUsed: number;
      /** which limit set the quantity */
      limitedBy: "risk" | "cash";
      /** the lots the amount at risk alone would allow */
      lotsByRisk: number;
      /** the lots the cash alone would cover */
      lotsByCash: number;
    }
  | { ok: false; reason: string };

const fmtRs = (n: number): string => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The quantity to buy (or sell) for a given risk, or the reason there is none. */
export function sizeByRisk(i: SizeInput): SizeResult {
  const side = i.side ?? "buy";
  if (!Number.isFinite(i.risk) || !(i.risk > 0)) return { ok: false, reason: "Enter the amount you are willing to lose, above ₹0." };
  if (i.entry == null || !Number.isFinite(i.entry) || !(i.entry > 0)) return { ok: false, reason: "There is no price to size against yet. Enter a limit price, or wait for a live price." };
  if (!Number.isFinite(i.stop) || !(i.stop > 0)) return { ok: false, reason: "Enter a stop-loss price above 0." };
  if (side === "buy" && i.stop >= i.entry) return { ok: false, reason: `For a buy the stop-loss has to be below the entry price (${fmtRs(i.entry)}): it is the price at which you would sell if it falls.` };
  if (side === "sell" && i.stop <= i.entry) return { ok: false, reason: `For a sale the stop-loss has to be above the entry price (${fmtRs(i.entry)}).` };
  if (i.lotSize == null || !Number.isInteger(i.lotSize) || i.lotSize < 1) return { ok: false, reason: "The lot size is not known yet, so the lots cannot be worked out." };

  const entryI = scaled(i.entry);
  const perUnitI = Math.abs(entryI - scaled(i.stop));
  if (perUnitI === 0) return { ok: false, reason: "The stop-loss is too close to the entry price to size a trade: the two round to the same price." };
  const lot = i.lotSize;
  const word = lot === 1 ? "share" : "lot";
  const lotLossI = perUnitI * lot;
  const lotsByRisk = Math.floor(scaled(i.risk) / lotLossI);
  if (lotsByRisk < 1) return { ok: false, reason: `${fmtRs(i.risk)} is less than the loss on one ${word} if the stop is hit (${fmtRs(lotLossI / SCALE)}). Raise the amount, or move the stop closer to the entry price.` };

  let lotsByCash = Math.floor(Math.max(0, scaled(i.cash)) / (entryI * lot));
  // the ticket's own funds check multiplies in floating point; step down until the order passes it as well
  while (lotsByCash > 0 && lotsByCash * lot * i.entry > i.cash) lotsByCash--;
  if (lotsByCash < 1) return { ok: false, reason: `Your virtual cash does not cover even one ${word} at ${fmtRs(i.entry)}.` };

  const lots = Math.min(lotsByRisk, lotsByCash);
  const units = lots * lot;
  return {
    ok: true,
    lots,
    units,
    perUnitLoss: perUnitI / SCALE,
    lossIfStopHit: (units * perUnitI) / SCALE,
    moneyUsed: (units * entryI) / SCALE,
    limitedBy: lotsByCash < lotsByRisk ? "cash" : "risk",
    lotsByRisk,
    lotsByCash,
  };
}
