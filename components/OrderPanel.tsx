"use client";

import React, { useState } from "react";
import { fmt, fmtIsoDate, istClock } from "@/lib/helpers";
import { addDaysIso, gtdBounds } from "@/lib/orders";
import { useIsClient } from "@/lib/useIsClient";
import type { AssetType, Holdings } from "@/lib/types";
import { PAPER_BUY, PAPER_SELL } from "@/lib/labels";
import { fundsError } from "@/lib/order-check";
import SizeByRisk from "@/components/action/SizeByRisk";
import { CashLeft, ShortMarginLine } from "@/components/MarginLines";

interface OrderPanelProps {
  symId: string;
  price: number;
  type: AssetType;
  cash: number;
  holdings: Holdings;
  onTrade: (t: {
    mode: "market" | "limit" | "gtd";
    side: "buy" | "sell";
    qty: number;
    limitPrice?: number;
    expiryDate?: string;
  }) => string | null | void;
}

export default function OrderPanel({ symId, price, type, cash, holdings, onTrade }: OrderPanelProps) {
  // the field holds what is typed (it may be empty on the way to a new number); the quantity is worked out from it
  const [qtyText, setQtyText] = useState("1");
  const qty = Math.max(0, Math.floor(Number(qtyText)) || 0);
  const [orderType, setOrderType] = useState<"market" | "limit" | "gtd">("market");
  const [expiry, setExpiry] = useState("");
  const isClient = useIsClient();
  const [limitPrice, setLimitPrice] = useState(price?.toFixed(2) || "");
  const [msg, setMsg] = useState<{ t: "ok" | "err"; text: string } | null>(null);
  const held = holdings[symId]?.qty || 0;
  const resting = orderType !== "market";
  const effPrice = resting ? parseFloat(limitPrice) || price : price;
  const cost = (effPrice || 0) * qty;

  const submit = (side: "buy" | "sell") => {
    if (qty < 1) {
      setMsg({ t: "err", text: "Enter a quantity of 1 or more." });
      return;
    }
    // the same funds check for every kind of order, at the price it would trade at (a resting order: its limit price)
    const atPrice = orderType === "market" ? price : parseFloat(limitPrice);
    if (orderType === "market" || (atPrice > 0 && (orderType !== "gtd" || expiry))) {
      const err = fundsError({ side, qty, price: atPrice, cash, held, symbol: symId });
      if (err) {
        setMsg({ t: "err", text: err });
        return;
      }
    }
    if (orderType === "market") {
      const refused = onTrade({ mode: "market", side, qty });
      if (refused) {
        setMsg({ t: "err", text: refused });
        return;
      }
      setMsg({ t: "ok", text: `${side === "buy" ? "Bought" : "Sold"} ${qty} ${symId} @ ${fmt(price, type)}` });
    } else {
      if (!limitPrice || parseFloat(limitPrice) <= 0) {
        setMsg({ t: "err", text: "Enter a valid limit price." });
        return;
      }
      if (orderType === "gtd") {
        const { min, max } = gtdBounds(istClock().date);
        if (!expiry || expiry < min || expiry > max) {
          setMsg({ t: "err", text: `Pick an expiry date between ${fmtIsoDate(min)} and ${fmtIsoDate(max)}.` });
          return;
        }
        const refused = onTrade({ mode: "gtd", side, qty, limitPrice: parseFloat(limitPrice), expiryDate: expiry });
        if (refused) {
          setMsg({ t: "err", text: refused });
          return;
        }
        setMsg({
          t: "ok",
          text: `GTD ${side} order placed: ${qty} ${symId} @ ${fmt(parseFloat(limitPrice), type)}, valid till ${fmtIsoDate(expiry)}`,
        });
      } else {
        const refused = onTrade({ mode: "limit", side, qty, limitPrice: parseFloat(limitPrice) });
        if (refused) {
          setMsg({ t: "err", text: refused });
          return;
        }
        setMsg({
          t: "ok",
          text: `Limit ${side} order placed (valid today): ${qty} ${symId} @ ${fmt(parseFloat(limitPrice), type)}`,
        });
      }
    }
    setTimeout(() => setMsg(null), 2800);
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-surface p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-display text-[12.5px] font-semibold uppercase tracking-[0.1em] text-slate-500">
          Paper Trade
        </h3>
        <span className="text-[11px] text-slate-400">
          Holding: <span className="font-mono text-slate-900">{held}</span>
        </span>
      </div>
      <div className="mb-3 flex gap-1 rounded-md border border-slate-200 p-0.5">
        {(["market", "limit", "gtd"] as const).map((ot) => (
          <button
            key={ot}
            onClick={() => {
              setOrderType(ot);
              if (ot === "gtd" && !expiry) setExpiry(addDaysIso(istClock().date, 7));
            }}
            className={
              "flex-1 rounded px-2 py-1 text-[11.5px] font-medium phone:min-h-[44px] " +
              (orderType === ot ? "bg-primary text-on-primary" : "text-slate-500")
            }
          >
            {ot === "gtd" ? "GTD" : ot === "limit" ? "Limit" : "Market"}
          </button>
        ))}
      </div>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <div>
          <label className="text-[11px] text-slate-500">Qty</label>
          <input
            type="number"
            inputMode="numeric"
            min="1"
            aria-label="Quantity"
            value={qtyText}
            onChange={(e) => setQtyText(e.target.value)}
            onBlur={() => qty < 1 && setQtyText("1")}
            className="mt-0.5 w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 phone:min-h-[44px] text-[13px] text-slate-900 outline-none focus:border-primary-400"
          />
        </div>
        <div>
          <label className="text-[11px] text-slate-500">
            {resting ? "Limit Price" : "Est. Cost"}
          </label>
          {resting ? (
            <input
              type="number"
              value={limitPrice}
              onChange={(e) => setLimitPrice(e.target.value)}
              className="mt-0.5 w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 phone:min-h-[44px] font-mono text-[13px] text-slate-900 outline-none focus:border-primary-400"
            />
          ) : (
            <div className="mt-0.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-[13px] text-slate-900 phone:flex phone:min-h-[44px] phone:items-center">
              {fmt(cost, type)}
            </div>
          )}
        </div>
      </div>
      <div className="mb-3">
        <SizeByRisk idPrefix="sbr" entry={resting ? (parseFloat(limitPrice) > 0 ? parseFloat(limitPrice) : null) : price > 0 ? price : null} entryFrom={resting ? "limit price" : "live price"} cash={cash} onUse={(n) => setQtyText(String(n))} />
      </div>
      {/* what a purchase blocks and the cash left after it, at the price it would trade at (the live price for Market, the limit price for Limit and GTD) */}
      <CashLeft qty={qty >= 1 ? qty : null} price={effPrice > 0 ? effPrice : null} cash={cash} className="mb-3 text-[11.5px] leading-snug text-slate-600" />
      {qty >= 1 && effPrice > 0 && effPrice * qty > cash && <p data-testid="funds-short" className="mb-3 text-[11.5px] text-rose-600">Not enough virtual cash for this order.</p>}
      {held === 0 && <ShortMarginLine margin={null} settled hasKey={false} lead="Selling shares you do not hold: " className="mb-3 text-[11.5px] leading-snug text-slate-600" />}
      {orderType === "gtd" && (
        <div className="mb-3">
          <label htmlFor="gtd-expiry" className="text-[11px] text-slate-500">
            Valid till (good-till-date)
          </label>
          <input
            id="gtd-expiry"
            type="date"
            value={expiry}
            min={isClient ? gtdBounds(istClock().date).min : undefined}
            max={isClient ? gtdBounds(istClock().date).max : undefined}
            onChange={(e) => setExpiry(e.target.value)}
            className="mt-0.5 w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 phone:min-h-[44px] font-mono text-[13px] text-slate-900 outline-none focus:border-primary-400"
          />
        </div>
      )}
      {orderType === "limit" && (
        <p className="mb-3 text-[11px] text-slate-400">Day order — cancelled automatically if not filled today.</p>
      )}
      <div className="flex gap-2">
        <button
          onClick={() => submit("buy")}
          className="flex-1 rounded-md bg-up-500 py-2 phone:min-h-[44px] text-[13px] font-semibold text-white transition-opacity hover:opacity-90"
        >
          {PAPER_BUY}
        </button>
        <button
          onClick={() => submit("sell")}
          className="flex-1 rounded-md bg-down-500 py-2 phone:min-h-[44px] text-[13px] font-semibold text-white transition-opacity hover:opacity-90"
        >
          {PAPER_SELL}
        </button>
      </div>
      {msg && (
        <div
          className={"mt-2.5 text-[11.5px] " + (msg.t === "err" ? "text-rose-500" : "text-emerald-500")}
        >
          {msg.text}
        </div>
      )}
    </div>
  );
}
