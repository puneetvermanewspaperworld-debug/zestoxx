"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Crosshair } from "lucide-react";
import type { IChartApi, ISeriesApi, SeriesType } from "lightweight-charts";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { usePrivacy } from "@/components/usePrivacy";
import { displayName } from "@/lib/contract";
import { fmt } from "@/lib/helpers";
import { pairPeers, reservedQty } from "@/lib/stops";
import { typeOf } from "@/lib/symbols";
import { useTickSize } from "@/lib/useTickSize";
import { MASK_PNL } from "@/lib/privacy";
import { pnlText } from "@/lib/chart/trade-lines";
import { trailAmountText } from "@/lib/trailing-stop";
import { keptStopLimit, pickMessage, resultIfTriggered, roundToTick, SET_NAME, tickFor, type SetKind } from "@/lib/chart/set-price";
import { CHART_LINE, DIRECTION } from "@/lib/theme/tokens";
import type { OpenOrder } from "@/lib/types";
import Sheet, { controlBtn } from "./Sheet";

const num = (n: number): string => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const wholeQty = (text: string): number | null => (/^\d+$/.test(text.trim()) && Number(text) >= 1 ? Number(text) : null);

const HINT: Record<SetKind, string> = {
  stop: "Tap the chart at the stop-loss price you want",
  target: "Tap the chart at the target price you want",
  gtt: "Tap the chart at the GTT trigger price you want",
};

/** The colour of the new line: the same tokens as the lines already on the chart, so it holds in light, dark and the colour-blind look. */
function colourOf(kind: SetKind, mode: "light" | "dark", colourBlind: boolean): string {
  const d = DIRECTION[colourBlind ? "cb" : "normal"][mode];
  if (kind === "stop") return d.down;
  if (kind === "target") return d.up;
  return CHART_LINE[mode];
}

/**
 * Pressing Stop-loss, Target or GTT: it starts "pick a price" on the chart (SetPriceLayer); pressing the one that is on leaves it. A stop-loss or a
 * target needs shares to sell (there is no short selling), so with none held, or with no live price, `note` says so instead. `press` is true when
 * the press did something (started or left the mode), false when it was refused.
 */
function useSetPress(symbol: string, kind: SetKind | null, onKind: (k: SetKind | null) => void) {
  const { holdings, live } = useZestoxx();
  const [note, setNote] = useState<string | null>(null);
  const held = holdings[symbol]?.qty ?? 0;
  const price = live[symbol] > 0;
  const press = (k: SetKind): boolean => {
    setNote(null);
    if (kind === k) {
      onKind(null);
      return true;
    }
    if (!price) {
      setNote("There is no live price for this symbol yet, so nothing can be placed against it.");
      return false;
    }
    if (k !== "gtt" && held < 1) {
      setNote(`You don't hold ${displayName(symbol)}, so there is nothing to put a ${SET_NAME[k]} on. Paper trading can only sell what you've bought; short selling isn't supported yet.`);
      return false;
    }
    onKind(k);
    return true;
  };
  return { note, setNote, press };
}

const LABEL: Record<SetKind, string> = { stop: "Stop-loss", target: "Target", gtt: "GTT" };
const choiceClass = (on: boolean) => "min-h-[44px] flex-1 whitespace-nowrap rounded-lg border px-2 text-[13px] font-semibold transition-colors disabled:opacity-50 " + (on ? "border-primary-400 bg-primary-50 text-primary-700" : "border-slate-200 bg-surface text-slate-700 hover:text-slate-900");

/**
 * One "Set price" button for the chart's tool row (a phone, or a wide chart in full screen: there a row under the chart would take its height).
 * It opens a small menu with Stop-loss, Target and GTT; choosing one starts pick-a-price, as the row's buttons do. The reasons a choice is
 * refused are in the menu, which stays open for them.
 */
export function SetPriceButton({ symbol, kind, onKind, ready }: { symbol: string; kind: SetKind | null; onKind: (k: SetKind | null) => void; ready: boolean }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  const { note, setNote, press } = useSetPress(symbol, kind, onKind);
  useEffect(() => {
    if (!open) return;
    const close = () => {
      setOpen(false);
      setNote(null);
    };
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector('[role="dialog"]')) return;
      e.stopImmediatePropagation();
      close();
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, setNote]);
  // not itself positioned: the menu hangs from the tool row (or from the corner it sits in), so it is as wide as it needs and never runs off the screen's left edge
  return (
    <div ref={wrap} className="shrink-0">
      <button
        type="button"
        data-testid="set-price-button"
        aria-label="Set price"
        title="Set price"
        aria-haspopup="true"
        aria-expanded={open}
        aria-pressed={kind != null}
        disabled={!ready}
        onClick={() => {
          setNote(null);
          setOpen((v) => !v);
        }}
        className={controlBtn(open || kind != null) + " disabled:opacity-50"}
      >
        <Crosshair size={18} aria-hidden />
      </button>
      {open && (
        <div data-testid="set-price-menu" className="absolute right-1 top-full z-50 mt-1 w-[17rem] rounded-xl bg-surface p-1.5 shadow-lg ring-1 ring-slate-200">
          <div className="flex gap-1.5" role="group" aria-label="Set a price on the chart">
            {(["stop", "target", "gtt"] as const).map((k) => (
              <button
                key={k}
                type="button"
                data-testid={`set-${k}`}
                aria-pressed={kind === k}
                onClick={() => {
                  if (press(k)) setOpen(false);
                }}
                className={choiceClass(kind === k)}
              >
                {LABEL[k]}
              </button>
            ))}
          </div>
          {note && (
            <p role="status" data-testid="set-price-note" className="px-1 pt-1.5 text-[12px] text-slate-600">
              {note}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The second row under a wide chart: Stop-loss, Target and GTT (a phone has the Set price button in its tool row instead, so the chart keeps its
 * height). Each starts "pick a price" on the chart (SetPriceLayer); pressing the one that is on leaves it.
 */
export function SetPriceRow({ symbol, kind, onKind, ready }: { symbol: string; kind: SetKind | null; onKind: (k: SetKind | null) => void; ready: boolean }) {
  const { note, press } = useSetPress(symbol, kind, onKind);
  const btn = (k: SetKind, label: string) => (
    <button
      key={k}
      type="button"
      data-testid={`set-${k === "stop" ? "stop" : k}`}
      aria-pressed={kind === k}
      disabled={!ready}
      onClick={() => press(k)}
      className={choiceClass(kind === k)}
    >
      {label}
    </button>
  );
  return (
    <div className="px-2 py-1" data-testid="set-price-row">
      <div className="flex gap-1.5" role="group" aria-label="Set a price on the chart">
        {btn("stop", "Stop-loss")}
        {btn("target", "Target")}
        {btn("gtt", "GTT")}
      </div>
      {note && (
        <p role="status" data-testid="set-price-note" className="mt-1 text-[12px] text-slate-600">
          {note}
        </p>
      )}
    </div>
  );
}

/** Leave on Escape (ahead of everything else that listens, so a chart in full screen stays) and on the Back gesture, which is a history step we add while the mode is on. */
function useLeave(active: boolean, leave: () => void) {
  const ref = useRef(leave);
  useEffect(() => {
    ref.current = leave;
  });
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector('[role="dialog"]')) return;
      e.stopImmediatePropagation();
      ref.current();
    };
    window.addEventListener("keydown", onKey, true);
    window.history.pushState({ zxSetPrice: true }, "");
    let popped = false;
    const onPop = () => {
      popped = true;
      ref.current();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("popstate", onPop);
      // left some other way: take our history step away again, unless the page has moved on from it
      if (!popped && (window.history.state as { zxSetPrice?: boolean } | null)?.zxSetPrice) window.history.back();
    };
  }, [active]);
}

/**
 * Pick-a-price mode, over the chart. While it is on, the next tap on the plot picks the price (rounded to the tick, checked for the kind) and a
 * dashed new line is drawn there with a confirm sheet; a tap on the wrong side shows why and the chart keeps waiting. Pinch, pan and scrolling
 * are the chart's own and are not taken over: the tap is read from the chart's click, which does not fire for a drag.
 */
export function SetPriceLayer({ chart, series, symbol, kind, mode, colourBlind, onExit }: { chart: IChartApi; series: ISeriesApi<SeriesType>; symbol: string; kind: SetKind | null; mode: "light" | "dark"; colourBlind: boolean; onExit: () => void }) {
  const { live } = useZestoxx();
  const last = live[symbol] > 0 ? live[symbol] : 0;
  const type = typeOf(symbol);
  const listedTick = useTickSize(symbol);
  // what was picked and what was said, for the kind they were made under: a new kind starts again with nothing picked
  const [picked, setPicked] = useState<{ kind: SetKind; price: number } | null>(null);
  const [said, setSaid] = useState<{ kind: SetKind; text: string } | null>(null);
  const draft = kind && picked?.kind === kind ? picked.price : null;
  const msg = kind && said?.kind === kind ? said.text : null;
  const [done, setDone] = useState<string | null>(null);
  const [y, setY] = useState<number | null>(null);
  const lastRef = useRef(last);
  useEffect(() => {
    lastRef.current = last;
  });

  useLeave(kind != null, onExit);

  useEffect(() => {
    if (!kind || draft != null) return;
    const handler = (p: { point?: { x: number; y: number } }) => {
      if (!p.point) return;
      const raw = series.coordinateToPrice(p.point.y);
      if (raw == null) return;
      const price = roundToTick(raw as number, tickFor(type, listedTick));
      const why = pickMessage(kind, price, lastRef.current);
      if (why) return setSaid({ kind, text: why });
      setSaid(null);
      setPicked({ kind, price });
    };
    // a second tap soon after the first (a retry after "tap lower") is a double click to the chart: it picks a price all the same
    chart.subscribeClick(handler);
    chart.subscribeDblClick(handler);
    return () => {
      chart.unsubscribeClick(handler);
      chart.unsubscribeDblClick(handler);
    };
  }, [chart, series, kind, draft, type, listedTick]);

  // where the new line is: read every frame (a drag on the price axis moves it)
  useEffect(() => {
    if (draft == null) return;
    let raf = 0;
    let lastY: number | null = null;
    const tick = () => {
      const c = series.priceToCoordinate(draft);
      const v = c == null ? null : Math.round(c);
      if (v !== lastY) {
        lastY = v;
        setY(v);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [series, draft]);

  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(null), 4000);
    return () => clearTimeout(t);
  }, [done]);

  const axis = Math.round(chart.priceScale("right").width());
  const colour = kind ? colourOf(kind, mode, colourBlind) : CHART_LINE[mode];
  return (
    <>
      {kind && (
        <div className="pointer-events-none absolute left-1 top-1 z-40 flex flex-col gap-1" style={{ right: axis + 4 }}>
          <div className="pointer-events-auto flex items-center gap-1 rounded-xl bg-surface/95 py-0.5 pl-3 pr-0.5 shadow ring-1 ring-slate-200" role="status" data-testid="set-price-hint">
            <span className="min-w-0 flex-1 text-[12px] leading-snug text-slate-800">{HINT[kind]}</span>
            <button type="button" data-testid="set-price-leave" onClick={onExit} className="min-h-[44px] shrink-0 rounded-lg px-3 text-[13px] font-semibold text-primary-700">
              Cancel
            </button>
          </div>
          {msg && (
            <p role="alert" data-testid="set-price-msg" className="pointer-events-auto rounded-xl bg-amber-50 px-3 py-1.5 text-[12px] leading-snug text-amber-800 shadow ring-1 ring-amber-200">
              {msg}
            </p>
          )}
        </div>
      )}
      {done && (
        <p role="status" data-testid="set-price-done" className="pointer-events-none absolute left-1 top-1 z-40 rounded-xl bg-surface/95 px-3 py-2 text-[12px] text-slate-800 shadow ring-1 ring-slate-200" style={{ right: axis + 4 }}>
          {done}
        </p>
      )}
      {kind && draft != null && y != null && (
        <>
          <div aria-hidden data-testid="set-price-line" data-kind={kind} data-price={draft} className="pointer-events-none absolute left-0 z-[26]" style={{ top: y, right: axis, borderTop: `2px dashed ${colour}` }} />
          <div data-testid="set-price-tag" className="pointer-events-none absolute left-1 z-[27] flex h-6 items-center whitespace-nowrap rounded-md border bg-surface px-1.5 font-mono text-[12px] leading-none text-slate-900 shadow-sm" style={{ top: y - 12, borderColor: colour, borderLeftWidth: 4 }}>
            New {SET_NAME[kind]} {num(draft)}
          </div>
          <SetPriceSheet
            kind={kind}
            symbol={symbol}
            price={draft}
            onCancel={() => {
              setPicked(null);
              setSaid(null);
            }}
            onDone={(text) => {
              setPicked(null);
              setDone(text);
              onExit();
            }}
          />
        </>
      )}
    </>
  );
}

/**
 * What is about to be placed, in the account's own words: the instrument, the price, the quantity and what it would book if it triggers (before and
 * after the charges the app estimates; the paper account takes none). Confirm goes through the same placeExit / createGtt the order screens use,
 * which check it again; with an existing stop-loss or target (`order`) it replaces that one, keeping its pair, as editing it does.
 */
export function SetPriceSheet({ kind, symbol, price, order, onCancel, onDone }: { kind: SetKind; symbol: string; price: number; order?: OpenOrder; onCancel: () => void; onDone: (text: string) => void }) {
  const { holdings, openOrders, cash, placeExit, createGtt } = useZestoxx();
  const { hidden } = usePrivacy();
  const type = typeOf(symbol);
  const h = holdings[symbol];
  const held = h?.qty ?? 0;
  const ignore = useMemo(() => (order ? [order.id, ...pairPeers(openOrders, order).map((p) => p.id)] : []), [order, openOrders]);
  const free = Math.max(0, held - reservedQty(openOrders, symbol, ignore));
  // the opposite leg already open on these shares is paired with this one, and counts once
  const lone = openOrders.find((o) => o.orderType === "GTT" && o.side === "sell" && o.symbol === symbol && !o.pairId && !ignore.includes(o.id) && (kind === "stop" ? o.trigger === "above" : kind === "target" ? o.trigger === "below" : false));
  const [side, setSide] = useState<"buy" | "sell">(kind === "gtt" ? (order?.side ?? (free > 0 ? "sell" : "buy")) : "sell");
  const [qtyText, setQtyText] = useState(() => String(order ? order.qty : kind === "gtt" ? (free > 0 ? free : 1) : Math.max(1, lone?.qty ?? free)));
  const [error, setError] = useState<string | null>(null);
  const qty = wholeQty(qtyText);
  const sells = kind !== "gtt" || side === "sell";
  const limit = kind === "stop" ? keptStopLimit(order?.stopLimit, price) : null;
  const droppedLimit = kind === "stop" && order?.stopLimit != null && limit == null;
  const r = sells && h && qty != null ? resultIfTriggered(symbol, h.avgPrice, qty, price) : null;
  const m = (n: number) => (hidden ? MASK_PNL : pnlText(n));
  const title = `${order ? "Move" : "Confirm"} ${SET_NAME[kind]}`;
  const name = displayName(symbol);

  const confirm = () => {
    setError(null);
    if (qty == null) return setError("Enter a whole quantity of 1 or more.");
    const err =
      kind === "stop"
        ? placeExit({ symbol, qty, stop: { trigger: price, limit } }, order?.id)
        : kind === "target"
          ? placeExit({ symbol, qty, target: { trigger: price } }, order?.id)
          : createGtt({ symbol, side, qty, trigger: price }, order?.id);
    if (err) return setError(err);
    onDone(`${kind === "stop" ? "Stop-loss" : kind === "target" ? "Target" : "GTT"} ${order ? "moved to" : "placed at"} ${fmt(price, type)}: ${sells ? "sell" : "buy"} ${qty} ${name} when the price reaches it.`);
  };

  return (
    <Sheet title={title} onClose={onCancel} testId="set-price-sheet">
      <div className="space-y-2 px-2 pb-2 text-[13px] text-slate-700">
        <p data-testid="set-price-summary" className="text-slate-900">
          {name} · {SET_NAME[kind]} at <span className="font-mono">{fmt(price, type)}</span>
          {order && <span className="text-slate-500"> (was {fmt(order.limitPrice, type)})</span>}
        </p>
        {kind === "gtt" && !order && (
          <div role="group" aria-label="Side" className="grid grid-cols-2 gap-2">
            <button type="button" data-testid="set-price-side-buy" aria-pressed={side === "buy"} onClick={() => (setSide("buy"), setError(null))} className={"min-h-[44px] rounded-lg border text-[13px] font-semibold " + (side === "buy" ? "border-up-500 bg-up-500 text-white" : "border-slate-200 bg-surface text-slate-700")}>
              Buy
            </button>
            <button type="button" data-testid="set-price-side-sell" aria-pressed={side === "sell"} onClick={() => (setSide("sell"), setError(null))} className={"min-h-[44px] rounded-lg border text-[13px] font-semibold " + (side === "sell" ? "border-down-500 bg-down-500 text-white" : "border-slate-200 bg-surface text-slate-700")}>
              Sell
            </button>
          </div>
        )}
        <label className="flex items-center justify-between gap-3">
          <span>Quantity{sells ? ` (you hold ${held})` : ""}</span>
          <input
            data-testid="set-price-qty"
            aria-label="Quantity"
            inputMode="numeric"
            value={qtyText}
            onChange={(e) => (setQtyText(e.target.value), setError(null))}
            className="min-h-[44px] w-28 rounded-md border border-slate-200 bg-surface px-3 text-right font-mono text-[14px] text-slate-900 outline-none focus:border-primary-500"
          />
        </label>
        {sells && r && (
          <div data-testid="set-price-result" className="rounded-lg bg-slate-50 px-3 py-2">
            <p>
              If it triggers: sell {qty} at {fmt(price, type)} = ₹{hidden ? "****" : num(r.proceeds)}
            </p>
            <p>
              Against your average {fmt(h!.avgPrice, type)}: <span data-testid="set-price-gross">{m(r.gross)}</span> before charges
              {r.net != null ? (
                <>
                  , <span data-testid="set-price-net">{m(r.net)}</span> after estimated charges
                </>
              ) : (
                ": there is no charge estimate for this instrument"
              )}
              .
            </p>
            <p className="text-[12px] text-slate-500">The paper account takes no charges; the estimate is what the same trade would cost in a real account.</p>
          </div>
        )}
        {!sells && qty != null && (
          <div data-testid="set-price-result" className="rounded-lg bg-slate-50 px-3 py-2">
            <p>
              If it triggers: buy {qty} at {fmt(price, type)} = ₹{hidden ? "****" : num(qty * price)}
            </p>
            <p>Virtual cash available ₹{hidden ? "****" : num(cash)}.</p>
          </div>
        )}
        {lone && kind !== "gtt" && !order && (
          <p data-testid="set-price-pair" className="text-[12px] text-slate-500">
            It will be paired with your {lone.trigger === "above" ? "target" : "stop-loss"} at {fmt(lone.limitPrice, type)} on the same {lone.qty} shares: when one sells, the other is cancelled.
          </p>
        )}
        {order?.trail && <p data-testid="set-price-trail-note" className="text-[12px] text-slate-500">This stop-loss trails the price (by {trailAmountText(order.trail)}). Moving it to a price makes it a fixed stop-loss that stays there. To change the trail, use Edit GTT in Orders.</p>}
        {droppedLimit && <p className="text-[12px] text-slate-500">Its limit price ({fmt(order!.stopLimit!, type)}) is above the new trigger, so the stop-loss will sell at the market once triggered.</p>}
        {error && (
          <p role="alert" data-testid="set-price-error" className="rounded-lg bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
            {error}
          </p>
        )}
        <p className="text-[12px] text-slate-500">Simulated, not guaranteed: it is checked while Zestoxx is open.</p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" data-testid="set-price-confirm" onClick={confirm} className={"min-h-[44px] rounded-lg text-[14px] font-semibold text-white " + (sells ? "bg-down-600" : "bg-up-600")}>
            {order ? "Move" : "Place"} {SET_NAME[kind]} · {qty ?? "?"}
          </button>
          <button type="button" data-testid="set-price-cancel" onClick={onCancel} className="min-h-[44px] rounded-lg border border-slate-300 bg-surface text-[14px] font-medium text-slate-700">
            Cancel
          </button>
        </div>
      </div>
    </Sheet>
  );
}
