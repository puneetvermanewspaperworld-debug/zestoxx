import React from "react";
import type { TBar } from "@/lib/technicals/indicators";

/**
 * A small candle chart in plain SVG: the bars it is given, the one at `mark` picked out with a band behind it and a marker under it. No axes: it shows
 * the shape of the move around an event, and the numbers are in the words beside it.
 */
export default function MiniChart({
  bars,
  mark,
  width,
  height,
  label,
  testId,
}: {
  bars: readonly TBar[];
  /** the index in `bars` of the bar to mark; omit for none */
  mark?: number;
  width: number;
  height: number;
  label: string;
  testId?: string;
}) {
  if (bars.length === 0) return null;
  const padY = 5;
  const markRoom = mark === undefined ? 0 : 9;
  let hi = -Infinity;
  let lo = Infinity;
  for (const b of bars) {
    if (b.h > hi) hi = b.h;
    if (b.l < lo) lo = b.l;
  }
  const span = hi - lo || Math.max(hi * 0.001, 0.01);
  const plotH = height - padY * 2 - markRoom;
  const y = (v: number) => padY + ((hi - v) / span) * plotH;
  const slot = width / bars.length;
  const bw = Math.max(1.5, Math.min(slot * 0.62, 9));
  return (
    <svg role="img" aria-label={label} data-testid={testId} width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block max-w-full shrink-0">
      {mark !== undefined && mark >= 0 && mark < bars.length && <rect data-testid="mini-mark-band" x={mark * slot} y={0} width={slot} height={height} className="fill-primary-500/10" />}
      {bars.map((b, i) => {
        const cx = i * slot + slot / 2;
        const up = b.c >= b.o;
        const cls = up ? "text-emerald-600" : "text-rose-500";
        const top = y(Math.max(b.o, b.c));
        const bot = y(Math.min(b.o, b.c));
        return (
          <g key={b.t} className={cls}>
            <line x1={cx} x2={cx} y1={y(b.h)} y2={y(b.l)} stroke="currentColor" strokeWidth={1} />
            <rect x={cx - bw / 2} y={top} width={bw} height={Math.max(1, bot - top)} fill="currentColor" />
          </g>
        );
      })}
      {mark !== undefined && mark >= 0 && mark < bars.length && (
        <path data-testid="mini-mark" d={`M ${mark * slot + slot / 2} ${height - 8} l -4 7 l 8 0 z`} className="fill-primary-600" />
      )}
    </svg>
  );
}
