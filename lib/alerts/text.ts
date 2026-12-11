import { fmt } from "@/lib/helpers";
import { typeOf } from "@/lib/symbols";
import { frameOf } from "@/lib/technicals/frames";
import { fmtClock, fmtDay } from "@/lib/technicals/freshness";
import { istDay } from "@/lib/technicals/pivots";
import type { Alert, AlertKind, AlertSpec } from "./types";

/** The one line the app says about where alerts live and when they work. It is on every screen that sets or lists them. */
export const ONLY_WHILE_OPEN = "Alerts work only while Zestoxx is open on this device.";

/** Where an alert is kept, said the same way on every screen that sets or lists one. */
export const ACCOUNT_LABEL = "Saved to your account";
export const DEVICE_LABEL = "This device only";

/** The setup screen's plain statement for a price alert saved with the account (said after ACCOUNT_LABEL): it is on every device you sign in on, and it is still only checked while the app is open. */
export const ACCOUNT_NOTE = "It is there on every device you sign in on, and it is checked only while Zestoxx is open.";

/** What a fired price alert that was saved with the account leaves behind: the account drops it, as it always did, and this device keeps the record. */
export const ACCOUNT_FIRED_NOTE = "Removed from your account when it fired. This record of it is kept on this device only.";

export const KIND_LABEL: Record<string, string> = {
  move: "Price move",
  level: "Price level",
  "sma-5-20": "5 & 20 average",
  "sma-50-200": "50 & 200 average",
  rsi: "RSI (14)",
  breakout: "20-bar breakout",
};

/** the option an alert was made from, as KIND_LABEL names it */
export const optionOf = (s: AlertSpec): string => (s.kind === "sma" ? `sma-${s.pair}` : s.kind);

const frameWord = (id: string): string => `${frameOf(id as never).label} candles`;

/** What an alert waits for, in a phrase that follows "Alert me when ...". */
export function describe(symbol: string, s: AlertSpec): string {
  const type = typeOf(symbol);
  switch (s.kind) {
    case "level":
      return `the price goes ${s.side} ${fmt(s.level, type)}`;
    case "move": {
      const how = s.dir === "up" ? "rises" : s.dir === "down" ? "falls" : "moves up or down";
      const from = s.basis === "day" ? "the previous close" : s.ref ? `the price when set (${fmt(s.ref, type)})` : "the price when set";
      return `the price ${how} ${s.pct}% from ${from}`;
    }
    case "sma": {
      const [f, sl] = s.pair.split("-");
      return `the ${f}-bar average moves ${s.side} the ${sl}-bar average (${frameWord(s.frame)})`;
    }
    case "rsi":
      return `RSI (14) moves ${s.side} ${s.level} (${frameWord(s.frame)})`;
    case "breakout": {
      const side = s.dir === "up" ? "above the prior 20-bar high" : s.dir === "down" ? "below the prior 20-bar low" : "above the prior 20-bar high or below its low";
      return `a bar closes ${side} (${frameWord(s.frame)})`;
    }
  }
}

/** The plain statement of where and when an alert of this kind is checked. */
export function whereChecked(kind: AlertKind, frame?: string): string {
  if (kind === "move" || kind === "level") {
    return "Checked against prices Zestoxx is already loading: your watchlist, your holdings and the page you have open. If there is no real price for the symbol, it does not fire.";
  }
  return `Checked only while the Technicals page for this symbol is open${frame ? ` on the ${frameOf(frame as never).label} time frame` : ""}, on closed candles. It cannot fire while that page is shut.`;
}

/** "Fired 14:32 on 10 Dec 2026 at ₹1,305.00" for the triggered list */
export function firedLine(a: Alert): string | null {
  if (!a.fired) return null;
  return `Fired at ${fmtClock(a.fired.at)} on ${fmtDay(istDay(a.fired.at))} · price ${fmt(a.fired.price, typeOf(a.symbol))}`;
}
