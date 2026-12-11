"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { problemWith } from "@/lib/alerts/evaluate";
import { addAlert } from "@/lib/alerts/store";
import { ACCOUNT_LABEL, ACCOUNT_NOTE, DEVICE_LABEL, describe, KIND_LABEL, ONLY_WHILE_OPEN, whereChecked } from "@/lib/alerts/text";
import type { AlertSpec, Dir, Side } from "@/lib/alerts/types";
import { isTradableId } from "@/lib/dynamic-symbols";
import { newPriceAlert } from "@/lib/price-alert";
import { fmt } from "@/lib/helpers";
import { typeOf } from "@/lib/symbols";
import { DEFAULT_FRAME, FRAMES, type FrameId } from "@/lib/technicals/frames";

const OPTIONS = ["level", "move", "sma-5-20", "sma-50-200", "rsi", "breakout"] as const;
type Option = (typeof OPTIONS)[number];

/** Where each type is kept: a price level is a price alert saved with the account (as the older Set alert ones are); every other type stays on this device. */
export const storageOfOption = (o: Option): "account" | "device" => (o === "level" ? "account" : "device");

const num = (t: string): number => (t.trim() === "" ? NaN : Number(t.replace(/,/g, "")));

function Seg<T extends string>({ label, value, options, onChange, testId }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; testId: string }) {
  return (
    <div>
      <div className="mb-1 text-[12px] font-medium text-slate-600">{label}</div>
      <div role="radiogroup" aria-label={label} data-testid={testId} className="flex gap-1.5">
        {options.map(([v, text]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            data-testid={`${testId}-${v}`}
            onClick={() => onChange(v)}
            className={"min-h-[44px] flex-1 rounded-lg border px-2 text-[13px] font-semibold " + (value === v ? "border-primary bg-primary text-on-primary" : "border-slate-200 bg-surface text-slate-700")}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The one screen that sets an alert, from a symbol's sheet, the Technicals page and the My alerts list: a price level, a move from a reference, an
 * average cross, RSI against a level, or a 20-bar breakout. It says plainly, for the type chosen, where the alert is kept (a price level is saved with
 * your account; the rest stay on this device) and where it is checked (a price alert against the prices the app already loads, a candle alert only
 * while this symbol's Technicals page is open). `frame` and `lastBarT` come from the Technicals page when that is where the screen was opened (its
 * time frame, and the last closed bar on screen). `accountOk` / `deviceOk` leave out the types a symbol cannot have.
 */
export default function AlertSetup({
  symbol,
  onClose,
  frame = DEFAULT_FRAME,
  lastBarT = null,
  accountOk = isTradableId(symbol),
  deviceOk = true,
}: {
  symbol: string;
  onClose: () => void;
  frame?: FrameId;
  lastBarT?: number | null;
  accountOk?: boolean;
  deviceOk?: boolean;
}) {
  const { live, prevCloseFor, hasFeedQuote, notify, setAlerts } = useZestoxx();
  const options = OPTIONS.filter((o) => (storageOfOption(o) === "account" ? accountOk : deviceOk));
  const type = typeOf(symbol);
  const real = hasFeedQuote(symbol) && live[symbol] > 0;
  const price = real ? live[symbol] : null;
  const prevClose = real ? prevCloseFor(symbol) : null;

  const [option, setOption] = useState<Option>(options[0] ?? "level");
  const [side, setSide] = useState<Side>("above");
  const [dir, setDir] = useState<Dir>("up");
  const [basis, setBasis] = useState<"day" | "set">("day");
  const [pctText, setPctText] = useState("2");
  const [levelText, setLevelText] = useState("");
  const [rsiText, setRsiText] = useState("70");
  const [frameId, setFrameId] = useState<FrameId>(frame);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLButtonElement>(null);

  // focus goes to the first button once, when the screen opens. (`onClose` is a new function each time the page under it draws, which happens on every
  // price tick: it is read from a ref, so a tick never takes the focus back from the field being typed in.)
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const where = storageOfOption(option);
  const candle = option === "sma-5-20" || option === "sma-50-200" || option === "rsi" || option === "breakout";
  const kind = option === "sma-5-20" || option === "sma-50-200" ? "sma" : option;

  const build = (): AlertSpec | string => {
    if (option === "level") {
      const level = num(levelText);
      return Number.isFinite(level) ? { kind: "level", side, level } : "Enter a level above 0.";
    }
    if (option === "move") {
      const pct = num(pctText);
      return Number.isFinite(pct) ? { kind: "move", dir, pct, basis, ref: null } : "Enter a move above 0 per cent.";
    }
    if (option === "rsi") {
      const level = num(rsiText);
      return Number.isFinite(level) ? { kind: "rsi", side, level, frame: frameId, armedT: null } : "Enter an RSI level between 0 and 100.";
    }
    if (option === "breakout") return { kind: "breakout", dir, frame: frameId, armedT: null };
    return { kind: "sma", pair: option === "sma-5-20" ? "5-20" : "50-200", side, frame: frameId, armedT: null };
  };

  const create = () => {
    const spec = build();
    if (typeof spec === "string") return setError(spec);
    if (where === "account" && spec.kind === "level") {
      // saved with the account, the way the older Set alert ones are: the app's own check fires it once while Zestoxx is open, and then it leaves the account
      const accountPrice = live[symbol] > 0 ? live[symbol] : null;
      const problem = problemWith(symbol, spec, { price: accountPrice, prevClose: null });
      if (problem) return setError(problem);
      setAlerts((cur) => [newPriceAlert(symbol, spec.side, spec.level), ...cur]);
      notify(`Alert set on ${symbol}: when ${describe(symbol, spec)}.`);
      return onClose();
    }
    const r = addAlert(symbol, spec, { price, prevClose }, candle && frameId === frame ? lastBarT : null);
    if (!r.ok) return setError(r.reason);
    notify(`Alert set on ${symbol}: when ${describe(symbol, r.alert.spec)}.`);
    onClose();
  };

  const field = "min-h-[44px] w-full rounded-lg border border-slate-300 bg-surface px-3 text-[14px] text-slate-900";
  const sideOptions: [Side, string][] = [["above", "Above"], ["below", "Below"]];
  const dirOptions: [Dir, string][] = [["up", "Up"], ["down", "Down"], ["either", "Either"]];

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center" data-testid="alert-setup-layer">
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-black/40" />
      <div role="dialog" aria-modal="true" aria-labelledby="alert-setup-title" data-testid="alert-setup" /* a fixed height on a phone: the sheet is the same size for every type, so its fields always sit in the upper part of the screen, above a keyboard */ className="relative flex h-[92dvh] max-h-[94dvh] w-full max-w-md flex-col rounded-t-2xl bg-surface shadow-xl sm:h-auto sm:rounded-2xl">
        <div className="flex items-start gap-2 px-4 pb-1 pt-3">
          <div className="min-w-0 flex-1">
            <h2 id="alert-setup-title" className="font-display text-[17px] font-semibold text-slate-900">
              New alert · {symbol.replace(/^IDX /, "")}
            </h2>
            <p data-testid="alert-setup-price" className="text-[12px] text-slate-500">
              {price !== null ? `Price now ${fmt(price, type)}` : "No live price for this symbol right now"}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" data-testid="alert-setup-close" className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-700">
            <X size={20} aria-hidden />
          </button>
        </div>

        <div className="space-y-3 overflow-y-auto px-4 pb-3 pt-1">
          <p data-testid="alert-setup-note" className="rounded-lg bg-slate-100 px-3 py-2 text-[12.5px] font-medium text-slate-700">
            <strong data-testid="alert-setup-storage" data-storage={where} className="font-semibold text-slate-900">
              {where === "account" ? ACCOUNT_LABEL : DEVICE_LABEL}
            </strong>
            . {where === "account" ? ACCOUNT_NOTE : ONLY_WHILE_OPEN}
          </p>

          <div role="radiogroup" aria-label="Alert type" data-testid="alert-type" className="grid grid-cols-3 gap-1.5">
            {options.map((o, i) => (
              <button
                key={o}
                ref={i === 0 ? first : undefined}
                type="button"
                role="radio"
                aria-checked={option === o}
                data-testid={`alert-opt-${o}`}
                onClick={() => (setOption(o), setError(null), o === "rsi" && setRsiText(side === "below" ? "30" : "70"))}
                className={"min-h-[44px] rounded-lg border px-1.5 text-[12.5px] font-semibold leading-tight " + (option === o ? "border-primary bg-primary text-on-primary" : "border-slate-200 bg-surface text-slate-700")}
              >
                {KIND_LABEL[o]}
              </button>
            ))}
          </div>

          {option === "level" && (
            <>
              <Seg label="Price goes" value={side} options={sideOptions} onChange={(v) => (setSide(v), setError(null))} testId="alert-side" />
              <label className="block text-[12px] font-medium text-slate-600">
                Level
                <input data-testid="alert-level" inputMode="decimal" value={levelText} onChange={(e) => (setLevelText(e.currentTarget.value), setError(null))} placeholder={price !== null ? price.toFixed(2) : "0.00"} className={field + " mt-1 font-mono"} />
              </label>
            </>
          )}

          {option === "move" && (
            <>
              <label className="block text-[12px] font-medium text-slate-600">
                Move, in per cent
                <input data-testid="alert-pct" inputMode="decimal" value={pctText} onChange={(e) => (setPctText(e.currentTarget.value), setError(null))} className={field + " mt-1 font-mono"} />
              </label>
              <Seg label="Direction" value={dir} options={dirOptions} onChange={(v) => (setDir(v), setError(null))} testId="alert-dir" />
              <Seg
                label="Measured from"
                value={basis}
                options={[["day", "Previous close"], ["set", "Price now"]]}
                onChange={(v) => (setBasis(v), setError(null))}
                testId="alert-basis"
              />
              <p className="text-[12px] text-slate-500">
                {basis === "day" ? (prevClose ? `The previous close is ${fmt(prevClose, type)}.` : "There is no previous close for this symbol right now.") : price !== null ? `It will measure from ${fmt(price, type)}, the price now.` : "A price is needed to measure from."}
              </p>
            </>
          )}

          {(option === "sma-5-20" || option === "sma-50-200") && (
            <Seg label={`The ${option === "sma-5-20" ? "5" : "50"}-bar average moves`} value={side} options={[["above", `Above the ${option === "sma-5-20" ? "20" : "200"}-bar`], ["below", `Below the ${option === "sma-5-20" ? "20" : "200"}-bar`]]} onChange={(v) => (setSide(v), setError(null))} testId="alert-side" />
          )}

          {option === "rsi" && (
            <>
              <Seg label="RSI (14) moves" value={side} options={sideOptions} onChange={(v) => (setSide(v), setRsiText(v === "below" ? "30" : "70"), setError(null))} testId="alert-side" />
              <label className="block text-[12px] font-medium text-slate-600">
                RSI level (0 to 100)
                <input data-testid="alert-rsi" inputMode="decimal" value={rsiText} onChange={(e) => (setRsiText(e.currentTarget.value), setError(null))} className={field + " mt-1 font-mono"} />
              </label>
            </>
          )}

          {option === "breakout" && <Seg label="A bar closes" value={dir} options={[["up", "Above the high"], ["down", "Below the low"], ["either", "Either"]]} onChange={(v) => (setDir(v), setError(null))} testId="alert-dir" />}

          {candle && (
            <label className="block text-[12px] font-medium text-slate-600">
              Time frame
              <select data-testid="alert-frame" value={frameId} onChange={(e) => setFrameId(e.currentTarget.value as FrameId)} className={field + " mt-1"}>
                {FRAMES.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label} candles
                  </option>
                ))}
              </select>
            </label>
          )}

          <p data-testid="alert-setup-where" className="text-[12.5px] leading-snug text-slate-600">
            {whereChecked(kind, candle ? frameId : undefined)}
          </p>
          <p className="text-[12px] leading-snug text-slate-500">It fires once, then shows as triggered, and you can set it again. Educational: an alert is a reminder, not a recommendation.</p>

          {error && (
            <p role="alert" data-testid="alert-setup-error" className="rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700">
              {error}
            </p>
          )}
        </div>

        <div className="border-t border-slate-200 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" onClick={create} data-testid="alert-create" className="min-h-[44px] w-full rounded-lg bg-primary text-[14px] font-semibold text-on-primary">
            Create alert
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
