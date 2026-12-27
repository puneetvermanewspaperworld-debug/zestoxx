"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import type { IChartApi, ISeriesApi, SeriesType } from "lightweight-charts";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { usePrivacy } from "@/components/usePrivacy";
import { useActionOpener } from "@/components/action/useAction";
import { useScreenMode } from "@/lib/useScreenMode";
import { buildTradeLines, layoutTags, pnlText, type TradeLine, type TradeLineKind } from "@/lib/chart/trade-lines";
import { MASK_PNL } from "@/lib/privacy";
import { CHART_LINE, CHART_LINES, DIRECTION } from "@/lib/theme/tokens";
import { fmtIsoDate } from "@/lib/helpers";
import { displayName } from "@/lib/contract";
import Sheet, { rowClass } from "./Sheet";
import { SetPriceSheet } from "./SetPrice";
import { trailAmountText } from "@/lib/trailing-stop";
import { pickMessage, roundToTick, tickFor } from "@/lib/chart/set-price";
import { typeOf } from "@/lib/symbols";
import { useTickSize } from "@/lib/useTickSize";

/** Each tag is 24 px tall; on a phone the tags are 44 px apart (centre to centre), so each has a finger's height of its own. */
const TAG_H = 24;
const TAG_GAP = { phone: 20, wide: 4 };
/** how far left of the price axis a tag ends */
const AXIS_GAP = 6;
/** a plot narrower than this gets the short tags */
const SHORT_BELOW = 480;

const num = (n: number): string => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** a label with its last word (the price) replaced */
const withPrice = (text: string, p: number): string => text.replace(/\S+$/, num(p));
/** a finger has to move this far (px) on the grab handle before it is a drag and not a tap */
const DRAG_SLOP = 6;

/** The line's colour: from the app's own tokens, so it holds in light, dark and the colour-blind look. */
function colourOf(kind: TradeLineKind, mode: "light" | "dark", colourBlind: boolean): string {
  const d = DIRECTION[colourBlind ? "cb" : "normal"][mode];
  switch (kind) {
    case "stop":
      return d.down;
    case "target":
      return d.up;
    case "order":
      return CHART_LINES.custom;
    case "gtt":
      return CHART_LINES.ma30;
    default:
      return CHART_LINE[mode];
  }
}

interface Geometry {
  ys: (number | null)[];
  height: number;
  width: number;
  axis: number;
}

/**
 * The paper account's levels for the instrument on the chart: a dashed line and a tag for the average price (with the profit or loss so far), each open
 * order, stop-loss, target and GTT. The levels are read from the account, so a line appears when an order is placed, moves when it is changed and goes
 * when it is cancelled. Tags stay left of the price axis and are laid out so that none covers another (lib/chart/trade-lines.ts). A tap on a tag opens a
 * small sheet with what the line is and the account's own ways to change or cancel it. Nothing here places an order.
 */
export default function TradeLines({ chart, series, symbol, last, mode, colourBlind, phone, shares = true }: {
  chart: IChartApi;
  series: ISeriesApi<SeriesType>;
  /** the account's name for the instrument: a share's symbol, or an option contract's id */
  symbol: string;
  /** the last price, for the profit or loss; the live price of the symbol when not given */
  last?: number | null;
  mode: "light" | "dark";
  colourBlind: boolean;
  phone: boolean;
  /** a share or an ETF (has resting orders and the order screens); false for an option contract, which has only its average price */
  shares?: boolean;
}) {
  const { holdings, openOrders, live } = useZestoxx();
  const { hidden } = usePrivacy();
  const price = last !== undefined ? last : live[symbol] > 0 ? live[symbol] : null;
  const holding = holdings[symbol] ?? null;
  const built = useMemo(() => buildTradeLines({ holding, orders: shares ? openOrders : [], symbol, last: price, hidden }), [holding, openOrders, symbol, price, hidden, shares]);
  // a stop-loss or target being dragged by its grab handle shows at the price under the finger
  const [drag, setDrag] = useState<{ id: string; price: number; ended: boolean } | null>(null);
  const [dragNote, setDragNote] = useState<string | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  const lines = useMemo(() => (drag ? built.map((l) => (l.id === drag.id ? { ...l, price: drag.price, label: withPrice(l.label, drag.price), short: withPrice(l.short, drag.price) } : l)) : built), [built, drag]);
  const layerEl = useRef<HTMLDivElement | null>(null);
  const press = useRef<{ id: string; pointer: number; startY: number; moved: boolean; price: number } | null>(null);
  const suppressClick = useRef(false);
  const type = typeOf(symbol);
  const listedTick = useTickSize(symbol);
  useEffect(() => {
    if (!moved) return;
    const t = setTimeout(() => setMoved(null), 4000);
    return () => clearTimeout(t);
  }, [moved]);
  useEffect(() => {
    if (!dragNote) return;
    const t = setTimeout(() => setDragNote(null), 5000);
    return () => clearTimeout(t);
  }, [dragNote]);
  const [geo, setGeo] = useState<Geometry | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  // Where each line is, now: read every frame (a drag on the price axis moves them), and only a change is drawn.
  useEffect(() => {
    if (lines.length === 0) return;
    let raf = 0;
    let lastKey = "";
    const tick = () => {
      const ys = lines.map((l) => {
        const y = series.priceToCoordinate(l.price);
        return y == null ? null : Math.round(y);
      });
      const pane = chart.panes()[0];
      const height = pane ? Math.round(pane.getHeight()) : 0;
      const width = Math.round(chart.chartElement().clientWidth);
      const axis = Math.round(chart.priceScale("right").width());
      const k = `${height}|${width}|${axis}|${ys.join(",")}`;
      if (k !== lastKey) {
        lastKey = k;
        setGeo({ ys, height, width, axis });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [chart, series, lines]);

  const places = useMemo(() => {
    if (!geo || geo.height <= 0) return [];
    return layoutTags(
      lines.map((l, i) => ({ id: l.id, y: geo.ys[i] ?? null })),
      { height: geo.height, tagH: TAG_H, gap: phone ? TAG_GAP.phone : TAG_GAP.wide }
    );
  }, [geo, lines, phone]);

  const chosen = lines.find((l) => l.id === picked) ?? null;
  // (a line that is gone, an order cancelled or filled, has no sheet: it is not found above)
  if (lines.length === 0 || !geo) return null;
  const narrow = geo.width < SHORT_BELOW;
  return (
    <>
      <div ref={layerEl} data-testid="trade-lines" data-count={lines.length} className="pointer-events-none absolute inset-0 z-[25] overflow-hidden">
        {places.map((p) => {
          const l = lines.find((x) => x.id === p.id);
          if (!l) return null;
          const colour = colourOf(l.kind, mode, colourBlind);
          const text = (p.edge === "above" ? "▲ " : p.edge === "below" ? "▼ " : "") + (narrow ? l.short : l.label);
          return (
            <React.Fragment key={l.id}>
              {p.edge === null && <div aria-hidden data-testid={`trade-line-${l.id}`} data-kind={l.kind} className="absolute left-0" style={{ top: p.lineY, right: geo.axis, borderTop: `1px dashed ${colour}` }} />}
              <button
                type="button"
                data-testid={`trade-tag-${l.id}`}
                data-kind={l.kind}
                data-edge={p.edge ?? ""}
                aria-label={`${l.label}. Show details`}
                onClick={() => {
                  if (suppressClick.current) {
                    suppressClick.current = false;
                    return;
                  }
                  setPicked(l.id);
                }}
                className="pointer-events-auto absolute flex items-center whitespace-nowrap rounded-md border bg-surface px-1.5 font-mono text-[12px] leading-none text-slate-900 shadow-sm"
                style={{ top: p.y - TAG_H / 2, height: TAG_H, right: geo.axis + AXIS_GAP, borderColor: colour, borderLeftWidth: 4 }}
              >
                {/* a finger's height around the tag, without making the tags overlap (they are 44 px apart on a phone) */}
                <span aria-hidden className="absolute -inset-x-1 -inset-y-2.5" />
                {shares && (l.kind === "stop" || l.kind === "target") && l.orderId != null && (
                  <span
                    aria-hidden
                    data-testid={`trade-grip-${l.id}`}
                    className="relative z-10 -ml-1 mr-0.5 flex h-full w-5 shrink-0 cursor-ns-resize items-center justify-center text-slate-500"
                    style={{ touchAction: "none" }}
                    onPointerDown={(e) => {
                      if (press.current || (e.pointerType === "mouse" && e.button !== 0)) return;
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      press.current = { id: l.id, pointer: e.pointerId, startY: e.clientY, moved: false, price: l.price };
                    }}
                    onPointerMove={(e) => {
                      const d = press.current;
                      if (!d || e.pointerId !== d.pointer || !layerEl.current) return;
                      if (!d.moved && Math.abs(e.clientY - d.startY) < DRAG_SLOP) return;
                      d.moved = true;
                      const raw = series.coordinateToPrice(e.clientY - layerEl.current.getBoundingClientRect().top);
                      if (raw == null) return;
                      d.price = roundToTick(raw as number, tickFor(type, listedTick));
                      setDrag({ id: d.id, price: d.price, ended: false });
                    }}
                    onPointerUp={(e) => {
                      const d = press.current;
                      if (!d || e.pointerId !== d.pointer) return;
                      press.current = null;
                      if (!d.moved) return;
                      suppressClick.current = true;
                      setTimeout(() => (suppressClick.current = false), 400);
                      const why = price != null ? pickMessage(l.kind === "stop" ? "stop" : "target", d.price, price) : "There is no price for this symbol yet.";
                      if (why) {
                        setDrag(null);
                        setDragNote(why);
                      } else setDrag({ id: d.id, price: d.price, ended: true });
                    }}
                    onPointerCancel={() => {
                      press.current = null;
                      setDrag(null);
                    }}
                  >
                    <GripVertical size={14} />
                    <span className="absolute -inset-y-2.5 -left-2 right-0" />
                  </span>
                )}
                {text}
              </button>
            </React.Fragment>
          );
        })}
      </div>
      {dragNote && (
        <p role="alert" data-testid="trade-line-drag-note" className="pointer-events-none absolute left-1 top-1 z-40 rounded-xl bg-amber-50 px-3 py-1.5 text-[12px] leading-snug text-amber-800 shadow ring-1 ring-amber-200" style={{ right: geo.axis + 4 }}>
          {dragNote}
        </p>
      )}
      {moved && (
        <p role="status" data-testid="trade-line-moved" className="pointer-events-none absolute left-1 top-1 z-40 rounded-xl bg-surface/95 px-3 py-2 text-[12px] text-slate-800 shadow ring-1 ring-slate-200" style={{ right: geo.axis + 4 }}>
          {moved}
        </p>
      )}
      {drag?.ended && (() => {
        const l = built.find((x) => x.id === drag.id);
        const o = l?.orderId != null ? openOrders.find((x) => x.id === l.orderId) : undefined;
        if (!l || !o) return null;
        return <SetPriceSheet kind={l.kind === "stop" ? "stop" : "target"} symbol={symbol} price={drag.price} order={o} onCancel={() => setDrag(null)} onDone={(t) => (setDrag(null), setMoved(t))} />;
      })()}
      {chosen && <LineSheet line={chosen} symbol={symbol} price={price} shares={shares} onClose={() => setPicked(null)} />}
    </>
  );
}

/** What a line is, and the account's own ways to change it: the GTT edit screen, the order screens, and cancelling. */
function LineSheet({ line, symbol, price, shares, onClose }: { line: TradeLine; symbol: string; price: number | null; shares: boolean; onClose: () => void }) {
  const { holdings, openOrders, cancelOrder } = useZestoxx();
  const { hidden } = usePrivacy();
  const openAction = useActionOpener();
  const wide = useScreenMode() === "wide";
  const [confirming, setConfirming] = useState(false);
  const order = line.orderId != null ? openOrders.find((o) => o.id === line.orderId) : undefined;
  const h = holdings[symbol];
  const name = displayName(symbol);
  const go = (a: Parameters<typeof openAction>[0]) => {
    onClose();
    openAction(a);
  };

  if (line.kind === "avg") {
    const pnl = h && price != null ? (price - h.avgPrice) * h.qty : null;
    return (
      <Sheet title={`Average price ${num(line.price)}`} onClose={onClose} testId="trade-line-sheet">
        <div className="space-y-1 px-3 pb-2 text-[13px] text-slate-700" data-testid="trade-line-details">
          <p>
            You hold {h?.qty ?? 0} of {name}, bought at an average of {num(line.price)}.
          </p>
          {price != null && <p>Last price {num(price)}.</p>}
          {pnl != null && (
            <p>
              Profit or loss so far: <span data-testid="trade-line-pnl">{hidden ? MASK_PNL : pnlText(pnl)}</span>
            </p>
          )}
        </div>
        {shares && !wide && (
          <div role="group" aria-label="Trade">
            <button type="button" data-testid="trade-line-buy" onClick={() => go({ kind: "order", symbol, side: "buy" })} className={rowClass()}>Buy more</button>
            <button type="button" data-testid="trade-line-sell" onClick={() => go({ kind: "order", symbol, side: "sell" })} className={rowClass()}>Sell</button>
          </div>
        )}
        {shares && wide && <p className="px-3 pb-2 text-[12px] text-slate-500">Buy and Sell are in the order panel beside the chart.</p>}
      </Sheet>
    );
  }

  if (!order) return null;
  const isGtt = order.orderType === "GTT";
  return (
    <Sheet title={line.label} onClose={onClose} testId="trade-line-sheet">
      <div className="space-y-1 px-3 pb-2 text-[13px] text-slate-700" data-testid="trade-line-details">
        <p>
          {order.side === "buy" ? "Buy" : "Sell"} {order.qty} {name} at {num(order.limitPrice)}.
        </p>
        {order.trail && (
          <p data-testid="trade-line-trail" className="font-mono text-[12.5px]">
            Trails by {trailAmountText(order.trail)}: it sits below the highest price seen ({num(order.trail.high)}), moves up when the price makes a new high and never moves down.
          </p>
        )}
        <p className="text-[12px] text-slate-500">
          {isGtt
            ? "Simulated: it trades when the price reaches the trigger, checked while Zestoxx is open."
            : order.orderType === "GTD" && order.expiryDate
              ? `Valid until ${fmtIsoDate(order.expiryDate)}. It fills when the live price reaches it while Zestoxx is open.`
              : "A day order: it fills when the live price reaches it while Zestoxx is open, and is cancelled at the end of today if not."}
        </p>
      </div>
      {isGtt && !wide && (
        <button type="button" data-testid="trade-line-modify" onClick={() => go({ kind: "gtt", symbol, editId: String(order.id) })} className={rowClass()}>
          Modify
        </button>
      )}
      {!isGtt && <p className="px-3 pb-2 text-[12px] text-slate-500">To change a limit order, cancel it and place a new one.</p>}
      {confirming ? (
        <div className="grid grid-cols-2 gap-2 px-1 pb-1">
          <button
            type="button"
            data-testid="trade-line-cancel-confirm"
            onClick={() => {
              cancelOrder(order.id);
              onClose();
            }}
            className="h-11 rounded-lg bg-down-600 text-[14px] font-medium text-white"
          >
            Yes, cancel it
          </button>
          <button type="button" onClick={() => setConfirming(false)} className="h-11 rounded-lg border border-slate-300 bg-surface text-[14px] font-medium text-slate-700">
            Keep it
          </button>
        </div>
      ) : (
        <button type="button" data-testid="trade-line-cancel" onClick={() => setConfirming(true)} className={rowClass() + " text-rose-600"}>
          Cancel order
        </button>
      )}
    </Sheet>
  );
}
