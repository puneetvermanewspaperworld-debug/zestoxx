import type { OpenOrder } from "@/lib/types";
import { isStop, isTarget, stopLabel } from "@/lib/stops";
import { MASK_PNL } from "@/lib/privacy";

/**
 * The paper account's levels for the instrument on a chart, drawn as labelled horizontal lines: the average price of what is held (with the
 * profit or loss so far), and each open order, stop-loss, target and GTT. Every level comes from the account (holdings and open orders) as it
 * is: nothing here is placed, changed or worked out on its own. This file only decides which lines there are, what their tags say, and where
 * the tags sit so that none covers another.
 */
export type TradeLineKind = "avg" | "order" | "stop" | "target" | "gtt";

export interface TradeLine {
  /** "avg", or "o-" and the order's id */
  id: string;
  kind: TradeLineKind;
  price: number;
  /** the tag's words on a wide chart */
  label: string;
  /** the tag's words on a narrow one (a phone) */
  short: string;
  /** the open order behind the line (not the average price) */
  orderId?: number;
}

const num = (n: number): string => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A profit or loss in whole rupees with its sign: "0", "+1,250" or "-300". (Never "+-": the sign comes from the value.) */
export function pnlText(pnl: number): string {
  const whole = Math.round(pnl);
  if (whole === 0 || !Number.isFinite(whole)) return "0";
  return `${whole > 0 ? "+" : "-"}${Math.abs(whole).toLocaleString("en-IN")}`;
}

export interface TradeLineInput {
  holding?: { qty: number; avgPrice: number } | null;
  /** every open order of the account: the ones for another symbol are left out here */
  orders: readonly OpenOrder[];
  symbol: string;
  /** the last price, for the profit or loss; null when there is none */
  last: number | null;
  /** privacy mode: the profit or loss is shown as *** */
  hidden: boolean;
}

export function buildTradeLines(i: TradeLineInput): TradeLine[] {
  const out: TradeLine[] = [];
  const h = i.holding;
  if (h && h.qty > 0 && h.avgPrice > 0) {
    const pnl = i.last != null && i.last > 0 ? (i.last - h.avgPrice) * h.qty : null;
    const label = pnl == null ? `Avg ${num(h.avgPrice)}` : `Avg ${num(h.avgPrice)} · P&L ${i.hidden ? MASK_PNL : pnlText(pnl)}`;
    out.push({ id: "avg", kind: "avg", price: h.avgPrice, label, short: label });
  }
  const mine = i.orders.filter((o) => o.symbol === i.symbol && o.limitPrice > 0).sort((a, b) => a.id - b.id);
  for (const o of mine) {
    const p = num(o.limitPrice);
    const side = o.side === "buy" ? "Buy" : "Sell";
    if (o.orderType === "GTT") {
      if (isStop(o)) out.push({ id: `o-${o.id}`, kind: "stop", price: o.limitPrice, label: `${stopLabel(o)} ${p}${o.trail ? " · trailing" : ""}`, short: `SL ${p}${o.trail ? " · trailing" : ""}`, orderId: o.id });
      else if (isTarget(o)) out.push({ id: `o-${o.id}`, kind: "target", price: o.limitPrice, label: `${stopLabel(o)} ${p}`, short: `Tgt ${p}`, orderId: o.id });
      else out.push({ id: `o-${o.id}`, kind: "gtt", price: o.limitPrice, label: `${stopLabel(o)} ${p}`, short: `GTT ${p}`, orderId: o.id });
    } else {
      out.push({ id: `o-${o.id}`, kind: "order", price: o.limitPrice, label: `${side} ${o.orderType === "GTD" ? "GTD" : "limit"} ${p}`, short: `${side} ${p}`, orderId: o.id });
    }
  }
  return out;
}

export interface TagSlot {
  id: string;
  /** where the line is, in pixels from the top of the plot; null when the chart cannot place it */
  y: number | null;
}

export interface TagPlace {
  id: string;
  /** where the middle of the tag goes */
  y: number;
  /** where the line itself is (it can be off the plot: then the tag is pinned to the edge and says which way the line lies) */
  lineY: number;
  /** the line is above or below what the chart shows */
  edge: "above" | "below" | null;
}

/**
 * Where each tag sits. A tag is `tagH` tall; the tags are kept `gap` apart and inside the plot, so tags whose lines are close are stacked one
 * under the other, the first (the upper one) keeping its place and the rest moved down, or all of them moved up together at the foot of the
 * plot. A line above or below what is in sight gets its tag at the edge. A line the chart cannot place has no tag.
 */
export function layoutTags(slots: readonly TagSlot[], o: { height: number; tagH: number; gap?: number; margin?: number }): TagPlace[] {
  const gap = o.gap ?? 4;
  const margin = o.margin ?? 4;
  const step = o.tagH + gap;
  const min = margin + o.tagH / 2;
  const max = Math.max(min, o.height - margin - o.tagH / 2);
  const placed = slots.flatMap((s, order) => (s.y == null || !Number.isFinite(s.y) ? [] : [{ id: s.id, order, lineY: s.y, want: Math.min(max, Math.max(min, s.y)) }])).sort((a, b) => a.want - b.want || a.order - b.order);
  const pos: number[] = [];
  placed.forEach((p, i) => pos.push(i === 0 ? p.want : Math.max(p.want, pos[i - 1] + step)));
  // too low for the last: everything moves up together, as far as the top of the plot allows
  for (let i = pos.length - 1; i >= 0; i--) pos[i] = Math.max(min, Math.min(pos[i], i === pos.length - 1 ? max : pos[i + 1] - step));
  const byId = new Map(placed.map((p, i) => [p.id, { p, y: pos[i] }]));
  return slots.flatMap((s) => {
    const x = byId.get(s.id);
    if (!x) return [];
    const edge = x.p.lineY < 0 ? "above" : x.p.lineY > o.height ? "below" : null;
    return [{ id: s.id, y: x.y, lineY: x.p.lineY, edge } satisfies TagPlace];
  });
}

/** True when two boxes (top and bottom, in pixels) cover each other. */
export const overlaps = (a: { top: number; bottom: number }, b: { top: number; bottom: number }): boolean => a.top < b.bottom && b.top < a.bottom;
