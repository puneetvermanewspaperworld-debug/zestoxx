import { rsi as rsiSeries, type TBar } from "./indicators";
import { classicPivots, previousPeriod, sessionsOf, type Period, type Pivots } from "./pivots";
import { indicatorReads, maState, rsiZone, RSI_PERIOD, type Counts, type MaState, type Read, type RsiZone } from "./reads";
import { breakoutWatch, buildEvents, squeezeState, type BreakoutWatch, type Squeeze, type TEvent } from "./events";
import { freshness, type Freshness, type MarketNow } from "./freshness";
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
  /** the classic pivot levels, and the period they come from; null when the candles hold only one day */
  pivots: { levels: Pivots; period: Period } | null;
  watch: BreakoutWatch;
  squeeze: Squeeze;
  events: TEvent[];
}

export const rowsToBars = (rows: readonly BarRow[]): TBar[] => rows.map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));

export function analyze(bars: readonly TBar[], frame: Frame, now: number, market: MarketNow): Analysis {
  const fresh = freshness(bars, frame, now, market);
  const closed = fresh.forming ? bars.slice(0, -1) : bars.slice();
  const price = bars.length ? bars[bars.length - 1].c : null;
  const { reads, counts } = indicatorReads(closed);
  const closes = closed.map((b) => b.c);
  const r = rsiSeries(closes, RSI_PERIOD)[closes.length - 1] ?? null;

  const prev = previousPeriod(bars);
  const levels = prev ? classicPivots(prev.high, prev.low, prev.close) : null;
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
    pivots: prev && levels ? { levels, period: prev } : null,
    watch: breakoutWatch(closed, price, fresh.forming),
    squeeze: squeezeState(closed),
    events: buildEvents(closed, { pivots: prev && levels ? { levels, date: prev.date, from } : null }),
  };
}
