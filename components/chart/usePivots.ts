"use client";

import { useEffect, useState } from "react";
import { isMarketOpen, isTradingDay, calendarCovers, istParts } from "@/lib/market-calendar";
import { pivotEligibility, pivotState, type PivotNow, type PivotSetting, type PivotState } from "@/lib/chart/pivot-points";
import { selectionFrom } from "@/lib/chart/intervals";
import type { AssetType } from "@/lib/types";
import { useCandles } from "./useCandles";

/** Weekdays, less the holidays of the year the market calendar knows; outside that year, weekdays only. */
const tradingDay = (date: string): boolean => (calendarCovers(date) ? isTradingDay(date) : ![0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay()));

const nowOf = (d: Date): PivotNow => {
  const p = istParts(d);
  return { date: p.date, minutes: p.minutes, open: isMarketOpen(d) };
};

/**
 * What the chart draws for its pivot-point setting. The levels come from the DAILY candles (about three months), read through our own cached /api/candles for the
 * symbol: when the chart is itself on daily candles over three months it is the very same read (no new call), otherwise one more. Nothing is read while the pivots are
 * off, or on a chart they are hidden on. No new feed: it is the same candle endpoint, the same cache.
 */
export function usePivots(opts: { setting: PivotSetting; symbol: string; interval: string; assetType: AssetType; /** real candles from the exchange (not the app's simulated series) */ real: boolean }): PivotState {
  const { setting, symbol, interval, assetType, real } = opts;
  const crypto = assetType === "crypto";
  const can = pivotEligibility({ interval, crypto }).ok && real;
  const daily = useCandles({ enabled: setting.on && can, symbol, selection: selectionFrom("1D", "3M"), price: undefined });
  // the clock moves a minute at a time: the close, the open, midnight
  const [now, setNow] = useState<PivotNow>(() => nowOf(new Date()));
  useEffect(() => {
    if (!setting.on) return;
    const id = setInterval(() => setNow((prev) => {
      const n = nowOf(new Date());
      return n.date === prev.date && n.minutes === prev.minutes && n.open === prev.open ? prev : n;
    }), 30_000);
    return () => clearInterval(id);
  }, [setting.on]);
  if (setting.on && !real && pivotEligibility({ interval, crypto }).ok) return { kind: "hidden", note: "Pivot points need real candles from the exchange; this chart is a simulated series." };
  return pivotState({ setting, interval, crypto, daily: { status: daily.status, bars: daily.bars }, now, tradingDay });
}
