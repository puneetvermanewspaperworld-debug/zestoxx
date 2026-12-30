"use client";

import React, { useMemo, useState } from "react";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { makeContractId, simulateContractQuote, type ContractQuote } from "@/lib/contract";
import { contractLabel } from "@/lib/movers";
import { quoteNote } from "@/lib/closed-notes";
import { SELL_NOT_HELD } from "@/lib/sell-shortcut";
import { fundsError } from "@/lib/order-check";
import { reservedQty, stopLabel } from "@/lib/stops";
import { CashLeft, ShortMarginLine } from "@/components/MarginLines";
import { useShortMargin } from "@/lib/useShortMargin";
import { fmtINR, fmtIsoDate } from "@/lib/helpers";
import { useMarketStatus } from "@/lib/useMarketStatus";
import { useOptionChain } from "@/lib/useOptionChain";
import { useContractQuote } from "@/lib/useContractQuote";
import { usePrivacy } from "@/components/usePrivacy";
import { Field, FormCard, Notice } from "./ActionParts";
import { PositionCard } from "./PositionCard";
import SizeByRisk from "./SizeByRisk";
import { LinkRow, MoreOptions, QtyStepper, Segments, TicketField, TicketScreen, ticketUi, type TicketHead } from "./Ticket";
import { useAction } from "./useAction";

const wholeLots = (text: string): number | null => (/^\d+$/.test(text.trim()) && Number(text) >= 1 ? Number(text) : null);
/** an optional price: empty is "none", anything else has to be a number above 0 */
const optionalPrice = (text: string): { value: number | null; bad: boolean } => (text.trim() === "" ? { value: null, bad: false } : Number(text) > 0 && Number.isFinite(Number(text)) ? { value: Number(text), bad: false } : { value: null, bad: true });
type PosMode = "exit" | "add" | "stoploss" | "target";

/**
 * Buy or sell one option contract, full screen: the same ticket as a share's (see OrderScreen and Ticket.tsx), in lots. The paper engine trades options at the live premium (a market order) in whole lots: the contract
 * is bought or sold in lots, and the quantity is lots x the lot size. There is no limit price, product or validity for a contract, so there is
 * none here. A sell closes a contract you hold: there is no short selling. With pos (a tap on a Portfolio row) a summary card of the position sits on top and one
 * strip, Exit | Add | Stop-loss | Target, changes the ticket in place, as a share's does. A stop-loss or a target on a contract triggers on its premium, in whole lots, and is checked
 * only while Zestoxx is open (the candles of a contract are not read when the app is opened again, so a move made while it was shut is not caught up).
 */
export default function OptionScreen({ underlying, expiry, strike, type, side: startSide, startMode, pos = false, onClose, onLeave }: { underlying: string; expiry: string; strike: number; type: "CE" | "PE"; side: "buy" | "sell"; startMode?: "stoploss" | "target"; pos?: boolean; onClose: () => void; onLeave: (href: string) => void }) {
  const { live, cash, holdings, tradeContract, placeExit, openOrders } = useZestoxx();
  const { openAction } = useAction();
  const { hidden } = usePrivacy();
  const marketOpen = useMarketStatus()?.open ?? null;
  const { chain, loading: chainLoading } = useOptionChain(underlying, expiry, live[underlying] ?? 0);
  const [side, setSide] = useState(startSide);
  // what was typed or stepped; until then the lots are 1, or, on a position's ticket (Exit), every lot held (known once the chain has the lot size)
  const [lotsRaw, setLotsText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<null | { side: "buy" | "sell"; lots: number; qty: number; price: number }>(null);
  // a sale can be a stop-loss or a target (a trigger on the premium) instead of a market order; the other one can be added as a pair
  const [slOn, setSlOn] = useState(startSide === "sell" && startMode === "stoploss");
  const [tgOn, setTgOn] = useState(startSide === "sell" && startMode === "target");
  const [trigText, setTrigText] = useState("");
  const [pairText, setPairText] = useState("");
  const [exitDone, setExitDone] = useState<null | { lines: string[]; kind: "stoploss" | "target" }>(null);

  const row = chain?.rows.find((r) => r.strike === strike);
  const leg = row ? (type === "CE" ? row.call : row.put) : null;
  const id = chain && leg ? makeContractId({ underlying: chain.underlying, expiry: chain.expiry, strike, type, key: leg.key }) : null;
  const shortName = underlying === "NIFTY50" ? "NIFTY" : underlying;
  const label = contractLabel({ symbol: shortName, expiry, strike, type });

  const { quote: liveQuote, loading: quoteLoading } = useContractQuote(leg?.key);
  const quote = useMemo<ContractQuote | null>(() => {
    if (liveQuote) return liveQuote;
    if (!leg || !chain || quoteLoading) return null;
    return simulateContractQuote(leg, chain.lotSize, id ?? label);
  }, [liveQuote, leg, chain, quoteLoading, id, label]);

  const lotSize = chain?.lotSize ?? 0;
  const held = id ? (holdings[id]?.qty ?? 0) : 0;
  const lotsText = lotsRaw ?? (pos && startSide === "sell" && lotSize > 0 && held >= lotSize ? String(Math.floor(held / lotSize)) : "1");
  const exit = side === "sell" && (slOn || tgOn);
  const exitKind: "stoploss" | "target" = slOn ? "stoploss" : "target";
  const lots = wholeLots(lotsText);
  const qty = lots != null ? lots * lotSize : null;
  const ltp = quote?.ltp ?? leg?.ltp ?? null;
  const isLive = quote?.source === "live";
  // a sale of what is not held would be a short: paper trading cannot place one, so Upstox's own margin figure is only shown for it, never estimated
  const wouldBeShort = side === "sell" && qty != null && qty > held;
  const { margin: upstoxMargin, settled: marginSettled } = useShortMargin(leg?.key, qty, wouldBeShort);
  const head: TicketHead = { name: label, exchange: "NSE F&O", price: ltp != null && ltp > 0 ? ltp : null, type: "stock", change: quote?.change ?? null, pct: quote?.changePct ?? null };
  const verb = side === "buy" ? "Buy" : "Sell";

  if (chainLoading) {
    return (
      <TicketScreen head={head} label={verb} onBack={onClose}>
        <Notice tone="info" testId="option-loading">Loading the option chain…</Notice>
      </TicketScreen>
    );
  }
  if (!chain || !leg || !id) {
    return (
      <TicketScreen head={head} label={verb} onBack={onClose} footer={{ label: "Back", onPress: onClose, tone: "primary", testId: "action-done" }}>
        <Notice tone="warn" testId="option-missing">This contract is not in the option chain right now (the expiry may have passed, or the chain could not be loaded). Open the option chain and pick it again.</Notice>
      </TicketScreen>
    );
  }

  const premium = qty != null && ltp != null ? qty * ltp : null;
  const short = premium != null && (side === "buy" ? premium > cash : qty != null && qty > held);
  const heldLots = lotSize > 0 ? Math.floor(held / lotSize) : 0;
  const posMode: PosMode = side === "buy" ? "add" : slOn ? "stoploss" : tgOn ? "target" : "exit";
  const changePosMode = (m: PosMode) => {
    setError(null);
    setSide(m === "add" ? "buy" : "sell");
    setSlOn(m === "stoploss");
    setTgOn(m === "target");
    setLotsText(String(m === "add" ? 1 : Math.max(1, heldLots)));
  };
  const trigger = optionalPrice(trigText);
  const pair = optionalPrice(pairText);
  const reserved = reservedQty(openOrders, id);
  const exitsLine = pos ? openOrders.filter((o) => o.orderType === "GTT" && o.side === "sell" && o.symbol === id).sort((a, b) => (a.trigger === "below" ? 0 : 1) - (b.trigger === "below" ? 0 : 1)) : [];
  const awayPct = (v: number | null) => (v != null && ltp != null && ltp > 0 ? ((v - ltp) / ltp) * 100 : null);
  const trigAway = awayPct(trigger.value);

  const submit = () => {
    setError(null);
    if (lots == null || qty == null) return setError("Enter a whole number of lots, 1 or more.");
    if (exit) {
      if (trigger.value == null) return setError(exitKind === "stoploss" ? "Enter a trigger premium above 0." : "Enter a target premium above 0.");
      if (pair.bad) return setError(`Enter a ${exitKind === "stoploss" ? "target" : "stop-loss"} premium above 0, or leave it empty.`);
      const stop = exitKind === "stoploss" ? { trigger: trigger.value, limit: null } : pair.value != null ? { trigger: pair.value, limit: null } : undefined;
      const target = exitKind === "target" ? { trigger: trigger.value } : pair.value != null ? { trigger: pair.value } : undefined;
      const err = placeExit({ symbol: id, qty, stop, target });
      if (err) return setError(err);
      const sold = `sell ${lots} lot${lots > 1 ? "s" : ""} (${qty}) ${label}`;
      const lines: string[] = [];
      if (stop) lines.push(`Stop-loss: ${sold} when the premium falls to ${fmtINR(stop.trigger)}, at the market`);
      if (target) lines.push(`Target: ${sold} when the premium rises to ${fmtINR(target.trigger)}`);
      if (stop && target) lines.push("The two are a pair: when one sells, the other is cancelled.");
      return setExitDone({ lines, kind: exitKind });
    }
    if (ltp == null || !(ltp > 0)) return setError("There is no premium for this contract right now, so there is nothing to fill an order at.");
    if (side === "sell" && qty > held) return setError(held > 0 ? `You hold ${held} of this contract. Selling closes an existing paper position.` : "You don't hold this contract. Paper trading can only sell what you've bought: short selling isn't supported yet.");
    const err = fundsError({ side, qty, price: ltp, cash, held, symbol: label });
    if (err) return setError(err);
    tradeContract({ id, side, qty, price: ltp });
    setResult({ side, lots, qty, price: ltp });
  };

  if (exitDone) {
    return (
      <TicketScreen head={head} label={exitDone.kind === "stoploss" ? "Stop-loss order" : "Target order"} onBack={onClose} footer={{ label: "Done", onPress: onClose, tone: "primary", testId: "action-done" }}>
        <FormCard testId="order-result">
          <div className="space-y-1.5 px-3 py-4">
            <p data-testid="result-status" className="text-[15px] text-emerald-700">{exitDone.kind === "stoploss" ? "Stop-loss placed" : "Target placed"}</p>
            {exitDone.lines.map((l) => (
              <p key={l} data-testid="result-line" className="text-[14px] text-slate-800">{l}</p>
            ))}
            <p data-testid="result-validity" className="text-[12px] text-slate-500">
              Simulated, not guaranteed: it is watched on the contract&apos;s premium only while Zestoxx is open. A move made while the app was shut is not caught up when you open it again. If you no longer hold the contract, it is cancelled.
            </p>
          </div>
        </FormCard>
        <div className="grid grid-cols-2 gap-3">
          <button type="button" data-testid="result-orders" onClick={() => onLeave("/app/orders?tab=gtt")} className="h-11 rounded-lg border border-slate-300 bg-surface text-[14px] font-medium text-primary-700">
            View GTT orders
          </button>
          <button type="button" data-testid="result-portfolio" onClick={() => onLeave("/app/portfolio?tab=positions")} className="h-11 rounded-lg border border-slate-300 bg-surface text-[14px] font-medium text-primary-700">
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
            <p data-testid="result-status" className="text-[15px] text-emerald-700">Order filled</p>
            <p data-testid="result-line" className="text-[14px] text-slate-800">
              {result.side === "buy" ? "Bought" : "Sold"} {result.lots} lot{result.lots > 1 ? "s" : ""} ({result.qty}) {label} at {fmtINR(result.price)} ({fmtINR(result.qty * result.price)})
            </p>
            <p data-testid="result-cash" className="text-[12px] text-slate-500">Virtual cash now {fmtINR(cash)}</p>
          </div>
        </FormCard>
        <div className="grid grid-cols-2 gap-3">
          <button type="button" data-testid="result-orders" onClick={() => onLeave("/app/orders?tab=executed")} className="h-11 rounded-lg border border-slate-300 bg-surface text-[14px] font-medium text-primary-700">
            View in Orders
          </button>
          <button type="button" data-testid="result-portfolio" onClick={() => onLeave("/app/portfolio?tab=positions")} className="h-11 rounded-lg border border-slate-300 bg-surface text-[14px] font-medium text-primary-700">
            View in Portfolio
          </button>
        </div>
      </TicketScreen>
    );
  }

  const note = quote ? quoteNote(marketOpen, quote) : null;
  const noteMore = (
    <>
      {note && <Notice tone="info" testId="order-market-closed">{note}</Notice>}
      <Notice tone="info" testId="order-note">Paper trading: no real money moves, and no brokerage or other charges are taken.</Notice>
    </>
  );
  const chip = side === "buy" ? (ltp != null && ltp > 0 && lotSize > 0 && Math.floor(cash / (ltp * lotSize)) >= 1 ? { label: `max ${Math.floor(cash / (ltp * lotSize))}`, value: Math.floor(cash / (ltp * lotSize)), title: `Your cash covers up to ${Math.floor(cash / (ltp * lotSize))} lots at this premium.` } : null) : heldLots >= 1 ? { label: `all ${heldLots}`, value: heldLots, title: `All ${heldLots} lots you hold` } : null;
  const l = lots === 1 ? "lot" : "lots";
  const footerLabel = pos ? `${posMode === "add" ? "Add" : posMode === "exit" ? "Exit" : posMode === "stoploss" ? "Stop-loss" : "Target"} ${label} · ${lots ?? "?"} ${l}` : `${verb} ${label} · ${lots ?? "?"} ${l}`;
  const posHelp = (
    <ul data-testid="ticket-help-list" className="space-y-3 px-3 pb-3 pt-2 text-[13px] leading-relaxed text-slate-600">
      <li><span className="font-semibold text-rose-600">Exit</span>: sell everything you hold of it, with the quantity filled in.</li>
      <li><span className="font-semibold text-primary-700">Add</span>: buy more.</li>
      <li><span className="font-semibold text-slate-800">Stop-loss</span>: a sale that triggers if the premium falls to your level.</li>
      <li><span className="font-semibold text-slate-800">Target</span>: a sale that triggers if the premium rises to your level.</li>
    </ul>
  );
  return (
    <TicketScreen head={head} label={pos ? (posMode === "add" ? "Add" : posMode === "exit" ? "Exit" : posMode === "stoploss" ? "Stop-loss" : "Target") : verb} onBack={onClose} help={pos ? posHelp : undefined} helpTitle="Exit, Add, Stop-loss and Target" footer={{ label: footerLabel, onPress: submit, tone: side, testId: "action-submit" }} noteLine={note ? "Paper trade · the market is closed" : "Paper trade · no real money"} noteMore={noteMore}>
      {error && <Notice tone="error" testId="order-error">{error}</Notice>}
      {side === "sell" && held === 0 && <Notice tone="warn" testId="sell-not-held">{SELL_NOT_HELD}</Notice>}
      {quote && !isLive && <Notice tone="warn" testId="option-simulated">This premium is simulated (the live option feed is not available), so a fill here is simulated too.</Notice>}
      {pos && exitsLine.length > 0 && (
        <button type="button" data-testid="pos-exits" onClick={() => onLeave("/app/orders?tab=gtt")} className="flex min-h-[44px] w-full items-center rounded-[var(--ticket-radius)] bg-primary-50 px-3 py-2 text-left font-mono text-[12px] leading-snug text-primary-700">
          {exitsLine.map((o, i) => (
            <span key={o.id}>{i > 0 ? " · " : ""}{stopLabel(o)} {fmtINR(o.limitPrice)}</span>
          ))}
          {exitsLine.some((o) => o.pairId) ? ", one cancels the other" : ""}
        </button>
      )}
      {pos && <PositionCard name={label} exchange="NSE F&O" qty={held} avg={holdings[id]?.avgPrice ?? 0} ltp={ltp != null && ltp > 0 ? ltp : null} dayPct={quote?.changePct ?? null} type="stock" hidden={hidden} holding={false} />}
      {pos ? (
        <Segments label="What to do with it" value={posMode} onChange={changePosMode} testId="pos-modes" size="sm" options={[{ id: "exit", label: "Exit", testId: "pos-exit", tone: "sell" }, { id: "add", label: "Add", testId: "pos-add", tone: "buy" }, { id: "stoploss", label: "Stop-loss", testId: "pos-stoploss" }, { id: "target", label: "Target", testId: "pos-target" }]} />
      ) : (
        <Segments label="Side" value={side} onChange={(v) => (setSide(v), setError(null))} testId="side-switch" options={[{ id: "buy", label: "Buy", testId: "side-buy", tone: "buy" }, { id: "sell", label: "Sell", testId: "side-sell", tone: "sell" }]} />
      )}
      <section data-testid="order-card" className={ticketUi.card + " space-y-[var(--ticket-gap)] p-[var(--ticket-pad)]"}>
        <div>
          <label htmlFor="order-lots" className={ticketUi.label + " mb-1 block"}>Lots</label>
          <QtyStepper id="order-lots" testId="order-lots" label="Lots" value={lotsText} onChange={(v) => (setLotsText(v), setError(null))} error={lotsText !== "" && lots == null} chip={chip} />
          <p className={"mt-1 " + ticketUi.small}>
            <span data-testid="order-qty-units" className="font-mono text-slate-900">{qty ?? "--"}</span> units · {lots ?? "?"} lot{lots === 1 ? "" : "s"} × {lotSize} per lot{side === "sell" ? ` · You hold ${held} (${heldLots} lots).` : ""}
          </p>
          {side === "buy" && (
            <div className="mt-2">
              <SizeByRisk entry={ltp != null && ltp > 0 ? ltp : null} entryFrom="live premium" lotSize={lotSize > 0 ? lotSize : null} cash={cash} onUse={(n) => (setLotsText(String(n)), setError(null))} />
            </div>
          )}
        </div>
        {exit && (
          <>
            <TicketField label={exitKind === "stoploss" ? "Trigger premium" : "Target premium"} htmlFor="order-trigger" hint={trigAway == null ? (exitKind === "stoploss" ? "Below the premium now." : "Above the premium now.") : <span data-testid="order-away">{Math.abs(trigAway).toFixed(2)}% {trigAway >= 0 ? "above" : "below"} the premium now</span>}>
              <Field id="order-trigger" testId="order-trigger" ariaLabel={exitKind === "stoploss" ? "Trigger premium" : "Target premium"} value={trigText} onChange={(v) => (setTrigText(v), setError(null))} unit="₹" error={trigger.bad} />
            </TicketField>
            <TicketField label={exitKind === "stoploss" ? "Also a target (optional, a pair)" : "Also a stop-loss (optional, a pair)"} htmlFor="order-pair" hint="When one sells, the other is cancelled.">
              <Field id="order-pair" testId="order-pair" ariaLabel={exitKind === "stoploss" ? "Target premium (optional)" : "Trigger premium (optional)"} value={pairText} onChange={(v) => (setPairText(v), setError(null))} unit="₹" placeholder="Optional" error={pair.bad} />
            </TicketField>
            <p data-testid="exit-note" className={ticketUi.small}>It triggers on the contract&apos;s premium and sells at the market, in whole lots, only while Zestoxx is open. Simulated, not guaranteed.</p>
          </>
        )}
        {!exit && <div>
          <div className={ticketUi.label + " mb-1"}>Price</div>
          <p className="font-mono text-[14px] text-slate-900"><span className="mr-2 rounded-[var(--ticket-radius)] border border-primary-600 bg-primary-50 px-3 py-1.5 font-sans text-[13px] font-medium text-primary-700">Market</span>{ltp != null && ltp > 0 ? ltp.toFixed(2) : "--"}</p>
          <p className={"mt-1 " + ticketUi.small}>{ltp != null && ltp > 0 ? `Market: fills at the live premium, ${ltp.toFixed(2)}, now.` : "No premium yet."}</p>
        </div>}
        <p data-testid="contract-details" className={"flex flex-wrap gap-x-3 gap-y-0.5 " + ticketUi.small}>
          <span>{shortName}</span>
          <span>Strike <span data-testid="contract-strike" className="font-mono text-slate-900">{strike}</span></span>
          <span>{type === "CE" ? "Call (CE)" : "Put (PE)"}</span>
          <span>Expiry <span data-testid="contract-expiry" className="font-mono text-slate-900">{fmtIsoDate(expiry)}</span></span>
          <span>Lot size <span data-testid="contract-lot" className="font-mono text-slate-900">{lotSize}</span></span>
        </p>
        <p data-testid="funds-line" className={"flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] " + (short ? "text-rose-600" : "text-slate-600")}>
          {side === "buy" ? (
            <>
              <span>Premium required <span data-testid="funds-required" className={"font-mono " + (short ? "text-rose-600" : "text-slate-900")}>{premium == null ? "--" : fmtINR(premium)}</span></span>
              <span>Available <span data-testid="funds-available" className="font-mono text-slate-900">{fmtINR(cash)}</span></span>
            </>
          ) : (
            <>
              <span>Selling <span data-testid="funds-required" className={"font-mono " + (short ? "text-rose-600" : "text-slate-900")}>{qty ?? "--"}</span></span>
              <span>You hold <span data-testid="funds-available" className="font-mono text-slate-900">{held}</span></span>
              {reserved > 0 && <span>Set aside for stop-loss and target orders <span data-testid="funds-reserved" className="font-mono text-slate-900">{Math.min(reserved, held)}</span></span>}
              {premium != null && !exit && <span>You receive <span className="font-mono text-slate-900">{fmtINR(premium)}</span></span>}
            </>
          )}
        </p>
        {side === "buy" && <CashLeft qty={qty} price={ltp} cash={cash} what="premium" className="-mt-2 text-[12px] text-slate-600" />}
        {!exit && wouldBeShort && held === 0 && <ShortMarginLine margin={upstoxMargin} settled={marginSettled} hasKey={!!leg?.key} className="-mt-2 text-[12px] text-slate-600" />}
        {short && <p data-testid="funds-short" className="-mt-2 text-[12px] text-rose-600">{side === "buy" ? "Not enough virtual cash for this order." : `You only hold ${held}.`}</p>}
      </section>
      {pos && (
        <MoreOptions>
          <LinkRow id="gtt" label="GTT" info="A price level you choose on the premium: when it is reached, the sale is placed for you. It stays until it triggers or you cancel it, and is watched only while Zestoxx is open. Opens the GTT screen." testId="open-gtt" onPress={() => openAction({ kind: "gtt", symbol: id })} />
        </MoreOptions>
      )}
      {pos && (
        <nav aria-label="More about this contract" data-testid="pos-links" className="flex items-center px-1">
          <button type="button" data-testid="pos-chart" onClick={() => openAction({ kind: "ochart", underlying, expiry, strike, type })} className="flex h-11 items-center text-[14px] font-medium text-primary-700">View chart</button>
        </nav>
      )}
    </TicketScreen>
  );
}
