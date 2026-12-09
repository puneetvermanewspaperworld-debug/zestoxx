import type { IntervalId, RangeId } from "../chart/intervals";

/**
 * The time frames of the Technicals page, and the candles each is worked out from: the same /api/candles feed and caches the chart uses (the interval
 * and range are ones the chart offers together). Five days of bars is enough for the minute frames, a month for the half-hour and the hour, a year for
 * the day; where there are too few bars for an indicator the page shows '--' for it and says how many it has.
 */
export type FrameId = "1m" | "3m" | "5m" | "10m" | "15m" | "30m" | "1h" | "1D";

export interface Frame {
  id: FrameId;
  label: string;
  interval: IntervalId;
  range: RangeId;
  /** a bar's length in seconds; null for a daily bar */
  barSeconds: number | null;
}

export const FRAMES: Frame[] = [
  { id: "1m", label: "1m", interval: "1m", range: "5D", barSeconds: 60 },
  { id: "3m", label: "3m", interval: "3m", range: "5D", barSeconds: 180 },
  { id: "5m", label: "5m", interval: "5m", range: "5D", barSeconds: 300 },
  { id: "10m", label: "10m", interval: "10m", range: "5D", barSeconds: 600 },
  { id: "15m", label: "15m", interval: "15m", range: "5D", barSeconds: 900 },
  { id: "30m", label: "30m", interval: "30m", range: "1M", barSeconds: 1800 },
  { id: "1h", label: "1h", interval: "1h", range: "1M", barSeconds: 3600 },
  { id: "1D", label: "1D", interval: "1D", range: "1Y", barSeconds: null },
];
/** the frame the page opens on: one daily-candles request, the one the chart makes for a year of days (so it is often already cached) */
export const DEFAULT_FRAME: FrameId = "1D";
export const isFrameId = (v: unknown): v is FrameId => FRAMES.some((f) => f.id === v);
export const frameOf = (id: FrameId): Frame => FRAMES.find((f) => f.id === id) as Frame;
