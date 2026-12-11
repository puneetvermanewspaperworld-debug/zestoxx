"use client";

import React, { useState } from "react";
import { BellRing } from "lucide-react";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { SYMBOLS, typeOf } from "@/lib/symbols";
import { isTradableId } from "@/lib/dynamic-symbols";
import { useWatchSymbols } from "@/components/useWatchSymbols";
import { fmt } from "@/lib/helpers";
import PhoneAlerts from "@/components/phone/PhoneAlerts";
import { useScreenMode } from "@/lib/useScreenMode";

function DesktopAlertsView() {
  const { alerts, setAlerts, live, alertPrefill } = useZestoxx();
  const [symbol, setSymbol] = useState(alertPrefill || SYMBOLS[0].id);
  const [condition, setCondition] = useState<"above" | "below">("above");
  const [target, setTarget] = useState("");
  // a symbol the app does not chart on its own (opened from a sheet's "Set alert") is offered too, and its quote kept coming
  const extra = isTradableId(symbol) && !SYMBOLS.some((s) => s.id === symbol) ? symbol : null;
  useWatchSymbols([symbol]);

  const addAlert = () => {
    if (!target || parseFloat(target) <= 0) return;
    setAlerts((a) => [
      {
        id: Date.now() + Math.random(),
        symbol,
        condition,
        target: parseFloat(target),
        createdAt: new Date().toLocaleTimeString("en-IN"),
      },
      ...a,
    ]);
    setTarget("");
  };
  const removeAlert = (id: number) => setAlerts((a) => a.filter((x) => x.id !== id));

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200 bg-surface p-4">
        <h2 className="mb-3 flex items-center gap-1.5 font-display text-[13px] font-semibold text-slate-900">
          <BellRing size={14} /> Set a Price Alert
        </h2>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="text-[11px] text-slate-500">Symbol</label>
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="mt-0.5 block rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[12.5px] text-slate-900 outline-none phone:min-h-[44px]"
            >
              {extra && <option value={extra}>{extra}</option>}
              {SYMBOLS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] text-slate-500">Condition</label>
            <select
              value={condition}
              onChange={(e) => setCondition(e.target.value as "above" | "below")}
              className="mt-0.5 block rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[12.5px] text-slate-900 outline-none phone:min-h-[44px]"
            >
              <option value="above">Price goes above</option>
              <option value="below">Price goes below</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-slate-500">Target Price</label>
            <input
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              type="number"
              placeholder={live[symbol]?.toFixed(2)}
              className="mt-0.5 block w-32 phone:min-h-[44px] rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-[12.5px] text-slate-900 outline-none focus:border-primary-400"
            />
          </div>
          <button
            onClick={addAlert}
            className="phone:min-h-[44px] phone:min-w-[44px] rounded-md bg-primary px-3 py-1.5 text-[12.5px] font-semibold text-on-primary hover:opacity-90"
          >
            Create Alert
          </button>
        </div>
      </div>
      <div className="rounded-xl border border-slate-200 bg-surface p-4">
        <h3 className="mb-2 font-display text-[13px] font-semibold text-slate-900">Active Alerts</h3>
        {alerts.length === 0 ? (
          <div className="py-3 text-center text-[12px] text-slate-400">
            No alerts set. Create one above to get notified when a symbol crosses your target.
          </div>
        ) : (
          <div className="space-y-1.5">
            {alerts.map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between rounded-md border border-slate-200 px-3 py-2 text-[12px]"
              >
                <span className="text-slate-900">
                  {a.symbol} {a.condition}{" "}
                  <span className="font-mono">{fmt(a.target, typeOf(a.symbol))}</span>
                </span>
                <button
                  onClick={() => removeAlert(a.id)}
                  className="text-rose-500 hover:underline phone:min-h-[44px] phone:min-w-[44px]"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** A phone gets the alert list and the alert screen (components/phone, components/action); a tablet or desktop keeps this page. */
export default function AlertsView() {
  const mode = useScreenMode();
  return mode === "wide" ? <DesktopAlertsView /> : <PhoneAlerts />;
}
