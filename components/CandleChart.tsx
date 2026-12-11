"use client";

import React, { useMemo } from "react";
import { maSeries, emaSeries, bollingerBands } from "@/lib/indicators";
import { useElementWidth } from "@/lib/useElementWidth";
import type { Candle } from "@/lib/types";
import { useTheme } from "@/lib/theme/store";
import { CHART_LINES, DIRECTION } from "@/lib/theme/tokens";

interface CandleChartProps {
  candles: Candle[];
  showMA?: boolean;
  showVolume?: boolean;
  showBB?: boolean;
  showEMA?: boolean;
  compareSeries?: Candle[] | null;
  customSeries?: (number | null)[] | null;
}

export default function CandleChart({
  candles,
  showMA,
  showVolume,
  showBB,
  showEMA,
  compareSeries,
  customSeries,
}: CandleChartProps) {
  // up / down follow the colour-blind setting (never the accent); grid and labels come from the page's own greys so they read in both modes
  const { prefs, mode } = useTheme();
  const dir = DIRECTION[prefs.colourBlind ? "cb" : "normal"][mode];
  // On phones draw at the real width (so text is its true size) and a 260px height; desktop keeps the
  // 900-unit canvas it always had.
  const [boxRef, measured] = useElementWidth<HTMLDivElement>(900);
  const compact = measured < 640;
  const width = compact ? measured : 900,
    height = compact ? 260 : showVolume ? 340 : 300;
  const labelPx = compact ? 12 : 10;
  const padL = 8,
    padR = compact ? 66 : 58,
    padT = 14;
  const volH = showVolume ? 60 : 0;
  const padB = 20 + volH;
  const highs = candles.map((c) => c.high),
    lows = candles.map((c) => c.low);
  let max = Math.max(...highs),
    min = Math.min(...lows);
  const bb = showBB ? bollingerBands(candles, 20, 2) : null;
  if (bb) {
    const bbVals = [...bb.upper, ...bb.lower].filter((v): v is number => v != null);
    if (bbVals.length) {
      max = Math.max(max, ...bbVals);
      min = Math.min(min, ...bbVals);
    }
  }
  if (customSeries) {
    const csVals = customSeries.filter((v): v is number => v != null);
    if (csVals.length) {
      max = Math.max(max, ...csVals);
      min = Math.min(min, ...csVals);
    }
  }
  const range = max - min || 1;
  const chartW = width - padL - padR,
    chartH = height - padT - padB;
  const n = candles.length,
    step = chartW / n,
    candleW = Math.max(2, step * 0.56);
  const xFor = (i: number) => padL + i * step + step / 2;
  const yFor = (v: number) => padT + chartH - ((v - min) / range) * chartH;
  const gridVals = Array.from({ length: 5 }, (_, i) => min + (range * i) / 4);
  const ma10 = showMA ? maSeries(candles, 10) : null;
  const ma30 = showMA ? maSeries(candles, 30) : null;
  const ema20 = showEMA ? emaSeries(candles, 20) : null;
  const maxVol = Math.max(...candles.map((c) => c.volume));
  const volY = height - volH;

  const pathFor = (series: (number | null)[]) =>
    series
      .map((v, i) => (v == null ? null : `${series[i - 1] == null ? "M" : "L"} ${xFor(i)} ${yFor(v)}`))
      .filter(Boolean)
      .join(" ");

  const cmpPath = useMemo(() => {
    if (!compareSeries || compareSeries.length !== candles.length) return null;
    const base = compareSeries[0]?.close;
    if (!base) return null;
    const normalized = compareSeries.map(
      (c) => min + ((c.close / base - 1) * 8 + 0.5) * range * 0.5 + range * 0.25
    );
    return pathFor(normalized);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compareSeries, candles.length, min, range]);

  return (
    <div ref={boxRef} className="h-full w-full">
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-full w-full touch-pan-y"
    >
      {gridVals.map((v, i) => (
        <g key={i}>
          <line x1={padL} x2={width - padR + 8} y1={yFor(v)} y2={yFor(v)} stroke="var(--color-slate-200)" strokeWidth="1" />
          <text
            x={width - padR + 12}
            y={yFor(v) + 3}
            fontSize={labelPx}
            fill="var(--color-slate-500)"
            fontFamily="ui-monospace, monospace"
          >
            {v >= 1000 ? v.toFixed(0) : v.toFixed(2)}
          </text>
        </g>
      ))}
      {bb && (
        <>
          <path d={pathFor(bb.upper)} fill="none" stroke={CHART_LINES.bands} strokeWidth="1" strokeDasharray="3 3" opacity="0.7" />
          <path d={pathFor(bb.lower)} fill="none" stroke={CHART_LINES.bands} strokeWidth="1" strokeDasharray="3 3" opacity="0.7" />
        </>
      )}
      {candles.map((c, i) => {
        const isUp = c.close >= c.open;
        const color = isUp ? dir.up : dir.down;
        const x = xFor(i);
        const bodyTop = yFor(Math.max(c.open, c.close));
        const bodyH = Math.max(1, Math.abs(yFor(c.open) - yFor(c.close)));
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={yFor(c.high)} y2={yFor(c.low)} stroke={color} strokeWidth="1" />
            <rect x={x - candleW / 2} y={bodyTop} width={candleW} height={bodyH} fill={color} />
          </g>
        );
      })}
      {showMA && ma10 && <path d={pathFor(ma10)} fill="none" stroke={CHART_LINES.ma10} strokeWidth="1.4" />}
      {showMA && ma30 && <path d={pathFor(ma30)} fill="none" stroke={CHART_LINES.ma30} strokeWidth="1.4" />}
      {showEMA && ema20 && <path d={pathFor(ema20)} fill="none" stroke={CHART_LINES.ema20} strokeWidth="1.4" />}
      {customSeries && <path d={pathFor(customSeries)} fill="none" stroke={CHART_LINES.custom} strokeWidth="1.6" />}
      {cmpPath && (
        <path d={cmpPath} fill="none" stroke={CHART_LINES.compare} strokeWidth="1.2" strokeDasharray="2 2" opacity="0.85" />
      )}
      {showVolume && (
        <g>
          <line x1={padL} x2={width - padR + 8} y1={volY} y2={volY} stroke="var(--color-slate-200)" strokeWidth="1" />
          {candles.map((c, i) => {
            const isUp = c.close >= c.open;
            // Indices report zero volume, so maxVol can be 0 — avoid 0/0 = NaN in the SVG.
            const h = maxVol > 0 ? (c.volume / maxVol) * (volH - 8) : 0;
            const x = xFor(i);
            return (
              <rect
                key={i}
                x={x - candleW / 2}
                y={height - h}
                width={candleW}
                height={h}
                fill={isUp ? dir.up : dir.down}
                fillOpacity={0.33}
              />
            );
          })}
        </g>
      )}
    </svg>
    </div>
  );
}
