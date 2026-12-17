import type { IvRankResponse } from "./iv-rank-response";

/**
 * The IV rank as the chain shows it, from what /api/iv-rank answered (null while it has not, or for a chain that is simulated). The rank is where the
 * at-the-money IV of the nearest expiry sits between the lowest and the highest stored over the window; before enough days are stored it says how many there
 * are, and a figure it cannot give is "--" with the reason.
 */
export interface IvRankView {
  state: "ok" | "building" | "none";
  value: string;
  /** one line of what the value is */
  basis: string;
}

export const IV_RANK_NONE = "No stored history to rank against";

export function ivRankView(r: IvRankResponse | null, simulated: boolean): IvRankView {
  if (simulated) return { state: "none", value: "--", basis: "Not shown for a simulated chain" };
  if (!r || r.status === "unavailable") return { state: "none", value: "--", basis: IV_RANK_NONE };
  if (r.status === "not-enough-data") {
    return { state: "building", value: `Building history: ${r.days} day${r.days === 1 ? "" : "s"}`, basis: `IV rank needs ${r.needed} stored days; ${r.days} so far` };
  }
  const lo = r.low.toFixed(2);
  const hi = r.high.toFixed(2);
  return {
    state: "ok",
    value: String(Math.round(r.rank)),
    basis: `The nearest expiry's at-the-money IV of ${r.current.toFixed(2)} on ${r.date} against the lowest (${lo}) and highest (${hi}) of ${r.days} stored days: 0 is the lowest, 100 the highest`,
  };
}
