import type { FrameId } from "@/lib/technicals/frames";

/**
 * Alerts that work while Zestoxx is open on this device. They are kept in this browser only (lib/alerts/store.ts): not in the account, not on a server.
 * Nothing here asks the market for anything: a price alert is checked against the prices the app already holds, and an indicator or breakout alert
 * against the candles the Technicals page has already loaded.
 */
export type AlertStatus = "active" | "paused" | "triggered";
export type Side = "above" | "below";
export type Dir = "up" | "down" | "either";

export type AlertSpec =
  /** the price moved this many per cent from a reference: yesterday's close ("day") or the price when the alert was set ("set", `ref` holds it) */
  | { kind: "move"; dir: Dir; pct: number; basis: "day" | "set"; ref: number | null }
  /** the price went above or below a level */
  | { kind: "level"; side: Side; level: number }
  /** the fast average moved above or below the slow one, on closed candles of `frame` */
  | { kind: "sma"; pair: "5-20" | "50-200"; side: Side; frame: FrameId; armedT: number | null }
  /** RSI (14) went above or below a level, on closed candles of `frame` */
  | { kind: "rsi"; side: Side; level: number; frame: FrameId; armedT: number | null }
  /** a bar closed beyond the highest high or lowest low of the 20 bars before it, on closed candles of `frame` */
  | { kind: "breakout"; dir: Dir; frame: FrameId; armedT: number | null };

export type AlertKind = AlertSpec["kind"];

/** What an alert saw when it fired: the real price, the real time (ms since the epoch), and a plain sentence. */
export interface Fired {
  at: number;
  price: number;
  text: string;
  /** for a candle alert, the start of the bar the event was on */
  barT?: number;
}

export interface Alert {
  id: string;
  symbol: string;
  /** ms since the epoch */
  createdAt: number;
  status: AlertStatus;
  spec: AlertSpec;
  fired?: Fired;
  /** false for a fired alert the person has not looked at yet: it is what the badge counts */
  seen: boolean;
  /**
   * Set only on the record of a price alert that was saved with the account and has fired. The account keeps no history (a fired price alert is removed
   * from it, as it always was), so this device keeps the record of the fire: the real price and time it fired at. It never watches anything.
   */
  via?: "account";
}

export const isCandleKind = (k: AlertKind): k is "sma" | "rsi" | "breakout" => k === "sma" || k === "rsi" || k === "breakout";
