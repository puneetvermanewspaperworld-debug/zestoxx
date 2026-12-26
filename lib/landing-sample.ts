/**
 * The example account drawn on the landing page. It is made-up text, not anyone's account, and the page says so. The figures are worked out
 * from three numbers so they always add up: the starting cash, what the example positions cost, and what they are worth in the example.
 *
 *   cash  = starting cash - cost
 *   total = cash + what the positions are worth
 *   P&L   = what the positions are worth - cost   (which is also total - starting cash)
 */
export const LANDING_SAMPLE = {
  /** the starting virtual capital every new account gets (STARTING_CASH in lib/guest.ts) */
  startingCash: 1_000_000,
  /** what the example's open positions cost */
  cost: 157_700,
  /** what they are worth in the example */
  positionsWorth: 170_150,
  positions: 6,
} as const;

export function sampleFigures(s: { startingCash: number; cost: number; positionsWorth: number } = LANDING_SAMPLE) {
  const cash = s.startingCash - s.cost;
  return { cash, positionsWorth: s.positionsWorth, total: cash + s.positionsWorth, pnl: s.positionsWorth - s.cost, cost: s.cost };
}

/** whole rupees with the Indian grouping: 1012450 -> "₹10,12,450" */
export const rupees = (n: number): string => `₹${Math.round(Math.abs(n)).toLocaleString("en-IN")}`;
