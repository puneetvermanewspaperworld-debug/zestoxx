import React from "react";
import { PIVOT_ORDER, pivotValue, type PivotName, type Pivots } from "@/lib/technicals/pivots";

const fmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const MIN_GAP = 21;

/** Spread labels that would overlap: sorted top to bottom, each pushed down to keep MIN_GAP from the one above, then the block shifted back up if it ran past the end. */
function spread(ys: number[], max: number): number[] {
  const order = ys.map((y, i) => [y, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(ys.length);
  let prev = -Infinity;
  for (const [y, i] of order) {
    const v = Math.max(y, prev + MIN_GAP);
    out[i] = v;
    prev = v;
  }
  const over = Math.max(...out) - max;
  if (over > 0) {
    for (let k = order.length - 1, limit = max; k >= 0; k--) {
      const i = order[k][1];
      out[i] = Math.min(out[i], limit);
      limit = out[i] - MIN_GAP;
    }
  }
  return out;
}

/**
 * The seven classic pivot levels on a vertical number line, the highest at the top, each tick where its price falls, with the price marked on the same
 * line. Labels are moved apart where levels sit close together; a thin line joins each to its tick.
 */
export default function PivotLine({ levels, price }: { levels: Pivots; price: number | null }) {
  const H = 300;
  const top = 12;
  const bottom = H - 12;
  const vals = PIVOT_ORDER.map((n) => pivotValue(levels, n));
  const all = price === null ? vals : [...vals, price];
  const hi = Math.max(...all);
  const lo = Math.min(...all);
  const pad = (hi - lo) * 0.04 || 1;
  const y = (v: number) => top + ((hi + pad - v) / (hi - lo + 2 * pad)) * (bottom - top);
  const items: { key: string; name: PivotName | "Price"; v: number }[] = PIVOT_ORDER.map((n) => ({ key: n, name: n, v: pivotValue(levels, n) }));
  if (price !== null) items.push({ key: "price", name: "Price", v: price });
  const ticks = items.map((it) => y(it.v));
  const labelY = spread(ticks, H - 8);
  const sideOf = (n: string) => (n === "Price" ? "text-primary-700" : n.startsWith("R") ? "text-emerald-700" : n.startsWith("S") ? "text-rose-600" : "text-slate-700");
  const tickCls = (n: string) => (n === "Price" ? "stroke-primary-600" : n.startsWith("R") ? "stroke-emerald-600" : n.startsWith("S") ? "stroke-rose-500" : "stroke-slate-500");
  return (
    <svg role="img" aria-label="Pivot levels on a number line" data-testid="pivot-line" viewBox={`0 0 320 ${H}`} width="100%" height={H} className="block max-w-[360px]">
      <line x1={26} x2={26} y1={top} y2={bottom} className="stroke-slate-300" strokeWidth={2} />
      {items.map((it, i) => (
        <g key={it.key} data-testid={it.name === "Price" ? "pivot-price" : `pivot-${it.name}`}>
          {it.name === "Price" ? (
            <circle cx={26} cy={ticks[i]} r={5} className="fill-primary-600" />
          ) : (
            <line x1={18} x2={34} y1={ticks[i]} y2={ticks[i]} className={tickCls(it.name)} strokeWidth={3} />
          )}
          <line x1={36} x2={62} y1={ticks[i]} y2={labelY[i]} className="stroke-slate-200" strokeWidth={1} />
          <text x={66} y={labelY[i] + 4} className={`${sideOf(it.name)} fill-current`} fontSize={13} fontWeight={600}>
            {it.name === "Price" ? "Price" : it.name}
            <tspan dx={8} className="fill-slate-600" fontWeight={400} fontFamily="ui-monospace, monospace">
              {fmt(it.v)}
            </tspan>
          </text>
        </g>
      ))}
    </svg>
  );
}
