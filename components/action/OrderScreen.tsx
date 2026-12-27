"use client";

import React, { useState } from "react";
import { useAction } from "./useAction";
import { usePrivacy } from "@/components/usePrivacy";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { useWatchSymbols } from "@/components/useWatchSymbols";
import { useMarketStatus } from "@/lib/useMarketStatus";
import { exchangeOf } from "@/lib/actions";
import { fmt, fmtINR, fmtIsoDate, istClock } from "@/lib/helpers";
import { addDaysIso, gtdBounds } from "@/lib/orders";
import { oversellError, reservedQty, stopLabel } from "@/lib/stops";
import { DEFAULT_TICK, trailAmountText, trailError, trailLevel } from "@/lib/trailing-stop";
import { useTickSize } from "@/lib/useTickSize";
import { typeOf } from "@/lib/symbols";
import { MARGIN_UNAVAILABLE, blockedBy } from "@/lib/margin";
import { maskValue } from "@/lib/privacy";
import { NO_RECENT_TRADES } from "@/lib/dynamic-symbols";
import type { OrderResult } from "@/lib/order-check";
import { Field, FormCard, Notice } from "./ActionParts";
import { Chips, LinkRow, MoreOptions, QtyStepper, Segments, SwitchRow, TicketField, TicketScreen, ticketUi, type TicketHead } from "./Ticket";
import { PositionCard, isSettledHolding } from "./PositionCard";
import SizeByRisk from "./SizeByRisk";

const wholeQty = (text: string): number | null => (/^\d+$/.test(text.trim()) && Number(text) >= 1 ? Number(text) : null);
/** an optional price: empty is "none", anything else has to be a number above 0 */
const optionalPrice = (text: string): { value: number | null; bad: boolean } => (text.trim() === "" ? { value: null, bad: false } : Number(text) > 0 && Number.isFinite(Number(text)) ? { value: Number(text), bad: false } : { value: null, bad: true });

type Mode = "market" | "limit" | "stoploss" | "target";
type PosMode = "exit" | "add" | "stoploss" | "target";

/**
 * Buy or Sell, full screen: the order ticket. Only what the paper engine does is here: a whole quantity, a market or limit price, and (for a limit order) how long it
 * stays: today, or until a date. A sale can also be a stop-loss (a trigger and an optional limit price) or a target (a trigger above the price), alone or as a pair that
 * cancels each other; those are switches under "More options". There is no product type or margin: the funds line is the real check, the cost against the virtual cash (a
 * buy) or the quantity against the shares held and not already set aside for other stop-loss and target orders (a sale).
 *
 * With pos (a tap on a Portfolio row) it is the same ticket for a position or holding the account has: a summary card on top, and one strip, Exit | Add | Stop-loss |
 * Target, that changes the ticket in place. Exit is a sale of the whole holding, Add a purchase of one, Stop-loss and Target a sale that waits for its price.
 */
export default function OrderScreen({ symbol, side: startSide, qty: startQty, startMode, pos = false, onClose, onLeave }: { symbol: string; side: "buy" | "sell"; qty?: number; startMode?: "stoploss" | "target"; pos?: boolean; onClose: () => void; onLeave: (href: string) => void }) {
  const { live, cash, holdings, orderLog, openOrders, placeOrder, placeExit, chgFor, hasFeedQuote, quoteStateOf, prevCloseFor } = useZestoxx();
  const { openAction } = useAction();
  const { hidden } = usePrivacy();
  useWatchSymbols([symbol]);
  const marketOpen = useMarketStatus()?.open ?? null;
  const heldNow = holdings[symbol]?.qty ?? 0;
  const [side, setSide] = useState(startSide);
  const [qtyText, setQtyText] = useState(String(startQty ?? 1));
  const [priceMode, setPriceMode] = useState<"market" | "limit">("market");
  const [limitText, setLimitText] = useState("");
  const [validity, setValidity] = useState<"day" | "date">("day");
  const [expiry, setExpiry] = useState(() => addDaysIso(istClock().date, 7));
  // the stop-loss and the target are switches: on a sale, either one or both (a pair)
  const [slOn, setSlOn] = useState(startSide === "sell" && startMode === "stoploss");
  const [tgOn, setTgOn] = useState(startSide === "sell" && startMode === "target");
  const [slText, setSlText] = useState("");
  const [tgText, setTgText] = useState("");
  const [stopLimitText, setStopLimitText] = useState("");
  // a trailing stop-loss: no trigger is typed, it starts at the price now less the trail and then follows the price up
  const [trailOn, setTrailOn] = useState(false);
  const [trailBy, setTrailBy] = useState<"rupees" | "percent">("rupees");
  const [trailText, setTrailText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OrderResult | null>(null);
  const [exitDone, setExitDone] = useState<null | { lines: string[]; kind: "stoploss" | "target" }>(null);

  const type = typeOf(symbol);
  const price = live[symbol] > 0 ? live[symbol] : null;
  // the day's change needs a real previous close; without one it is not shown
  const pct = price != null && hasFeedQuote(symbol) ? chgFor(symbol) : null;
  const change = price != null && pct != null ? price - prevCloseFor(symbol) : null;
  const held = heldNow;
  const qty = wholeQty(qtyText);
  const limit = Number(limitText);
  const exit = side === "sell" && (slOn || tgOn);
  // the mode in the words the rules below were written in: a stop-loss, a target, or the price chips
  const mode: Mode = exit ? (slOn ? "stoploss" : "target") : priceMode;
  const triggerText = slOn ? slText : tgText;
  const otherText = slOn && tgOn ? tgText : "";
  const trailing = slOn && trailOn;
  const trigger = trailing ? { value: null as number | null, bad: false } : optionalPrice(triggerText);
  const stopLimit = optionalPrice(stopLimitText);
  const tick = useTickSize(symbol) ?? DEFAULT_TICK;
  const trailAmount = optionalPrice(trailText);
  // where a trailing stop-loss would start: the price now less the trail, rounded down to the tick (null while the trail or the price is not usable)
  const trailStart = trailing && price != null && trailAmount.value != null && !trailError({ by: trailBy, amount: trailAmount.value, price, tick }) ? trailLevel({ by: trailBy, amount: trailAmount.value, tick }, price) : null;
  const other = optionalPrice(otherText);
  const at = exit ? (trailing ? trailStart : trigger.value) : mode === "market" ? price : limit > 0 ? limit : null;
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

  // the position ticket's strip follows the order: a purchase is Add; a sale is Exit, or a stop-loss or a target when one of those is on
  const posMode: PosMode = side === "buy" ? "add" : slOn ? "stoploss" : tgOn ? "target" : "exit";
  const changePosMode = (m: PosMode) => {
    setError(null);
    setSide(m === "add" ? "buy" : "sell");
    setSlOn(m === "stoploss");
    setTgOn(m === "target");
    setQtyText(String(m === "add" ? 1 : Math.max(1, held)));
  };
  const changeSide = (v: "buy" | "sell") => {
    setSide(v);
    setError(null);
    if (v === "buy") {
      setSlOn(false);
      setTgOn(false);
    }
  };
  const changePrice = (v: "market" | "limit") => {
    setPriceMode(v);
    setError(null);
    if (v === "limit" && !limitText && price != null) setLimitText(price.toFixed(2));
  };

  const submit = () => {
    setError(null);
    if (qty == null) return setError("Enter a whole quantity of 1 or more.");
    if (exit) {
      if (trailing && mode === "stoploss") {
        if (trailAmount.value == null) return setError(trailBy === "percent" ? "Enter how many percent to trail by, above 0." : "Enter how many rupees to trail by, above 0.");
      } else if (trigger.value == null) return setError(mode === "stoploss" ? "Enter a trigger price above 0." : "Enter a target price above 0.");
      if (mode === "stoploss" && !trailing && stopLimit.bad) return setError("Enter a limit price above 0, or leave it empty to sell at the market once triggered.");
      if (other.bad) return setError(`Enter a ${mode === "stoploss" ? "target" : "stop-loss"} price above 0, or leave it empty.`);
      const stop: { trigger?: number; limit?: number | null; trail?: { by: "rupees" | "percent"; amount: number; tick: number } } | undefined =
        mode === "stoploss" ? (trailing ? { trail: { by: trailBy, amount: trailAmount.value as number, tick } } : { trigger: trigger.value as number, limit: stopLimit.value }) : other.value != null ? { trigger: other.value, limit: null } : undefined;
      const target = mode === "target" ? { trigger: trigger.value as number } : other.value != null ? { trigger: other.value } : undefined;
      const err = placeExit({ symbol, qty, stop, target });
      if (err) return setError(err);
      const lines: string[] = [];
      if (stop?.trail) lines.push(`Trailing stop-loss: sell ${qty} ${symbol} at the market when the price falls to its level, which starts at ${trailStart != null ? fmt(trailStart, type) : "the price now less the trail"}. It trails ${trailAmountText(stop.trail)} below the highest price seen: it moves up as the price rises and never moves down.`);
      else if (stop && stop.trigger != null) lines.push(`${stopLabel({ side: "sell", trigger: "below", stopLimit: stop.limit ?? undefined })}: sell ${qty} ${symbol} when the price falls to ${fmt(stop.trigger, type)}${stop.limit != null ? `, but not below ${fmt(stop.limit, type)}` : ", at the market"}`);
      if (target) lines.push(`Target: sell ${qty} ${symbol} when the price rises to ${fmt(target.trigger, type)}`);
      if ((stop && target) || lone) lines.push("The two are a pair: when one sells, the other is cancelled.");
      return setExitDone({ lines, kind: mode === "stoploss" ? "stoploss" : "target" });
    }
    if (mode === "market" && price == null) return setError("There is no live price for this symbol, so there is nothing to fill a market order at.");
    if (mode === "limit" && !(limit > 0)) return setError("Enter a limit price above 0.");
    if (mode === "limit" && validity === "date" && (!expiry || expiry < bounds.min || expiry > bounds.max)) return setError(`Pick an expiry date between ${fmtIsoDate(bounds.min)} and ${fmtIsoDate(bounds.max)}.`);
    const r = placeOrder({ symbol, side, qty, mode: mode === "market" ? "market" : validity === "date" ? "gtd" : "limit", limitPrice: mode === "limit" ? limit : undefined, expiryDate: mode === "limit" && validity === "date" ? expiry : undefined });
    if (r.status === "refused") return setError(r.reason);
    setResult(r);
  };

  const head: TicketHead = { name: symbol, exchange: exchangeOf(symbol), price, type, change, pct, noPriceText: noTrades ? NO_RECENT_TRADES : undefined };

  if (exitDone) {
    return (
      <TicketScreen head={head} label={exitDone.kind === "stoploss" ? "Stop-loss order" : "Target order"} onBack={onClose} footer={{ label: "Done", onPress: onClose, tone: "primary", testId: "action-done" }}>
        <FormCard testId="order-result">
          <div className="space-y-1.5 px-3 py-4">
            <p data-testid="result-status" className="text-[15px] text-emerald-700">
              {exitDone.kind === "stoploss" ? "Stop-loss placed" : "Target placed"}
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
      </TicketScreen>
    );
  }

  if (result) {
    return (
      <TicketScreen head={head} label={`${verb} order`} onBack={onClose} footer={{ label: "Done", onPress: onClose, tone: "primary", testId: "action-done" }}>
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
      </TicketScreen>
    );
  }

  // a sale has to fit in the shares that are not already set aside for stop-loss and target orders
  const soldTooMany = side === "sell" && qty != null && qty > free;
  const short = exit ? soldTooMany : required != null && (side === "buy" ? required > cash : soldTooMany);
  const shortText = side === "buy" ? "Not enough virtual cash for this order." : qty != null && qty > held ? `You only hold ${held}.` : (oversellError({ qty: qty ?? 0, held, reserved }) ?? "");
  const affordable = at != null && at > 0 ? Math.floor(cash / at) : null;
  const heldHint = `You hold ${held}.${reserved > 0 ? ` ${Math.min(reserved, held)} are set aside for stop-loss and target orders, so ${free} can be sold or covered by a new one.` : ""}`;
  const q = qty ?? "?";
  const footerLabel = mode === "stoploss" ? `Place stop-loss · ${symbol} · ${q}` : mode === "target" ? `Place target · ${symbol} · ${q}` : pos ? `${posMode === "add" ? "Add" : "Exit"} ${symbol} · ${q}` : `${verb} ${symbol} · ${q}`;
  const trigAway = awayPct(trailing ? trailStart : trigger.value);
  const tgAway = awayPct(exit && slOn ? other.value : null);
  const chip = side === "buy" ? (affordable != null && affordable >= 1 ? { label: `max ${affordable}`, value: affordable, title: `Your cash covers up to ${affordable} at this price.` } : null) : held >= 1 ? { label: `all ${held}`, value: held, title: `All ${held} you hold` } : null;
  const gone = (a: number | null, avg: number) => (a == null ? null : (a - avg) * (qty ?? 0));
  const avg = holdings[symbol]?.avgPrice ?? 0;
  const youLose = (v: number | null) => {
    const g = gone(v, avg);
    if (!pos || g == null || qty == null || avg <= 0) return null;
    return <span data-testid="order-outcome" className={g < 0 ? "text-rose-600" : "text-emerald-600"}>{g < 0 ? `You'd lose about ${fmtINR(Math.abs(g))} from your average price` : `You'd make about ${fmtINR(g)} over your average price`}</span>;
  };

  const stopFields = (
    <>
      <SwitchRow id="trail" label="Trail the stop-loss" info="The stop-loss follows the price up: it sits the amount you choose below the highest price seen, moves up when the price makes a new high and never moves down. Simulated: it moves only while Zestoxx is open." on={trailOn} onChange={(v) => (setTrailOn(v), setError(null))} testId="switch-trail">
        <TicketField label="Trail by" htmlFor="order-trail" hint={trailStart != null ? <><span data-testid="order-trail-start">Starts at {fmt(trailStart, type)}, the price now less the trail, to the tick of {tick}.</span>{trigAway != null && <> <span data-testid="order-away">{Math.abs(trigAway).toFixed(2)}% {trigAway >= 0 ? "above" : "below"} the price now</span></>}</> : "Starts below the price now and moves up as the price rises, never down."}>
          <Chips label="Trail unit" value={trailBy} onChange={(v) => (setTrailBy(v), setError(null))} options={[{ id: "rupees", label: "₹ amount", testId: "trail-rupees" }, { id: "percent", label: "% of price", testId: "trail-percent" }]} />
          <div className="mt-2">
            <Field id="order-trail" testId="order-trail" ariaLabel="Trail by" value={trailText} onChange={(v) => (setTrailText(v), setError(null))} unit={trailBy === "percent" ? "%" : "₹"} error={trailAmount.bad} />
          </div>
        </TicketField>
      </SwitchRow>
      {!trailOn && <><TicketField label="Trigger price" htmlFor="order-trigger" hint={trigAway == null ? "Below the price now." : <span data-testid="order-away">{Math.abs(trigAway).toFixed(2)}% {trigAway >= 0 ? "above" : "below"} the price now</span>}>
        <Field id="order-trigger" testId="order-trigger" ariaLabel="Trigger price" value={slText} onChange={(v) => (setSlText(v), setError(null))} unit="₹" error={slOn && trigger.bad} />
        {youLose(slOn ? trigger.value : null) && <div className="mt-1 text-[12px]">{youLose(trigger.value)}</div>}
      </TicketField>
      <TicketField label="Limit price" htmlFor="order-stop-limit" info="Optional. Empty: it sells at the market once triggered (SL-M). A price at or below the trigger: it never sells below that price (SL).">
        <Field id="order-stop-limit" testId="order-stop-limit" ariaLabel="Limit price (optional)" value={stopLimitText} onChange={(v) => (setStopLimitText(v), setError(null))} unit="₹" placeholder="Optional" error={stopLimit.bad} />
      </TicketField></>}
    </>
  );
  const targetFields = (alone: boolean) => (
    <TicketField label={alone ? "Target price" : "Target price (a pair with the stop-loss)"} htmlFor={alone ? "order-trigger" : "order-pair"} hint={alone ? (trigAway == null ? "Above the price now." : <span data-testid="order-away">{Math.abs(trigAway).toFixed(2)}% {trigAway >= 0 ? "above" : "below"} the price now</span>) : tgAway == null ? "Place both as a pair: when one sells, the other is cancelled." : <span data-testid="order-pair-away">{Math.abs(tgAway).toFixed(2)}% {tgAway >= 0 ? "above" : "below"} the price now</span>}>
      <Field id={alone ? "order-trigger" : "order-pair"} testId={alone ? "order-trigger" : "order-pair"} ariaLabel={alone ? "Target price" : "Target price (optional)"} value={tgText} onChange={(v) => (setTgText(v), setError(null))} unit="₹" error={alone ? trigger.bad : other.bad} />
      {alone && youLose(trigger.value) && <div className="mt-1 text-[12px]">{youLose(trigger.value)}</div>}
    </TicketField>
  );

  const validityRow = !exit && priceMode === "limit" && (
    <div data-testid="row-validity" className="space-y-1.5 px-3 py-2">
      <TicketField label="Validity" info={validity === "day" ? "A day order: it is cancelled at the end of today if it has not filled." : `Stays open until ${expiry ? fmtIsoDate(expiry) : "the date you pick"}.`}>
        <Chips label="Validity" value={validity} onChange={(v) => (setValidity(v), setError(null))} options={[{ id: "day", label: "Day", testId: "validity-day" }, { id: "date", label: "Until a date", testId: "validity-date" }]} />
        {validity === "date" && (
          <input type="date" aria-label="Valid until" data-testid="order-expiry" value={expiry} min={bounds.min} max={bounds.max} onChange={(e) => (setExpiry(e.target.value), setError(null))} className="mt-2 min-h-[44px] w-full rounded-[var(--ticket-radius)] border border-slate-200 bg-surface px-3 font-mono text-slate-900 outline-none focus:border-primary-500" />
        )}
      </TicketField>
    </div>
  );

  // the position ticket has the stop-loss and the target as its own modes (the strip); the plain ticket has them as switches under More options
  const exitMain = pos && exit;
  const noteMore = (
    <>
      {marketOpen === false && !["BTC", "ETH", "SOL"].includes(symbol) && (
        <Notice tone="info" testId="order-market-closed">The market is closed. A market order fills at the last price; a limit order, a stop-loss or a target waits for its price while Zestoxx is open.</Notice>
      )}
      <Notice tone="info" testId="order-note">Paper trading: no real money moves, and no brokerage or other charges are taken.</Notice>
    </>
  );
  const closedNow = marketOpen === false && !["BTC", "ETH", "SOL"].includes(symbol);
  const exitsLine = pos ? openOrders.filter((o) => o.orderType === "GTT" && o.side === "sell" && o.symbol === symbol).sort((a, b) => (a.trigger === "below" ? 0 : 1) - (b.trigger === "below" ? 0 : 1)) : [];
  const posHelp = (
    <ul data-testid="ticket-help-list" className="space-y-3 px-3 pb-3 pt-2 text-[13px] leading-relaxed text-slate-600">
      <li><span className="font-semibold text-rose-600">Exit</span>: sell everything you hold of it, with the quantity filled in.</li>
      <li><span className="font-semibold text-primary-700">Add</span>: buy more.</li>
      <li><span className="font-semibold text-slate-800">Stop-loss</span>: a sale that triggers if the price falls to your level.</li>
      <li><span className="font-semibold text-slate-800">Target</span>: a sale that triggers if the price rises to your level.</li>
    </ul>
  );

  return (
    <TicketScreen head={head} label={pos ? (posMode === "exit" ? "Exit" : posMode === "add" ? "Add" : posMode === "stoploss" ? "Stop-loss" : "Target") : exit ? (mode === "stoploss" ? "Stop-loss" : "Target") : verb} onBack={onClose} help={pos ? posHelp : undefined} helpTitle="Exit, Add, Stop-loss and Target" footer={{ label: footerLabel, onPress: submit, tone: side, testId: "action-submit" }} noteLine={closedNow ? "Paper trade · the market is closed" : "Paper trade · no real money"} noteMore={noteMore}>
      {error && <Notice tone="error" testId="order-error">{error}</Notice>}
      {side === "sell" && held === 0 && <Notice tone="warn" testId="sell-not-held">You don&apos;t hold {symbol} now, so there is nothing to sell. Paper trading can only sell what you&apos;ve bought; short selling isn&apos;t supported yet.</Notice>}
      {noTrades && <Notice tone="warn" testId="order-no-trades">No recent trades in this symbol, so there is no live price. A market order cannot be filled until it trades again; a limit order can still be placed.</Notice>}

      {pos && (
        <>
          <PositionCard name={symbol} exchange={exchangeOf(symbol)} qty={held} avg={avg} ltp={price} dayPct={pct} type={type} hidden={hidden} holding={isSettledHolding(symbol, holdings, orderLog)} />
          {exitsLine.length > 0 && (
            <button type="button" data-testid="pos-exits" onClick={() => onLeave("/app/orders?tab=gtt")} className={"flex min-h-[44px] w-full items-center rounded-[var(--ticket-radius)] bg-primary-50 px-3 py-2 text-left font-mono text-[12px] leading-snug text-primary-700"}>
              {exitsLine.map((o, i) => (
                <span key={o.id}>
                  {i > 0 ? " · " : ""}
                  {stopLabel(o)} {fmt(o.limitPrice, type)}{o.trail ? " · trailing" : ""}
                </span>
              ))}
              {exitsLine.some((o) => o.pairId) ? ", one cancels the other" : ""}
            </button>
          )}
          <Segments label="What to do with it" value={posMode} onChange={changePosMode} testId="pos-modes" size="sm" options={[{ id: "exit", label: "Exit", testId: "pos-exit", tone: "sell" }, { id: "add", label: "Add", testId: "pos-add", tone: "buy" }, { id: "stoploss", label: "Stop-loss", testId: "pos-stoploss" }, { id: "target", label: "Target", testId: "pos-target" }]} />
        </>
      )}
      {!pos && <Segments label="Side" value={side} onChange={changeSide} testId="side-switch" options={[{ id: "buy", label: "Buy", testId: "side-buy", tone: "buy" }, { id: "sell", label: "Sell", testId: "side-sell", tone: "sell" }]} />}

      <section data-testid="order-fields" className={ticketUi.card + " space-y-[var(--ticket-gap)] p-[var(--ticket-pad)]"}>
        <TicketField label="Quantity" htmlFor="order-qty" hint={side === "sell" ? heldHint : undefined}>
          <QtyStepper id="order-qty" testId="order-qty" label="Quantity" value={qtyText} onChange={(v) => (setQtyText(v), setError(null))} error={qtyText !== "" && qty == null} chip={chip} />
        </TicketField>
        {side === "buy" && !exit && (
          <SizeByRisk entry={priceMode === "limit" ? (limit > 0 ? limit : null) : price} entryFrom={priceMode === "limit" ? "limit price" : "live price"} cash={cash} onUse={(n) => (setQtyText(String(n)), setError(null))} />
        )}
        {!exit && (
          <TicketField label="Price" hint={mode === "market" ? (price != null ? `Fills at the live price, ${fmt(price, type)}, now.` : "No live price yet.") : "Fills at your limit price when the live price reaches it, while Zestoxx is open."}>
            <Chips label="Price type" value={priceMode} onChange={changePrice} options={[{ id: "market", label: "Market", testId: "mode-market" }, { id: "limit", label: "Limit", testId: "mode-limit" }]} />
            {priceMode === "limit" && (
              <div className="mt-2">
                <Field id="order-limit" testId="order-limit" ariaLabel="Limit price" value={limitText} onChange={(v) => (setLimitText(v), setError(null))} unit="₹" error={limitText !== "" && !(limit > 0)} />
              </div>
            )}
          </TicketField>
        )}
        {exitMain && (
          <>
            {slOn ? stopFields : targetFields(true)}
            {slOn && (
              <SwitchRow id="also-target" label="Also a target" info="Optional. Place both as a pair: when one sells, the other is cancelled." on={tgOn} onChange={(v) => (setTgOn(v), setError(null))} testId="switch-target">
                {targetFields(false)}
              </SwitchRow>
            )}
          </>
        )}
        <p data-testid="funds-line" className={"flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] " + (short ? "text-rose-600" : "text-slate-600")}>
          {side === "buy" ? (
            <>
              <span>Required <span data-testid="funds-required" className={"font-mono " + (short ? "text-rose-600" : "text-slate-900")}>{required == null ? "--" : fmtINR(required)}</span></span>
              <span>Available <span data-testid="funds-available" className="font-mono text-slate-900">{fmtINR(cash)}</span></span>
            </>
          ) : (
            <>
              <span>{exit ? "Covering" : "Selling"} <span data-testid="funds-required" className={"font-mono " + (short ? "text-rose-600" : "text-slate-900")}>{qty ?? "--"}</span></span>
              <span>You hold <span data-testid="funds-available" className="font-mono text-slate-900">{held}</span></span>
              {reserved > 0 && <span>Set aside for stop-loss and target orders <span data-testid="funds-reserved" className="font-mono text-slate-900">{Math.min(reserved, held)}</span></span>}
              {required != null && <span>{exit ? "You would receive at the trigger" : "You receive"} <span className="font-mono text-slate-900">{fmtINR(required)}</span></span>}
            </>
          )}
        </p>
        {side === "buy" && !exit && (() => { const b = blockedBy(qty, at, cash); return b && !b.short ? <p data-testid="funds-after" className="-mt-2 text-[12px] text-slate-600">This blocks the amount above. Virtual cash left after it: <span className="font-mono text-slate-900">{maskValue(fmtINR(b.after as number), hidden)}</span></p> : null; })()}
        {side === "sell" && !exit && held === 0 && <p data-testid="margin-line" className="-mt-2 text-[12px] text-slate-600">{MARGIN_UNAVAILABLE}</p>}
        {short && <p data-testid="funds-short" className="-mt-2 text-[12px] text-rose-600">{shortText}</p>}
      </section>

      {exit && lone && other.value == null && (
        <Notice tone="info" testId="order-will-pair">
          This will be paired with your {stopLabel(lone).toLowerCase()} at {fmt(lone.limitPrice, type)} on the same {lone.qty} shares: when one sells, the other is cancelled.
        </Notice>
      )}
      {trailing && (
        <Notice tone="info" testId="trail-note">
          A trailing stop-loss moves only while Zestoxx is open and has a live price, and only up. It sells at the market once the price falls to it. If the price gaps past it, it sells at the price the market opens at.
        </Notice>
      )}
      {mode === "stoploss" && !trailing && (
        <Notice tone="info" testId="stop-gap-note">
          If the price gaps past the trigger: without a limit it sells at the price it opens at. With a limit it never sells below the limit: it waits, and sells at the limit if the price comes back to it.
        </Notice>
      )}

      <MoreOptions>
        {validityRow}
        {side === "sell" && !pos && (
          <>
            <SwitchRow id="stoploss" label="Stop-loss" info="Sells when the price falls to the trigger." on={slOn} onChange={(v) => (setSlOn(v), setError(null))} testId="switch-stoploss">
              {stopFields}
            </SwitchRow>
            <SwitchRow id="target" label="Target" info="Sells when the price rises to the target." on={tgOn} onChange={(v) => (setTgOn(v), setError(null))} testId="switch-target">
              {targetFields(!slOn)}
            </SwitchRow>
          </>
        )}
        <LinkRow id="gtt" label="GTT" info="A price level you choose: when the price reaches it, the order is placed for you. It stays until it triggers or you cancel it. Opens the GTT screen." testId="open-gtt" onPress={() => openAction({ kind: "gtt", symbol })} />
      </MoreOptions>

      {pos && (
        <nav aria-label="More about this symbol" data-testid="pos-links" className="flex items-center justify-between px-1">
          <button type="button" data-testid="pos-chart" onClick={() => onLeave(`/app/trade/${symbol}`)} className="flex h-11 items-center text-[14px] font-medium text-primary-700">Chart</button>
          <button type="button" data-testid="pos-technicals" onClick={() => onLeave(`/app/technicals/${encodeURIComponent(symbol)}`)} className="flex h-11 items-center text-[14px] font-medium text-primary-700">Technicals</button>
          <button type="button" data-testid="pos-alert" onClick={() => openAction({ kind: "alert", symbol })} className="flex h-11 items-center text-[14px] font-medium text-primary-700">Set alert</button>
        </nav>
      )}
    </TicketScreen>
  );
}
