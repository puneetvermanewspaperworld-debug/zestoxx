/**
 * How often the app's own price feeds (/api/market-data: the exchange indices and stocks, and crypto) are asked again. Pure, so it is tested without a browser.
 *
 * The server answers every price request from one shared read of Upstox (lib/price-cache.ts: nothing older than 3 s is served, and one call reads what everyone
 * has asked for lately), so asking every 3 s while the market is open does not raise the rate at which Upstox is called with the number of tabs or lists; and a
 * feed that is failing (an error, or nothing priced: no token, a rate limit) is asked less and less often.
 */
export const EQUITY_OPEN_POLL_MS = 3_000;
/** the market is shut: prices do not move, so only look now and then, to notice the opening */
export const EQUITY_CLOSED_POLL_MS = 60_000;
/** crypto trades round the clock; its feed is cached 15 s on the server */
export const CRYPTO_POLL_MS = 15_000;
export const MAX_POLL_MS = 60_000;
/** a second request for the same feed within this time of the last one is not made (a tab that flickers between visible and hidden) */
export const MIN_GAP_MS = 2_000;

/** The wait before the next request: the feed's own interval, doubled for each failure in a row, never more than a minute (or the interval, if that is longer). */
export function pollDelay(baseMs: number, failures: number): number {
  const n = Number.isFinite(failures) ? Math.max(0, Math.min(10, Math.floor(failures))) : 0;
  return Math.min(Math.max(baseMs, MAX_POLL_MS), baseMs * 2 ** n);
}

export const equityPollMs = (marketOpen: boolean): number => (marketOpen ? EQUITY_OPEN_POLL_MS : EQUITY_CLOSED_POLL_MS);
