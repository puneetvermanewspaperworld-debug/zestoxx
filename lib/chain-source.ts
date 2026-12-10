/**
 * Where an option chain's numbers come from, as the small tag the chain shows: live, simulated, from the last session, or prices that may be old. One
 * place for it, so the tag above the table, the Levels row and the desktop strip can never disagree, and a simulated chain never looks live.
 */
export interface SourceTag {
  text: string;
  /** the longer reason: the tag's title */
  why: string;
  tone: "live" | "quiet" | "warn";
}

interface Legs {
  call: { volume: number };
  put: { volume: number };
}

/**
 * `open` is whether the market is open (null before it is known); `atm` the at-the-money row, for the "no trades yet" case. Null when nothing is known
 * (the market's state is not in yet): then no tag is shown rather than a guess.
 */
export function chainSourceTag(source: "live" | "simulated", open: boolean | null, atm: Legs | null | undefined): SourceTag | null {
  if (source === "simulated") return { text: "Simulated", why: "Simulated chain: the live option feed is not available, so every figure here is generated.", tone: "warn" };
  if (open === false) return { text: "Market closed", why: "Market closed. Prices, open interest and volume are from the last session.", tone: "quiet" };
  if (open === true && atm && atm.call.volume === 0 && atm.put.volume === 0) return { text: "Prices may be old", why: "No trades yet at the at-the-money strike, so these prices may be old.", tone: "warn" };
  if (open === true) return { text: "Live", why: "Live option prices from the exchange feed.", tone: "live" };
  return null;
}
