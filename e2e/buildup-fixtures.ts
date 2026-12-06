import type { ChainRow, OptionChain, OptionLeg } from "../lib/options";
import { packBars, type BuildupBarsData, type MinuteBar } from "../lib/buildup-window";

/**
 * Made-up but plausible data for the Buildup page's tests and screenshots: a NIFTY chain at 24,810 (ATM 24,800) and a session of per-minute bars
 * (what /api/buildup-bars answers) for the 25 strikes around the money. Open interest and price drift differently through the day, so every window
 * gives a different chart. Never shown to anyone.
 */
export const EXPIRIES = ["2026-12-31", "2027-01-28"];
export const SPOT = 24810;
export const ATM = 24800;
export type Look = "prev";

const SCALE: Record<Look, number> = { prev: 420_000 };
const SEED: Record<Look, number> = { prev: 0.3 };

/** A leg `d` strikes from the money: open interest near the money is the larger, and each look moves it differently. */
function legFor(look: Look, d: number, side: "call" | "put"): OptionLeg {
  const base = 500_000 + 45_000 * (12 - Math.min(12, Math.abs(d))) + (side === "put" && d < 0 ? 150_000 : 0) + (side === "call" && d > 0 ? 150_000 : 0);
  const seed = SEED[look] + (side === "put" ? 1.1 : 0);
  const change = Math.round((Math.sin(d * 0.75 + seed) * SCALE[look] * (1 - Math.abs(d) / 17)) / 1000) * 1000;
  const pricePct = Math.cos(d * 0.55 + seed * 1.3) * 0.22;
  return { ltp: +(20 * (1 + pricePct)).toFixed(2), prevClose: 20, oi: base + change, prevOi: base, volume: 400, iv: 15 };
}

function rowsFor(look: Look, from: number, to: number): ChainRow[] {
  const rows: ChainRow[] = [];
  for (let k = from; k <= to; k += 50) {
    const d = (k - ATM) / 50;
    rows.push({ strike: k, call: legFor(look, d, "call"), put: legFor(look, d, "put") });
  }
  return rows;
}

export function chainFor(source: "live" | "simulated" = "live"): OptionChain {
  return { underlying: "NIFTY", spot: SPOT, expiry: EXPIRIES[0], expiries: EXPIRIES, lotSize: 75, rows: rowsFor("prev", 24000, 25600), vix: 14, source } as OptionChain;
}

export const SESSION_FIRST = 9 * 60 + 15;
export const SESSION_LAST = 15 * 60 + 30;

/** One contract's session: a bar for every minute, open interest and price drifting with the minute so that each window differs from the next. */
function barsOf(d: number, side: "call" | "put"): MinuteBar[] {
  const base = 500_000 + 45_000 * (12 - Math.min(12, Math.abs(d))) + (side === "put" && d < 0 ? 150_000 : 0) + (side === "call" && d > 0 ? 150_000 : 0);
  const sideShift = side === "put" ? 1.1 : 0;
  const out: MinuteBar[] = [];
  for (let m = SESSION_FIRST; m < SESSION_LAST; m++) {
    const oi = base + Math.round((Math.sin(d * 0.75 + m / 70 + sideShift) * 260_000 * (1 - Math.abs(d) / 17)) / 1000) * 1000;
    const c = +(20 * (1 + Math.cos(d * 0.55 + m / 48 + sideShift * 1.3) * 0.22)).toFixed(2);
    out.push({ date: "2026-12-04", m, o: c, c, v: 4, oi });
  }
  return out;
}

/** What /api/buildup-bars answers: the band of 25 strikes around the money, a bar for every minute of the session. */
export function barsFor(o: Partial<BuildupBarsData> = {}): BuildupBarsData {
  const strikes: BuildupBarsData["strikes"] = [];
  for (let k = ATM - 12 * 50; k <= ATM + 12 * 50; k += 50) {
    const d = (k - ATM) / 50;
    strikes.push({ strike: k, call: packBars(barsOf(d, "call")), put: packBars(barsOf(d, "put")) });
  }
  return { source: "live", date: "2026-12-04", liveSession: false, firstMin: SESSION_FIRST, lastMin: SESSION_LAST, asOf: "2026-12-06T10:00:00.000Z", partial: false, strikes, ...o };
}
