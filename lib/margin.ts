import { fmtINR } from "./helpers";

/**
 * What a paper order would block, from real numbers only.
 *
 * Zestoxx's paper account has no leverage and no short selling, so what an order blocks is simply its cost: a share is price x quantity, a long option is
 * premium x quantity (the lots x the lot size). That is the same figure the funds check refuses on, so the ticket and the check cannot disagree.
 *
 * A short option or a future needs margin, which the paper account does not have. Zestoxx never estimates one. Upstox's margin calculator
 * (POST /v2/charges/margin) does answer for a short option with our token, and the option ticket shows its answer when it has one, labelled as Upstox's
 * and as not blocked here; without an answer, or for anything the paper engine cannot place at all, the line is MARGIN_UNAVAILABLE.
 */
export const MARGIN_UNAVAILABLE = "Margin for this is not available in paper trading.";

export interface Blocked {
  /** what the order would block: quantity x price */
  required: number;
  /** the virtual cash now */
  available: number;
  /** the cash left if it fills, or null when it would not fit */
  after: number | null;
  /** the order is more than the cash: it is refused with the funds message */
  short: boolean;
}

/** What a purchase blocks (null while the quantity or the price is not usable). */
export function blockedBy(qty: number | null, price: number | null, cash: number): Blocked | null {
  if (qty == null || price == null || !(qty >= 1) || !(price > 0)) return null;
  const required = qty * price;
  const short = required > cash;
  return { required, available: cash, after: short ? null : cash - required, short };
}

/** Upstox's own margin figures for one short position, as it answered. */
export interface UpstoxMargin {
  /** `required_margin`: what the broker would block */
  required: number;
  span: number | null;
  exposure: number | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** The figures out of an Upstox `/v2/charges/margin` answer, or null when it does not hold a usable one (nothing is guessed). */
export function parseMargin(json: unknown): UpstoxMargin | null {
  const data = (json as { data?: { required_margin?: unknown; margins?: { span_margin?: unknown; exposure_margin?: unknown }[] } } | null)?.data;
  const required = num(data?.required_margin);
  if (required == null || required <= 0) return null;
  const first = data?.margins?.[0];
  return { required, span: num(first?.span_margin), exposure: num(first?.exposure_margin) };
}

/** The line for a short sale that Upstox answered: the figure, who it is from, and that nothing is blocked here. */
export const upstoxMarginText = (m: UpstoxMargin, shown: string = fmtINR(m.required)): string =>
  `Upstox's margin calculator puts a short sale of this at ${shown}. Paper trading cannot open a short, so nothing is blocked here.`;
