import type { ChainRow, OptionChain, OptionLeg } from "../lib/options";
import type { BuildupWindowData } from "../lib/buildup-window";

/**
 * Made-up but plausible data for the Buildup page's tests and screenshots: a NIFTY chain at 24,810 (ATM 24,800) and the answers /api/buildup-window
 * would give for a few windows. The shapes differ by window, so a chart that follows the window looks different for each. Never shown to anyone.
 */
export const EXPIRIES = ["2026-12-31", "2027-01-28"];
export const SPOT = 24810;
export const ATM = 24800;
export type Look = "prev" | "30m" | "morning";

const SCALE: Record<Look, number> = { prev: 420_000, "30m": 90_000, morning: 240_000 };
const SEED: Record<Look, number> = { prev: 0.3, "30m": 1.7, morning: 2.9 };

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

/** What /api/buildup-window answers for a look: the band of 25 strikes, over [from, to) minutes after midnight IST. */
export function windowFor(look: Look, from: number, to: number, o: Partial<BuildupWindowData> = {}): BuildupWindowData {
  return {
    source: "live",
    date: "2026-12-04",
    liveSession: false,
    firstMin: 9 * 60 + 15,
    lastMin: 15 * 60 + 30,
    from,
    to,
    rows: rowsFor(look, ATM - 12 * 50, ATM + 12 * 50),
    partial: false,
    ...o,
  };
}

/** Which look a request to /api/buildup-window asks for: the last 30 minutes, or the morning from 09:45 to 11:00, or the one a test names. */
export function lookOf(url: string): { look: Look; from: number; to: number } {
  const q = new URL(url).searchParams;
  const hm = (s: string | null, fb: number) => (s ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5)) : fb);
  if (q.get("back")) {
    const b = Number(q.get("back"));
    return { look: "30m", from: 15 * 60 + 30 - b, to: 15 * 60 + 30 };
  }
  return { look: "morning", from: hm(q.get("from"), 9 * 60 + 45), to: hm(q.get("to"), 11 * 60) };
}
