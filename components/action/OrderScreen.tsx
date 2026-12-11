"use client";

import React, { useState } from "react";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { useWatchSymbols } from "@/components/useWatchSymbols";
import { useMarketStatus } from "@/lib/useMarketStatus";
import { exchangeOf } from "@/lib/actions";
import { fmt, fmtINR, fmtIsoDate, istClock } from "@/lib/helpers";
import { addDaysIso, gtdBounds } from "@/lib/orders";
import { oversellError, reservedQty, stopLabel } from "@/lib/stops";
import { typeOf } from "@/lib/symbols";
import { NO_RECENT_TRADES } from "@/lib/dynamic-symbols";
import type { OrderResult } from "@/lib/order-check";
import ActionScreen from "./ActionScreen";
import { Choice, Field, FormCard, FormRow, Notice, PriceStrip } from "./ActionParts";

const wholeQty = (text: string): number | null => (/^\d+$/.test(text.trim()) && Number(text) >= 1 ? Number(text) : null);
/** an optional price: empty is "none", anything else has to be a number above 0 */
const optionalPrice = (text: string): { value: number | null; bad: boolean } => (text.trim() === "" ? { value: null, bad: false } : Number(text) > 0 && Number.isFinite(Number(text)) ? { value: Number(text), bad: false } : { value: null, bad: true });

type Mode = "market" | "limit" | "stoploss" | "target";

/**
 * Buy or Sell, full screen. Only what the paper engine does is here: a whole quantity, a market or limit price, and (for a limit order) how
 * long it stays: today, or until a date. A sale can also be a stop-loss (a trigger and an optional limit price) or a target (a trigger above the
 * price), alone or as a pair that cancels each other. There is no product type or margin: the funds line is the real check, the cost against the
 * virtual cash (a buy) or the quantity against the shares held and not already set aside for other stop-loss and target orders (a sale).
 */
export default function OrderScreen({ symbol, side: startSide, qty: startQty, startMode, onClose, onLeave }: { symbol: string; side: "buy" | "sell"; qty?: number; startMode?: "stoploss" | "target"; onClose: () => void; onLeave: (href: string) => void }) {
  const { live, cash, holdings, openOrders, placeOrder, placeExit, chgFor, hasFeedQuote, quoteStateOf, prevCloseFor } = useZestoxx();
  useWatchSymbols([symbol]);
  const marketOpen = useMarketStatus()?.open ?? null;
  const [side, setSide] = useState(startSide);
  const [qtyText, setQtyText] = useState(String(startQty ?? 1));
  const [mode, setMode] = useState<Mode>(startSide === "sell" && startMode ? startMode : "market");
  const [limitText, setLimitText] = useState("");
  const [validity, setValidity] = useState<"day" | "date">("day");
  const [expiry, setExpiry] = useState(() => addDaysIso(istClock().date, 7));
  const [triggerText, setTriggerText] = useState("");
  const [stopLimitText, setStopLimitText] = useState("");
  const [otherText, setOtherText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OrderResult | null>(null);
  const [exitDone, setExitDone] = useState<null | { lines: string[] }>(null);

  const type = typeOf(symbol);
  const price = live[symbol] > 0 ? live[symbol] : null;
  // the day's change needs a real previous close; without one it is not shown
  const pct = price != null && hasFeedQuote(symbol) ? chgFor(symbol) : null;
  const change = price != null && pct != null ? price - prevCloseFor(symbol) : null;
  const held = holdings[symbol]?.qty ?? 0;
  const qty = wholeQty(qtyText);
  const limit = Number(limitText);
  const exit = mode === "stoploss" || mode === "target";
  const trigger = optionalPrice(triggerText);
  const stopLimit = optionalPrice(stopLimitText);
  const other = optionalPrice(otherText);
  const at = exit ? trigger.value : mode === "market" ? price : limit > 0 ? limit : null;
  const required = qty != null && at != null ? qty * at : null;
  const noTrades = quoteStateOf(symbol) === "none";
  const verb = side === "buy" ? "Buy" : "Sell";
  const bounds = gtdBounds(istClock().date);
  // an opposite leg already open on these shares (same quantity, not yet paired) is linked with the one placed now
  const lone = exit && qty != null ? openOrders.find((o) => o.orderType === "GTT" && o.side === "sell" && o.symbol === symbol && !o.pairId && o.qty === qty && (mode === "stoploss" ? o.trigger === "above" : o.trigger === "below")) : undefined;
  // the shares set aside by other orders; a lone opposite leg this one will be paired with is the same claim, so it does not count twice
  const reserved = reservedQty(openOrders, symbol, lone && other.value == null ? [lone.id] : []);
  const free = Math.max(0, held - reserved);
  const awayPct = (v: number | null) => (v != null && price != null ? ((v - price) / price) * 100 : null);

  const changeMode = (v: Mode) => {
    setMode(v);
    setError(null);
    if (v === "limit" && !limitText && price != null) setLimitText(price.toFixed(2));
  };

  const submit = () => {
    setError(null);
    if (qty == null) return setError("Enter a whole quantity of 1 or more.");
    if (exit) {
      if (trigger.value == null) return setError(mode === "stoploss" ? "Enter a trigger price above 0." : "Enter a target price above 0.");
      if (stopLimit.bad) return setError("Enter a limit price above 0, or leave it empty to sell at the market once triggered.");
      if (other.bad) return setError(`Enter a ${mode === "stoploss" ? "target" : "stop-loss"} price above 0, or leave it empty.`);
      const stop = mode === "stoploss" ? { trigger: trigger.value, limit: stopLimit.value } : other.value != null ? { trigger: other.value, limit: null } : undefined;
      const target = mode === "target" ? { trigger: trigger.value } : other.value != null ? { trigger: other.value } : undefined;
      const err = placeExit({ symbol, qty, stop, target });
      if (err) return setError(err);
      const lines: string[] = [];
      if (stop) lines.push(`${stopLabel({ side: "sell", trigger: "below", stopLimit: stop.limit ?? undefined })}: sell ${qty} ${symbol} when the price falls to ${fmt(stop.trigger, type)}${stop.limit != null ? `, but not below ${fmt(stop.limit, type)}` : ", at the market"}`);
      if (target) lines.push(`Target: sell ${qty} ${symbol} when the price rises to ${fmt(target.trigger, type)}`);
      if ((stop && target) || lone) lines.push("The two are a pair: when one sells, the other is cancelled.");
      return setExitDone({ lines });
    }
    if (mode === "market" && price == null) return setError("There is no live price for this symbol, so there is nothing to fill a market order at.");
    if (mode === "limit" && !(limit > 0)) return setError("Enter a limit price above 0.");
    if (mode === "limit" && validity === "date" && (!expiry || expiry < bounds.min || expiry > bounds.max)) return setError(`Pick an expiry date between ${fmtIsoDate(bounds.min)} and ${fmtIsoDate(bounds.max)}.`);
    const r = placeOrder({ symbol, side, qty, mode: mode === "market" ? "market" : validity === "date" ? "gtd" : "limit", limitPrice: mode === "limit" ? limit : undefined, expiryDate: mode === "limit" && validity === "date" ? expiry : undefined });
    if (r.status === "refused") return setError(r.reason);
    setResult(r);
  };

  const strip = <PriceStrip exchange={exchangeOf(symbol)} price={price} type={type} change={change} pct={pct} noPriceText={noTrades ? NO_RECENT_TRADES : undefined} />;

  if (exitDone) {
    return (
      <ActionScreen label={mode === "stoploss" ? "Stop-loss order" : "Target order"} symbol={symbol} onBack={onClose} strip={strip} footer={{ label: "Done", onPress: onClose, tone: "primary", testId: "action-done" }}>
        <FormCard testId="order-result">
          <div className="space-y-1.5 px-3 py-4">
            <p data-testid="result-status" className="text-[15px] text-emerald-700">
              {mode === "stoploss" ? "Stop-loss placed" : "Target placed"}
            </p>
            {exitDone.lines.map((l) => (
              <p key={l} data-testid="result-line" className="text-[14px] text-slate-800">
                {l}
              </p>
            ))}
            <p data-testid="result-validity" className="text-[12px] text-slate-500">
              Simulated, not guaranteed: it is checked while Zestoxx is open. If the app is shut, the next visit checks the candles since you placed it and, if the price crossed the trigger, fills it at the first candle that did, marked simulated. If you no longer hold the shares when it triggers, it is cancelled, with the reason.
            </p>
          </div>
        </FormCard>
        <div className="grid grid-cols-2 gap-3">
          <button type="button" data-testid="result-orders" onClick={() => onLeave("/app/orders?tab=gtt")} className="h-11 rounded-lg border border-slate-300 bg-surface text-[14px] font-medium text-primary-700">
            View GTT orders
          </button>
          <button type="button" data-testid="result-portfolio" onClick={() => onLeave("/app/portfolio?tab=holdings")} className="h-11 rounded-lg border border-slate-300 bg-surface text-[14px] font-medium text-primary-700">
            View in Portfolio
          </button>
        </div>
      </ActionScreen>
    );
  }

  if (result) {
    return (
      <ActionScreen label={`${verb} order`} symbol={symbol} onBack={onClose} strip={strip} footer={{ label: "Done", onPress: onClose, tone: "primary", testId: "action-done" }}>
        <FormCard testId="order-result">
          <div className="space-y-1.5 px-3 py-4">
            <p data-testid="result-status" className={"text-[15px] " + (result.status === "filled" ? "text-emerald-700" : "text-slate-900")}>
              {result.status === "filled" ? "Order filled" : "Order placed, waiting for its price"}
            </p>
            {result.status === "filled" && (
              <>
                <p data-testid="result-line" className="text-[14px] text-slate-800">
                  {result.side === "buy" ? "Bought" : "Sold"} {result.qty} {result.symbol} at {fmt(result.price, type)} ({fmtINR(result.qty * result.price)})
                </p>
                <p data-testid="result-cash" className="text-[12px] text-slate-500">
                  Virtual cash now {fmtINR(result.cashAfter)}
                </p>
              </>
            )}
            {result.status === "pending" && (
              <>
                <p data-testid="result-line" className="text-[14px] text-slate-800">
                  {result.orderType === "GTD" ? "GTD" : "Limit"} {result.side} {result.qty} {result.symbol} at {fmt(result.limitPrice, type)}
                </p>
                <p data-testid="result-validity" className="text-[12px] text-slate-500">
                  {result.orderType === "GTD" && result.expiryDate ? `Valid until ${fmtIsoDate(result.expiryDate)}.` : "Valid today (a day order)."} It fills at {fmt(result.limitPrice, type)} when the live price reaches it while Zestoxx is open, and is checked against your cash or holding again then.
                </p>
              </>
            )}
          </div>
        </FormCard>
        <div className="grid grid-cols-2 gap-3">
          <button type="button" data-testid="result-orders" onClick={() => onLeave(`/app/orders?tab=${result.status === "filled" ? "executed" : "open"}`)} className="h-11 rounded-lg border border-slate-300 bg-surface text-[14px] font-medium text-primary-700">
            View in Orders
          </button>
          {result.status === "filled" && (
            <button type="button" data-testid="result-portfolio" onClick={() => onLeave(`/app/portfolio?tab=${result.side === "buy" ? "positions" : "holdings"}`)} className="h-11 rounded-lg border border-slate-300 bg-surface text-[14px] font-medium text-primary-700">
              View in Portfolio
            </button>
          )}
        </div>
      </ActionScreen>
    );
  }

  // a sale has to fit in the shares that are not already set aside for stop-loss and target orders
  const soldTooMany = side === "sell" && qty != null && qty > free;
  const short = exit ? soldTooMany : required != null && (side === "buy" ? required > cash : soldTooMany);
  const shortText = side === "buy" ? "Not enough virtual cash for this order." : qty != null && qty > held ? `You only hold ${held}.` : (oversellError({ qty: qty ?? 0, held, reserved }) ?? "");
  const affordable = at != null && at > 0 ? Math.floor(cash / at) : null;
  const heldHint = `You hold ${held}.${reserved > 0 ? ` ${Math.min(reserved, held)} are set aside for stop-loss and target orders, so ${free} can be sold or covered by a new one.` : ""}`;
  const footerLabel = mode === "stoploss" ? `Place stop-loss · ${symbol} · ${qty ?? "?"}` : mode === "target" ? `Place target · ${symbol} · ${qty ?? "?"}` : `${verb} ${symbol} · ${qty ?? "?"}`;
  const modeOptions: { id: Mode; label: string; testId: string }[] = [
    { id: "market", label: "Market", testId: "mode-market" },
    { id: "limit", label: "Limit", testId: "mode-limit" },
    ...(side === "sell" ? [{ id: "stoploss" as Mode, label: "Stop-loss", testId: "mode-stoploss" }, { id: "target" as Mode, label: "Target", testId: "mode-target" }] : []),
  ];
  const trigAway = awayPct(trigger.value);

  return (
    <ActionScreen label={exit ? (mode === "stoploss" ? "Stop-loss" : "Target") : verb} symbol={symbol} onBack={onClose} strip={strip} footer={{ label: footerLabel, onPress: submit, tone: side, testId: "action-submit" }}>
      {error && <Notice tone="error" testId="order-error">{error}</Notice>}
      {side === "sell" && held === 0 && <Notice tone="warn" testId="sell-not-held">You don&apos;t hold {symbol} now, so there is nothing to sell. Paper trading can only sell what you&apos;ve bought; short selling isn&apos;t supported yet.</Notice>}
      {noTrades && <Notice tone="warn" testId="order-no-trades">No recent trades in this symbol, so there is no live price. A market order cannot be filled until it trades again; a limit order can still be placed.</Notice>}
      <FormCard testId="order-card">
        <FormRow label="Type">
          <Choice label="Side" value={side} onChange={(v) => (setSide(v), setError(null), v === "buy" && exit && setMode("market"))} options={[{ id: "buy", label: "Buy", testId: "side-buy" }, { id: "sell", label: "Sell", testId: "side-sell" }]} />
        </FormRow>
      </FormCard>
      <FormCard testId="order-fields">
        <FormRow label="Quantity" htmlFor="order-qty" hint={side === "sell" ? heldHint : affordable != null ? `Your cash covers up to ${affordable} at this price.` : undefined}>
          <Field id="order-qty" testId="order-qty" ariaLabel="Quantity" inputMode="numeric" value={qtyText} onChange={(v) => (setQtyText(v), setError(null))} error={qtyText !== "" && qty == null} />
        </FormRow>
        <FormRow label="Price" hint={mode === "market" ? (price != null ? `Fills at the live price, ${fmt(price, type)}, now.` : "No live price yet.") : mode === "limit" ? `Fills at your limit price when the live price reaches it, while Zestoxx is open.` : mode === "stoploss" ? "Sells when the price falls to the trigger." : "Sells when the price rises to the target."}>
          <Choice label="Price type" value={mode} onChange={changeMode} options={modeOptions} />
          {mode === "limit" && (
            <div className="mt-2">
              <Field id="order-limit" testId="order-limit" ariaLabel="Limit price" value={limitText} onChange={(v) => (setLimitText(v), setError(null))} unit="₹" error={limitText !== "" && !(limit > 0)} />
            </div>
          )}
        </FormRow>
        {exit && (
          <>
            <FormRow label={mode === "stoploss" ? "Trigger price" : "Target price"} htmlFor="order-trigger" hint={trigAway == null ? (mode === "stoploss" ? "Below the price now." : "Above the price now.") : <span data-testid="order-away">{Math.abs(trigAway).toFixed(2)}% {trigAway >= 0 ? "above" : "below"} the price now</span>}>
              <Field id="order-trigger" testId="order-trigger" ariaLabel={mode === "stoploss" ? "Trigger price" : "Target price"} value={triggerText} onChange={(v) => (setTriggerText(v), setError(null))} unit="₹" error={trigger.bad} />
            </FormRow>
            {mode === "stoploss" && (
              <FormRow label="Limit price" htmlFor="order-stop-limit" hint="Optional. Empty: it sells at the market once triggered (SL-M). A price at or below the trigger: it never sells below that price (SL).">
                <Field id="order-stop-limit" testId="order-stop-limit" ariaLabel="Limit price (optional)" value={stopLimitText} onChange={(v) => (setStopLimitText(v), setError(null))} unit="₹" placeholder="Optional" error={stopLimit.bad} />
              </FormRow>
            )}
            <FormRow label={mode === "stoploss" ? "Also a target" : "Also a stop-loss"} htmlFor="order-pair" hint="Optional. Place both as a pair: when one sells, the other is cancelled.">
              <Field id="order-pair" testId="order-pair" ariaLabel={mode === "stoploss" ? "Target price (optional)" : "Stop-loss trigger (optional)"} value={otherText} onChange={(v) => (setOtherText(v), setError(null))} unit="₹" placeholder="Optional" error={other.bad} />
            </FormRow>
          </>
        )}
        {mode === "limit" && (
          <FormRow label="Validity" hint={validity === "day" ? "A day order: it is cancelled at the end of today if it has not filled." : `Stays open until ${expiry ? fmtIsoDate(expiry) : "the date you pick"}.`}>
            <Choice label="Validity" value={validity} onChange={(v) => (setValidity(v), setError(null))} options={[{ id: "day", label: "Day", testId: "validity-day" }, { id: "date", label: "Until a date", testId: "validity-date" }]} />
            {validity === "date" && (
              <div className="mt-2">
                <input type="date" aria-label="Valid until" data-testid="order-expiry" value={expiry} min={bounds.min} max={bounds.max} onChange={(e) => (setExpiry(e.target.value), setError(null))} className="min-h-[44px] w-full rounded-md border border-slate-200 bg-surface px-3 font-mono text-slate-900 outline-none focus:border-primary-500" />
              </div>
            )}
          </FormRow>
        )}
      </FormCard>
      {exit && lone && other.value == null && (
        <Notice tone="info" testId="order-will-pair">
          This will be paired with your {stopLabel(lone).toLowerCase()} at {fmt(lone.limitPrice, type)} on the same {lone.qty} shares: when one sells, the other is cancelled.
        </Notice>
      )}
      {mode === "stoploss" && (
        <Notice tone="info" testId="stop-gap-note">
          If the price gaps past the trigger: without a limit it sells at the price it opens at. With a limit it never sells below the limit: it waits, and sells at the limit if the price comes back to it.
        </Notice>
      )}
      <FormCard testId="order-funds">
        <FormRow label="Funds">
          {side === "buy" ? (
            <div className="space-y-1 pt-2 text-[13px]" data-testid="funds-line">
              <div className="flex justify-between"><span className="text-slate-500">Required</span><span data-testid="funds-required" className={"font-mono " + (short ? "text-rose-600" : "text-slate-900")}>{required == null ? "--" : fmtINR(required)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Available</span><span data-testid="funds-available" className="font-mono text-slate-900">{fmtINR(cash)}</span></div>
            </div>
          ) : (
            <div className="space-y-1 pt-2 text-[13px]" data-testid="funds-line">
              <div className="flex justify-between"><span className="text-slate-500">{exit ? "Covering" : "Selling"}</span><span data-testid="funds-required" className={"font-mono " + (short ? "text-rose-600" : "text-slate-900")}>{qty ?? "--"}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">You hold</span><span data-testid="funds-available" className="font-mono text-slate-900">{held}</span></div>
              {reserved > 0 && <div className="flex justify-between"><span className="text-slate-500">Set aside for stop-loss and target orders</span><span data-testid="funds-reserved" className="font-mono text-slate-900">{Math.min(reserved, held)}</span></div>}
              {required != null && !exit && <div className="flex justify-between"><span className="text-slate-500">You receive</span><span className="font-mono text-slate-900">{fmtINR(required)}</span></div>}
              {required != null && exit && <div className="flex justify-between"><span className="text-slate-500">You would receive at the trigger</span><span className="font-mono text-slate-900">{fmtINR(required)}</span></div>}
            </div>
          )}
          {short && <p data-testid="funds-short" className="mt-1.5 text-[12px] text-rose-600">{shortText}</p>}
        </FormRow>
      </FormCard>
      {marketOpen === false && !["BTC", "ETH", "SOL"].includes(symbol) && (
        <Notice tone="info" testId="order-market-closed">The market is closed. A market order fills at the last price; a limit order, a stop-loss or a target waits for its price while Zestoxx is open.</Notice>
      )}
      <Notice tone="info" testId="order-note">Paper trading: no real money moves, and no brokerage or other charges are taken.</Notice>
    </ActionScreen>
  );
}
