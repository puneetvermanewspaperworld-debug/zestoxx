"use client";

import React, { useMemo, useState } from "react";
import { rs, TONE_CLASS } from "@/lib/fno/format";
import { RATIO_CHOICES, positionOf, ratioValue, riskReward, sideProblem, stopFor, targetFor, type EntryLeg, type RatioChoice, type Side } from "@/lib/risk-reward";

const inputCls = "h-11 w-full rounded-lg border border-slate-200 bg-surface px-3 font-mono text-[14px] text-slate-900 outline-none focus:border-primary-400";
const text = (n: number) => String(Math.round(n * 100) / 100);

const NONE_WHY = {
  quantities: "its legs have different quantities",
  mixed: "it mixes futures and options, whose prices are not the same kind of price",
  cancel: "the premium paid and received cancel out",
  price: "a leg has no price yet",
  empty: "there is no leg",
} as const;

/**
 * "Risk and reward", its own section right under the result (not inside a fold, so it is open on a phone too). It reads the trade as one position with one
 * entry price (the net premium per unit; the futures price for a futures leg) and says so plainly when it has none. A stop-loss price and a target price for the premium the trade is entered at,
 * and a risk:reward ratio (1:1, 1:2, 1:3 or your own). Type one price and the ratio fills the other; or type both and see the ratio they make. Max loss,
 * max profit, reward to risk and the break-even are worked out from the premium and the quantity (lots times the lot size), before charges. A what-if:
 * nothing is placed.
 */
export default function RiskRewardSection({ legs, className }: { legs: EntryLeg[]; className: string }) {
  const position = useMemo(() => positionOf(legs), [legs]);
  return (
    <section aria-label="Risk and reward" data-testid="risk-reward" className={className}>
      <h2 className="font-display text-[14px] font-semibold text-slate-900 max-md:text-[13px]">Risk and reward</h2>
      {position.kind === "ok" ? (
        <RiskReward key={`${position.side}:${position.entry.toFixed(4)}:${position.qty}`} entry={position.entry} qty={position.qty} side={position.side} instrument={position.instrument} />
      ) : (
        <p data-testid="rr-none" className="mt-1 text-[12px] leading-snug text-slate-500">
          There is no single entry price to put a stop-loss and a target against: {NONE_WHY[position.why]}.
        </p>
      )}
    </section>
  );
}

function RiskReward({ entry, qty, side, instrument }: { entry: number; qty: number; side: Side; instrument: "premium" | "futures" }) {
  const [stop, setStop] = useState("");
  const [target, setTarget] = useState("");
  const [choice, setChoice] = useState<RatioChoice | null>(null);
  const [custom, setCustom] = useState("");
  // the price typed last is the one the other follows
  const [anchor, setAnchor] = useState<"stop" | "target">("stop");

  const ratio = choice ? ratioValue(choice, custom === "" ? null : Number(custom)) : null;
  const fill = (a: "stop" | "target", s: string, t: string, r: number | null) => {
    if (r == null) return;
    if (a === "stop") {
      const out = targetFor(entry, side, Number(s), r);
      if (s !== "" && out != null) setTarget(text(out));
    } else {
      const out = stopFor(entry, side, Number(t), r);
      if (t !== "" && out != null) setStop(text(out));
    }
  };
  const editStop = (v: string) => {
    setStop(v);
    setAnchor("stop");
    fill("stop", v, target, ratio);
  };
  const editTarget = (v: string) => {
    setTarget(v);
    setAnchor("target");
    fill("target", stop, v, ratio);
  };
  const pickRatio = (c: RatioChoice) => {
    setChoice(c);
    fill(anchor, stop, target, ratioValue(c, custom === "" ? null : Number(custom)));
  };
  const editCustom = (v: string) => {
    setCustom(v);
    fill(anchor, stop, target, ratioValue("custom", v === "" ? null : Number(v)));
  };

  const stopProblem = stop === "" ? null : sideProblem(entry, side, "stop", Number(stop));
  const targetProblem = target === "" ? null : sideProblem(entry, side, "target", Number(target));
  const rr = stop !== "" && target !== "" ? riskReward(entry, side, Number(stop), Number(target), qty) : null;
  const lbl = "mb-1 block text-[12px] font-medium text-slate-600";
  const line = (label: string, value: React.ReactNode, id: string, cls = "text-slate-900") => (
    <div className="flex items-baseline justify-between gap-3 border-t border-slate-100 py-1.5 first:border-t-0">
      <dt className="text-[12.5px] text-slate-600">{label}</dt>
      <dd data-testid={id} className={"text-right font-mono text-[12.5px] font-semibold " + cls}>{value}</dd>
    </div>
  );

  return (
    <div data-testid="rr-body">
      <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
        Entry price {text(entry)} per unit ({instrument === "futures" ? (side === "long" ? "you buy at it" : "you sell at it") : side === "long" ? "you pay the premium" : "you receive the premium"}) × {qty} units. Type a {side === "long" ? "stop-loss below" : "stop-loss above"} it and a target {side === "long" ? "above" : "below"} it, or pick a ratio and type one: the other follows. Before charges; nothing is placed.
      </p>
      <div className="mt-2 grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="rr-stop" className={lbl}>Stop-loss price</label>
          <input id="rr-stop" data-testid="rr-stop" inputMode="decimal" value={stop} onChange={(e) => editStop(e.target.value)} aria-invalid={!!stopProblem} placeholder="e.g. 90" className={inputCls} />
        </div>
        <div>
          <label htmlFor="rr-target" className={lbl}>Target price</label>
          <input id="rr-target" data-testid="rr-target" inputMode="decimal" value={target} onChange={(e) => editTarget(e.target.value)} aria-invalid={!!targetProblem} placeholder="e.g. 130" className={inputCls} />
        </div>
      </div>
      {(stopProblem || targetProblem) && (
        <p role="alert" data-testid="rr-problem" className="mt-1.5 text-[12px] leading-snug text-rose-600">
          {stopProblem ?? targetProblem}
        </p>
      )}
      <div role="group" aria-label="Risk to reward" className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="text-[12px] font-medium text-slate-600">Risk:reward</span>
        {RATIO_CHOICES.map((c) => (
          <button key={c} type="button" data-testid={`rr-ratio-${c}`} aria-pressed={choice === c} onClick={() => pickRatio(c)} className={"min-h-[36px] rounded-full border px-3 text-[12px] font-medium " + (choice === c ? "border-primary-300 bg-primary-50 text-primary-700" : "border-slate-200 bg-surface text-slate-600")}>
            {c === "custom" ? "Custom" : c}
          </button>
        ))}
        {choice === "custom" && (
          <label className="flex items-center gap-1.5 text-[12px] text-slate-600">
            1 :
            <input data-testid="rr-custom" aria-label="Reward for each 1 of risk" inputMode="decimal" value={custom} onChange={(e) => editCustom(e.target.value)} placeholder="2.5" className="h-9 w-20 rounded-lg border border-slate-200 bg-surface px-2 font-mono text-[13px] text-slate-900 outline-none focus:border-primary-400" />
          </label>
        )}
      </div>
      {rr ? (
        <dl data-testid="rr-result" className="mt-2">
          {line(`Max loss at the stop-loss`, rs(rr.maxLoss), "rr-max-loss", TONE_CLASS.down)}
          {line(`Max profit at the target`, rs(rr.maxProfit), "rr-max-profit", TONE_CLASS.up)}
          {line("Reward to risk", `1 : ${Math.round(rr.ratio * 100) / 100}`, "rr-ratio")}
          {line(instrument === "futures" ? "Break-even (entry price)" : "Break-even (premium)", text(rr.breakeven), "rr-breakeven")}
        </dl>
      ) : (
        !stopProblem && !targetProblem && <p data-testid="rr-empty" className="mt-2 text-[12px] text-slate-500">Enter a stop-loss and a target (or a ratio and one of them) to see the most you could lose and make.</p>
      )}
    </div>
  );
}
