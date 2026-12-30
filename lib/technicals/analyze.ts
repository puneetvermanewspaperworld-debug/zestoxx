import { rsi as rsiSeries, type TBar } from "./indicators";
import { classicPivots, istDay, lastPeriod, periodBefore, previousPeriod, sessionsOf, type Period, type Pivots } from "./pivots";
import { lastCloseTime, previousTradingDay } from "../market-calendar";
import { indicatorReads, maState, rsiZone, RSI_PERIOD, type Counts, type MaState, type Read, type RsiZone } from "./reads";
import { breakoutWatch, buildEvents, squeezeState, type BreakoutWatch, type Squeeze, type TEvent } from "./events";
import { fmtDay, freshness, type Freshness, type MarketNow } from "./freshness";
import type { Frame } from "./frames";
import type { BarRow } from "../chart/intervals";

/** Everything the Technicals page shows for one symbol and one time frame, worked out from the candles alone. Pure: the page only draws it. */
export interface Analysis {
  bars: TBar[];
  /** the bars that are finished: the one still forming is left out of every reading that needs a close */
  closed: TBar[];
  fresh: Freshness;
  /** the latest price in the candles (the forming bar's close when there is one); null with no candles */
  price: number | null;
  reads: Read[];
  counts: Counts;
  sma5v20: MaState;
  sma50v200: MaState;
  rsi: { value: number; zone: RsiZone } | null;
  /** the classic pivot levels, the day they come from, and what they are for; null when there is no day to work them from */
  pivots: {
    levels: Pivots;
    period: Period;
    basis: PivotBasis;
    label: string;
    /** the trading day the levels SHOULD come from, by the NSE calendar (the day before today while the market is open, the last session otherwise) */
    expected: string;
    /** true when the candles do not hold that day, so the levels come from an older one: the card says so */
    gap: boolean;
    /** true when the market is open but the newest candle is not today's, so its close is not the price now: the price is not drawn */
    priceStale: boolean;
  } | null;
  watch: BreakoutWatch;
  squeeze: Squeeze;
  events: TEvent[];
}

/**
 * What the pivot levels are for:
 *  - "next-session": the market is shut and the latest day in the candles is a whole day (a weekend, a holiday, after the close, or before the open): the levels
 *    come from that day and are for the next session;
 *  - "today": the market is open: they come from the day before today and are the ones in force now;
 *  - "previous": the market is shut but the latest day's candles stop short of the close (the feed has a gap): they come from the day before it, and say so.
 */
export type PivotBasis = "next-session" | "today" | "previous";

/** Minutes after midnight, Indian time, of the end of the bar: a day's candles that end at 15:20 or later are the whole day. */
const WHOLE_DAY_END = 15 * 60 + 20;
const minutesOfDay = (ms: number): number => {
  const d = new Date(ms + 19_800_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

export function pivotBasis(bars: readonly TBar[], frame: Frame, market: MarketNow): PivotBasis {
  if (market.open) return "today";
  const last = bars[bars.length - 1];
  if (!last) return "today";
  const whole = frame.barSeconds === null || minutesOfDay(last.t + frame.barSeconds * 1000) >= WHOLE_DAY_END;
  return whole ? "next-session" : "previous";
}

export const pivotLabel = (basis: PivotBasis, date: string): string =>
  basis === "next-session" ? `Levels for the next session, from ${fmtDay(date)}` : basis === "today" ? `Levels for today's session, from ${fmtDay(date)}` : `Levels from the day before the latest, ${fmtDay(date)}`;

export const rowsToBars = (rows: readonly BarRow[]): TBar[] => rows.map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));

export function analyze(bars: readonly TBar[], frame: Frame, now: number, market: MarketNow): Analysis {
  const fresh = freshness(bars, frame, now, market);
  const closed = fresh.forming ? bars.slice(0, -1) : bars.slice();
  const price = bars.length ? bars[bars.length - 1].c : null;
  const { reads, counts } = indicatorReads(closed);
  const closes = closed.map((b) => b.c);
  const r = rsiSeries(closes, RSI_PERIOD)[closes.length - 1] ?? null;

  // the levels that were in force on the latest day (the day before it): the pivot crossings among the events are measured against them
  const prev = previousPeriod(bars);
  const levels = prev ? classicPivots(prev.high, prev.low, prev.close) : null;
  // the levels the page shows: from the latest whole day when the market is shut, from the day before today while it is open
  const basis = pivotBasis(bars, frame, market);
  // while it is open: the newest whole day BEFORE today by the Indian date (the newest candle may be yesterday's, when today's daily candle has not arrived yet)
  const today = istDay(now);
  const shown = basis === "today" ? periodBefore(bars, today) : basis === "next-session" ? lastPeriod(bars) : prev;
  const expected = basis === "today" ? previousTradingDay(today) : istDay(lastCloseTime(new Date(now)).getTime());
  const lastBarDay = bars.length ? istDay(bars[bars.length - 1].t) : null;
  const shownLevels = shown ? classicPivots(shown.high, shown.low, shown.close) : null;
  const days = sessionsOf(closed);
  const latestDay = days[days.length - 1];
  const from = latestDay ? closed.length - latestDay.bars.length : 0;

  return {
    bars: bars.slice(),
    closed,
    fresh,
    price,
    reads,
    counts,
    sma5v20: maState(closes, 5, 20),
    sma50v200: maState(closes, 50, 200),
    rsi: r === null ? null : { value: r, zone: rsiZone(r) },
    pivots:
      shown && shownLevels
        ? { levels: shownLevels, period: shown, basis, label: pivotLabel(basis, shown.date), expected, gap: basis !== "previous" && shown.date !== expected, priceStale: market.open && lastBarDay !== null && lastBarDay < today }
        : null,
    watch: breakoutWatch(closed, price, fresh.forming),
    squeeze: squeezeState(closed),
    events: buildEvents(closed, { pivots: prev && levels ? { levels, date: prev.date, from } : null }),
  };
}
