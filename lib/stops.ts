import { firstCrossing, type Bar } from "./gtt";
import { fundsError } from "./order-check";
import type { OpenOrder } from "./types";

/**
 * Stop-loss and target orders on shares and ETFs (a sale of what is held; there is no short selling), on top of the GTT engine in lib/gtt.ts.
 * Everything here is a plain function of the order, the price (or the candles) and the account, so each rule can be tested by itself and the
 * provider only wires them to the clock and the feed.
 *
 *   Stop-loss (SL-M)  trigger only. When the price falls to the trigger it sells at the price that crossed it; if the price opens past the
 *                     trigger (a gap) it sells at that opening price.
 *   Stop-loss (SL)    trigger and a limit at or below it. After the trigger it may only sell AT THE LIMIT OR BETTER, never past it: if the price
 *                     is already under the limit when the trigger is crossed (a gap), it does not sell. It waits, as a limit order, and sells
 *                     at the limit if the price comes back up to it.
 *   Target            a trigger above the price: sells when the price rises to it (at the price that crossed, or the opening price on a gap up).
 *   Pair              a stop-loss and a target on the same shares share a pairId. When one sells, the other is cancelled. They count once
 *                     against the shares held, and a sale that leaves fewer shares than the pair covers reduces both.
 */

const isSellGtt = (o: OpenOrder) => o.orderType === "GTT" && o.side === "sell";

/** Whether a sell GTT is a stop-loss (the price has to fall to it) as opposed to a target (it has to rise to it). */
export const isStop = (o: Pick<OpenOrder, "side" | "trigger">): boolean => o.side === "sell" && o.trigger === "below";
export const isTarget = (o: Pick<OpenOrder, "side" | "trigger">): boolean => o.side === "sell" && o.trigger === "above";

/** The words for an order: Stop-loss, Stop-loss (limit), Target. */
export function stopLabel(o: Pick<OpenOrder, "side" | "trigger" | "stopLimit">): string {
  if (isStop(o)) return o.stopLimit != null ? "Stop-loss (limit)" : "Stop-loss";
  if (isTarget(o)) return "Target";
  return o.side === "buy" ? (o.trigger === "above" ? "Buy on breakout" : "Buy on dip") : "GTT";
}

/* ------------------------------------------------------------ reservation ---- */

/**
 * The shares of `symbol` already set aside for stop-loss and target orders. Each order counts its quantity, except that the two orders of a
 * pair count once (the larger of the two): only one of them can ever sell. `ignore` leaves out orders being edited or replaced.
 */
export function reservedQty(open: readonly OpenOrder[], symbol: string, ignore: readonly number[] = []): number {
  let loose = 0;
  const pairs = new Map<string, number>();
  for (const o of open) {
    if (!isSellGtt(o) || o.symbol !== symbol || ignore.includes(o.id)) continue;
    if (o.pairId) pairs.set(o.pairId, Math.max(pairs.get(o.pairId) ?? 0, o.qty));
    else loose += o.qty;
  }
  let sum = loose;
  for (const q of pairs.values()) sum += q;
  return sum;
}

/** What can still be sold, or set aside for a new stop: the shares held less the ones reserved. Never below 0. */
export const freeQty = (open: readonly OpenOrder[], symbol: string, held: number, ignore: readonly number[] = []): number => Math.max(0, held - reservedQty(open, symbol, ignore));

/** The message when a sale (a stop, a target or a manual sell) asks for more than is free, or null. */
export function oversellError(o: { qty: number; held: number; reserved: number; what?: string }): string | null {
  const what = o.what ?? "sell";
  if (o.held < o.qty) return o.held > 0 ? `You hold ${o.held}. You can only ${what} what you hold.` : "You do not hold this symbol, and paper trading cannot short sell.";
  if (o.qty > o.held - o.reserved) {
    const free = Math.max(0, o.held - o.reserved);
    return `${o.reserved} of your ${o.held} are already set aside for stop-loss and target orders, so ${free} ${free === 1 ? "is" : "are"} free to ${what}. Change or cancel one of those orders first.`;
  }
  return null;
}

/**
 * After a sale leaves `held` shares, the stop-loss and target orders cannot cover more than that. Returns the orders to keep, with their
 * quantities cut back, oldest first getting what there is: a pair is cut together (both to the same quantity), and an order left with none is
 * dropped. `changes` says what happened to each, for a message.
 */
export function capToHeld(open: readonly OpenOrder[], symbol: string, held: number): { open: OpenOrder[]; changes: { id: number; from: number; to: number }[] } {
  const changes: { id: number; from: number; to: number }[] = [];
  const mine = open.filter((o) => isSellGtt(o) && o.symbol === symbol);
  // oldest first: the list is kept newest first
  const groups: OpenOrder[][] = [];
  const seen = new Map<string, OpenOrder[]>();
  for (const o of [...mine].reverse()) {
    if (o.pairId) {
      const g = seen.get(o.pairId);
      if (g) g.push(o);
      else {
        const n = [o];
        seen.set(o.pairId, n);
        groups.push(n);
      }
    } else groups.push([o]);
  }
  let left = Math.max(0, held);
  const newQty = new Map<number, number>();
  for (const g of groups) {
    const want = Math.max(...g.map((o) => o.qty));
    const give = Math.min(want, left);
    left -= give;
    for (const o of g) newQty.set(o.id, Math.min(o.qty, give));
  }
  const next: OpenOrder[] = [];
  for (const o of open) {
    const q = newQty.get(o.id);
    if (q === undefined) next.push(o);
    else if (q <= 0) changes.push({ id: o.id, from: o.qty, to: 0 });
    else if (q < o.qty) {
      changes.push({ id: o.id, from: o.qty, to: q });
      next.push({ ...o, qty: q });
    } else next.push(o);
  }
  return { open: next, changes };
}

/** The other order of a pair, if any. */
export const pairPeers = (open: readonly OpenOrder[], o: Pick<OpenOrder, "id" | "pairId">): OpenOrder[] => (o.pairId ? open.filter((x) => x.pairId === o.pairId && x.id !== o.id) : []);

/* ------------------------------------------------------------ validation ---- */

export const TOO_CLOSE = 0.0005;

/** The error for a stop-loss that cannot be placed, or null. `free` is what is not set aside already (see freeQty); `limit` is null for SL-M. */
export function stopError(o: { qty: number; trigger: number; limit: number | null; priceNow: number; held: number; reserved: number }): string | null {
  if (!Number.isInteger(o.qty) || o.qty < 1) return "Quantity must be a whole number of 1 or more.";
  if (!(o.trigger > 0) || !Number.isFinite(o.trigger)) return "Enter a trigger price above 0.";
  if (!(o.priceNow > 0)) return "There is no price for this symbol to place a stop-loss against.";
  if (o.trigger >= o.priceNow) return "A stop-loss sells when the price falls to the trigger, so the trigger must be below the price now. For a sale above the price, use a target.";
  if ((o.priceNow - o.trigger) / o.priceNow < TOO_CLOSE) return "The trigger is too close to the price now: it would fire at once. Pick a price a little further away.";
  if (o.limit != null) {
    if (!(o.limit > 0) || !Number.isFinite(o.limit)) return "Enter a limit price above 0, or leave it empty to sell at the market once triggered.";
    if (o.limit > o.trigger) return "The limit price must be at or below the trigger: a stop-loss limit is the lowest price you will accept after the trigger.";
  }
  return oversellError({ qty: o.qty, held: o.held, reserved: o.reserved, what: "put a stop-loss on" });
}

/** The error for a target that cannot be placed, or null. */
export function targetError(o: { qty: number; trigger: number; priceNow: number; held: number; reserved: number }): string | null {
  if (!Number.isInteger(o.qty) || o.qty < 1) return "Quantity must be a whole number of 1 or more.";
  if (!(o.trigger > 0) || !Number.isFinite(o.trigger)) return "Enter a target price above 0.";
  if (!(o.priceNow > 0)) return "There is no price for this symbol to place a target against.";
  if (o.trigger <= o.priceNow) return "A target sells when the price rises to it, so it must be above the price now. For a sale below the price, use a stop-loss.";
  if ((o.trigger - o.priceNow) / o.priceNow < TOO_CLOSE) return "The target is too close to the price now: it would fire at once. Pick a price a little further away.";
  return oversellError({ qty: o.qty, held: o.held, reserved: o.reserved, what: "put a target on" });
}

/* --------------------------------------------------------------- the tick ---- */

export type Decision =
  | { act: "wait" }
  /** sell now at `price` */
  | { act: "fill"; price: number }
  /** the trigger was crossed but the price is under the limit: it waits for the limit (since `at`) */
  | { act: "working" }
  /** it cannot trade: the account no longer has the shares (or cash for a buy GTT) */
  | { act: "cancel"; reason: string };

/**
 * What one live price does to one GTT order (stop-loss, target or a buy trigger). The account is checked at the moment it would trade, because
 * it can have changed since the order was placed: if it cannot, the order is cancelled with the reason.
 */
export function decideTick(o: OpenOrder, price: number, account: { cash: number; held: number }): Decision {
  if (!(price > 0)) return { act: "wait" };
  const working = o.workingSince != null;
  let at: number;
  if (working) {
    // a stop-loss limit waiting for its limit: it sells at the limit once the price is back at it
    if (!(o.stopLimit != null && price >= o.stopLimit)) return { act: "wait" };
    at = o.stopLimit;
  } else {
    const crossed = o.trigger === "above" ? price >= o.limitPrice : price <= o.limitPrice;
    if (!crossed) return { act: "wait" };
    // SL with a limit: a price already under the limit is not sold into
    if (isStop(o) && o.stopLimit != null && price < o.stopLimit) return { act: "working" };
    at = price;
  }
  const short = fundsError({ side: o.side, qty: o.qty, price: at, cash: account.cash, held: account.held, symbol: o.symbol });
  if (short) return { act: "cancel", reason: o.side === "buy" ? "not enough virtual cash" : "you no longer hold enough" };
  return { act: "fill", price: at };
}

/* ---------------------------------------------------------------- catch-up ---- */

export type CatchUp =
  | { act: "none" }
  /** it sold, in the candle starting at `t`, at `price` (the trigger, an opening price on a gap, or the limit) */
  | { act: "fill"; t: number; price: number; gapped: boolean; note: string }
  | { act: "working"; t: number }
  | { act: "cancel"; t: number; price: number; reason: string };

/**
 * What the candles since an order was placed (or since a stop-loss limit began to wait) did to it. A target and an SL-M stop-loss fill at the first
 * candle that crossed the trigger (at the trigger, or at the opening price when the candle opened past it). A stop-loss with a limit also needs
 * the price to be at or above its limit: a candle that opened under the limit does not sell, and the order waits for a candle that reaches it.
 */
export function decideCatchUp(o: OpenOrder, bars: readonly Bar[], account: { cash: number; held: number }): CatchUp {
  // a trailing stop moved while Zestoxx was open: the candles before its last move were checked then, against the lower level
  const placed = Math.max(o.placedAtMs ?? 0, o.trail?.at ?? 0);
  const limit = isStop(o) ? o.stopLimit : undefined;
  let hit: { t: number; price: number; gapped: boolean; note: string } | { t: number; working: true } | null = null;
  if (o.workingSince != null && limit != null) {
    for (const b of bars) {
      if (b.t < o.workingSince) continue;
      if (b.h >= limit) {
        hit = { t: b.t, price: limit, gapped: false, note: "its limit price was reached again" };
        break;
      }
    }
    if (!hit) return { act: "none" };
  } else if (limit != null) {
    const c = firstCrossing(bars, { trigger: o.limitPrice, direction: "below", placedAtMs: placed });
    if (!c) return { act: "none" };
    if (!c.gapped) hit = { t: c.t, price: c.price, gapped: false, note: "the price fell through the trigger" };
    else if (c.price >= limit) hit = { t: c.t, price: c.price, gapped: true, note: "the candle opened between the trigger and the limit" };
    else {
      // it opened under the limit: no sale there. Does the price come back to the limit in this candle or a later one?
      const back = bars.find((b) => b.t >= c.t && b.h >= limit);
      if (!back) return { act: "working", t: c.t };
      hit = { t: back.t, price: limit, gapped: true, note: "the price gapped under the limit and later came back to it" };
    }
  } else {
    const c = firstCrossing(bars, { trigger: o.limitPrice, direction: o.trigger as "above" | "below", placedAtMs: placed });
    if (!c) return { act: "none" };
    hit = { ...c, note: c.gapped ? "the candle opened past the trigger" : "the price crossed the trigger" };
  }
  if ("working" in hit) return { act: "working", t: hit.t };
  const short = fundsError({ side: o.side, qty: o.qty, price: hit.price, cash: account.cash, held: account.held, symbol: o.symbol });
  if (short) return { act: "cancel", t: hit.t, price: hit.price, reason: o.side === "buy" ? "there was not enough virtual cash" : "you no longer hold enough" };
  return { act: "fill", t: hit.t, price: hit.price, gapped: hit.gapped, note: hit.note };
}
