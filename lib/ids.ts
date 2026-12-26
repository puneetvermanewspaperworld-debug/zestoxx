/**
 * A number to tell one thing from another: a resting order, an order-log entry, a SIP plan, a price alert, a toast.
 *
 * It used to be `Date.now() + Math.random()`. A number near today's date in milliseconds is a double with only 12 bits to spare after the point, so the
 * "random" part took one of just 4,096 values: ids made in the same millisecond (the orders of an account being read back, a stop-loss and its target placed
 * together) were equal about once in 4,096 pairs, and two orders with one id are drawn as one line twice, and cancelled or filled together.
 *
 * This one counts: each call is greater than the one before, and is the time in milliseconds when the clock has moved on. So ids are never equal, and in the
 * order they were made (a list sorted by id keeps the order things were placed in, which the random part used to shuffle between two made together).
 */
let last = 0;
export function newId(now: number = Date.now()): number {
  last = now > last ? now : last + 1;
  return last;
}

/** For tests: start counting again. */
export function resetIds(to = 0): void {
  last = to;
}
