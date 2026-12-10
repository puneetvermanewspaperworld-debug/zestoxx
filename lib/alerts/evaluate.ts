import { fmt } from "@/lib/helpers";
import { typeOf } from "@/lib/symbols";
import { frameOf, type FrameId } from "@/lib/technicals/frames";
import { fmtClock, fmtDay } from "@/lib/technicals/freshness";
import { buildEvents, findBreakouts } from "@/lib/technicals/events";
import { rsi, type TBar } from "@/lib/technicals/indicators";
import { istDay } from "@/lib/technicals/pivots";
import { RSI_PERIOD } from "@/lib/technicals/reads";
import type { Alert, AlertSpec, Fired } from "./types";

/**
 * Has an alert fired? Pure: prices and candles in, a Fired or null out. No network, no clock of its own, no storage.
 *
 *  - A price alert (a move from a reference, a level) is checked against ONE real price. No real price (null, 0, not a number) never fires it.
 *  - A candle alert (an average cross, RSI against a level, a 20-bar breakout) is checked against CLOSED bars only, and only against bars that came after
 *    the alert was armed (`armedT`, the start of the last closed bar it first saw), so an event that is already in the past never fires it. The indicator
 *    arithmetic is lib/technicals' own (buildEvents, findBreakouts, rsi): nothing is worked out a second time here.
 */

/** the price now (a real quote, or null) and the previous close it is measured against (null when the feed has none) */
export interface PriceNow {
  price: number | null;
  prevClose: number | null;
}

const real = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/** "1.50" style for a share of a price */
const pct = (n: number): string => n.toFixed(2);

/** when a bar happened, in words: the day, and the time of day for an intraday bar */
export function barWhen(t: number, frame: FrameId): string {
  const day = fmtDay(istDay(t));
  return frameOf(frame).barSeconds ? `${day}, ${fmtClock(t)}` : day;
}

export function checkPrice(a: Alert, now: PriceNow, at: number): Fired | null {
  if (a.status !== "active") return null;
  const p = now.price;
  if (!real(p)) return null;
  const type = typeOf(a.symbol);
  const s = a.spec;
  if (s.kind === "level") {
    const hit = s.side === "above" ? p >= s.level : p <= s.level;
    return hit ? { at, price: p, text: `Your alert fired: ${a.symbol} is ${s.side} ${fmt(s.level, type)}, at ${fmt(p, type)}.` } : null;
  }
  if (s.kind === "move") {
    const ref = s.basis === "day" ? now.prevClose : s.ref;
    if (!real(ref)) return null;
    const chg = ((p - ref) / ref) * 100;
    const hit = s.dir === "up" ? chg >= s.pct : s.dir === "down" ? chg <= -s.pct : Math.abs(chg) >= s.pct;
    if (!hit) return null;
    const from = s.basis === "day" ? "the previous close" : "the price when you set the alert";
    return { at, price: p, text: `Your alert fired: ${a.symbol} is ${chg >= 0 ? "up" : "down"} ${pct(Math.abs(chg))}% from ${from} (${fmt(ref, type)}), at ${fmt(p, type)}.` };
  }
  return null;
}

export interface CandleResult {
  fired: Fired | null;
  /** set when the alert had not seen candles yet: it is armed from the last closed bar, which is this */
  armedT: number | null;
}

export function checkCandles(a: Alert, closed: readonly TBar[], frame: FrameId, at: number): CandleResult {
  const none: CandleResult = { fired: null, armedT: null };
  const s = a.spec;
  if (a.status !== "active" || closed.length === 0) return none;
  if (s.kind !== "sma" && s.kind !== "rsi" && s.kind !== "breakout") return none;
  if (s.frame !== frame) return none;
  const lastT = closed[closed.length - 1].t;
  // first sight of candles: start watching from here. Whatever happened before is not an alert.
  if (s.armedT === null) return { fired: null, armedT: lastT };

  const after = (i: number): boolean => closed[i].t > (s.armedT as number);
  const done = (i: number, text: string): CandleResult => ({ fired: { at, price: closed[i].c, barT: closed[i].t, text: `Your alert fired: ${text}` }, armedT: null });
  const type = typeOf(a.symbol);

  if (s.kind === "sma") {
    const [f, sl] = s.pair.split("-");
    const want = `cross-${f}-${sl}-${s.side === "above" ? "up" : "down"}`;
    const hit = buildEvents(closed).find((e) => e.kind === want && after(e.index));
    if (!hit) return none;
    const verb = s.side === "above" ? "above" : "below";
    return done(hit.index, `on ${a.symbol}, the ${f}-bar average moved ${verb} the ${sl}-bar average on the ${barWhen(closed[hit.index].t, frame)} bar (close ${fmt(closed[hit.index].c, type)}).`);
  }

  if (s.kind === "rsi") {
    const r = rsi(closed.map((b) => b.c), RSI_PERIOD);
    for (let i = 1; i < closed.length; i++) {
      const [p, c] = [r[i - 1], r[i]];
      if (p === null || c === null || !after(i)) continue;
      const crossed = s.side === "above" ? p < s.level && c >= s.level : p > s.level && c <= s.level;
      if (crossed) return done(i, `on ${a.symbol}, RSI (14) moved ${s.side} ${s.level}, from ${p.toFixed(1)} to ${c.toFixed(1)}, on the ${barWhen(closed[i].t, frame)} bar (close ${fmt(closed[i].c, type)}).`);
    }
    return none;
  }

  const hit = findBreakouts(closed).find((b) => after(b.index) && (s.dir === "either" || b.dir === s.dir));
  if (!hit) return none;
  return done(hit.index, `on ${a.symbol}, a bar closed ${hit.dir === "up" ? "above the prior 20-bar high" : "below the prior 20-bar low"} (${fmt(hit.level, type)}) on the ${barWhen(closed[hit.index].t, frame)} bar (close ${fmt(hit.close, type)}).`);
}

/**
 * Would this alert fire the moment it was made (or put back)? Then it is refused with the reason, rather than firing at once. A price alert needs a real
 * price to tell; with none it is allowed (it waits for one), except a move from "the price now", which has nothing to measure from.
 * Returns the reason, or null when the alert is fine.
 */
export function problemWith(symbol: string, spec: AlertSpec, now: PriceNow): string | null {
  const type = typeOf(symbol);
  if (spec.kind === "level") {
    if (!(spec.level > 0) || !Number.isFinite(spec.level)) return "Enter a level above 0.";
    if (real(now.price) && (spec.side === "above" ? now.price >= spec.level : now.price <= spec.level)) {
      return `The price is already ${spec.side === "above" ? "at or above" : "at or below"} ${fmt(spec.level, type)}, so this would fire at once. Choose a level ${spec.side === "above" ? "above" : "below"} the price.`;
    }
    return null;
  }
  if (spec.kind === "move") {
    if (!(spec.pct > 0) || !Number.isFinite(spec.pct)) return "Enter a move above 0 per cent.";
    if (spec.pct > 50) return "Enter a move of 50 per cent or less.";
    if (spec.basis === "set" && !real(now.price)) return "There is no live price to measure from right now, so a move from the price now cannot be set. Try again when a price shows.";
    const probe: Alert = { id: "probe", symbol, createdAt: 0, status: "active", spec: spec.basis === "set" ? { ...spec, ref: now.price } : spec, seen: true };
    if (checkPrice(probe, now, 0)) return `The price has already moved ${spec.pct}% or more from the previous close, so this would fire at once. Choose a bigger move.`;
    return null;
  }
  if (spec.kind === "rsi" && !(spec.level > 0 && spec.level < 100)) return "Enter an RSI level between 0 and 100.";
  return null;
}
