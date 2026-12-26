import { MAX_QUOTE_SYMBOLS, isOnDemandId } from "./dynamic-symbols";

/**
 * The symbols the app asks /api/quotes about (every 3 s while the market is open): what it holds, what has a resting order or an alert on it, then what the screens
 * in view want (watchQuotes). The first three come first, so that a screen can never push a symbol with an order or an alert on it out of the 25 the route allows.
 * `shared` is the part that is asked whatever is on screen: a list that shows one of those symbols can use that price and need not ask for it again.
 */
export function quoteIdsFor(held: string[], orders: string[], alerts: string[], watched: string[], cap = MAX_QUOTE_SYMBOLS): { ids: string[]; shared: string[] } {
  const ids: string[] = [];
  const add = (id: string) => {
    if (isOnDemandId(id) && !ids.includes(id)) ids.push(id);
  };
  [held, orders, alerts].forEach((list) => list.forEach(add));
  const shared = ids.slice(0, cap);
  watched.forEach(add);
  return { ids: ids.slice(0, cap), shared };
}
