"use client";

import React, { useMemo } from "react";
import DataBadge from "@/components/DataBadge";
import { BADGE_BG, BADGE_TEXT, tintRgb } from "@/components/buildup-style";
import { fmtOiChange } from "@/lib/helpers";
import { oiChangeChart, stateTotal, type OiBar } from "@/lib/oi-change";
import { BUILDUP_META, BUILDUP_ORDER, type OptionChain } from "@/lib/options";

/** How many strikes each side of the money are drawn (the heatmap below draws the same). */
const WINDOW = 6;

const spotText = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** The words a screen reader gets for one side of a strike. */
function say(side: string, b: OiBar | null): string {
  if (!b) return `${side}: no open interest change available`;
  return `${side}: open interest ${fmtOiChange(b.oiChange)}${b.kind ? `, ${BUILDUP_META[b.kind].label}` : ", no buildup state"}`;
}

/** One bar, growing outward from the strike column; its length is the size of the change, its colour the buildup state, and its figure the sign. */
function Side({ b, maxAbs, side, tag, strike }: { b: OiBar | null; maxAbs: number; side: "call" | "put"; tag: string | null; strike: number }) {
  const call = side === "call";
  const ratio = b && maxAbs > 0 ? Math.min(1, Math.abs(b.oiChange) / maxAbs) : 0;
  const chip = tag ? (
    <span data-testid={`oi-tag-${tag}`} className="w-4 shrink-0 rounded bg-slate-200 py-px text-center font-mono text-[9.5px] font-bold text-slate-700" title={tag === "R" ? "Most call open interest in the chain" : "Most put open interest in the chain"}>
      {tag}
    </span>
  ) : (
    <span className="w-4 shrink-0" aria-hidden />
  );
  const label = (
    <span className="w-[50px] shrink-0 font-mono text-[10.5px] font-semibold leading-none text-slate-700 tabular-nums">
      <span className={"block " + (call ? "text-right" : "text-left")}>{b ? fmtOiChange(b.oiChange) : "—"}</span>
    </span>
  );
  const track = (
    <span className={"flex h-3.5 min-w-0 flex-1 items-center " + (call ? "justify-end" : "justify-start")} aria-hidden>
      {b && b.oiChange !== 0 && (
        <span
          data-testid={`oi-bar-${strike}-${call ? "CE" : "PE"}`}
          data-kind={b.kind ?? "none"}
          className={"block h-full rounded-sm " + (b.kind ? "" : "bg-slate-300")}
          style={{ width: `max(3px, ${(ratio * 100).toFixed(1)}%)`, ...(b.kind ? { background: `rgb(${tintRgb(b.kind)} / 0.85)` } : {}) }}
        />
      )}
    </span>
  );
  return (
    <div className="flex items-center gap-1 px-1" aria-hidden>
      {call ? (
        <>
          {chip}
          {label}
          {track}
        </>
      ) : (
        <>
          {track}
          {label}
          {chip}
        </>
      )}
    </div>
  );
}

function Fig({ label, value, sub, testid }: { label: string; value: string; sub?: string; testid: string }) {
  return (
    <div data-testid={testid} className="rounded-lg border border-slate-200 bg-surface px-3 py-2.5">
      <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">{label}</div>
      <div className="mt-1 font-mono text-[16px] font-semibold leading-none text-slate-900">{value}</div>
      <div className="mt-1.5 min-h-[14px] break-words font-mono text-[10.5px] leading-tight text-slate-500">{sub}</div>
    </div>
  );
}

/**
 * Open-interest change per strike near the money, from the rows the option chain already returns: calls on the left and puts on the right, each
 * bar coloured by its contract's buildup state, with the spot and the at-the-money strike marked and the strikes with the most call and put open
 * interest tagged. Under it, an overview of the whole chain. Educational data: it describes how positions changed, it does not say what to do.
 */
export default function OiChangeChart({ chain }: { chain: OptionChain }) {
  const data = useMemo(() => oiChangeChart(chain.rows, chain.spot, WINDOW), [chain.rows, chain.spot]);
  if (!data) return null;
  const { strikes, maxAbs, spotAfter, overview: ov } = data;
  const anyBar = strikes.some((s) => s.call || s.put);
  const callTotal = stateTotal(ov.calls);
  const putTotal = stateTotal(ov.puts);

  return (
    <section data-testid="oi-chart" aria-label="Open interest change by strike" className="space-y-3">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-display text-[13px] font-semibold text-slate-900">Open interest change by strike</h3>
          <DataBadge source={chain.source === "live" ? "live" : "sim"} />
        </div>
        <p className="mt-0.5 text-[11.5px] leading-snug text-slate-400">
          Since the previous close, {strikes.length} strikes around the money. Educational data, not a recommendation.
        </p>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-surface">
        <div className="grid grid-cols-[1fr_62px_1fr] border-b border-slate-200 bg-slate-50 text-[10.5px] font-semibold uppercase tracking-wider">
          <div className="px-2 py-2 text-right text-rose-500">Calls · CE</div>
          <div className="py-2 text-center text-slate-500">Strike</div>
          <div className="px-2 py-2 text-left text-emerald-600">Puts · PE</div>
        </div>
        {anyBar ? (
          <ul data-testid="oi-chart-rows" className="divide-y divide-slate-100">
            {strikes.map((s) => (
              <React.Fragment key={s.strike}>
                <li
                  data-testid={`oi-row-${s.strike}`}
                  aria-label={`Strike ${s.strike}${s.isAtm ? ", at the money" : ""}. ${say("Call", s.call)}. ${say("Put", s.put)}.${s.mostCallOi ? " Most call open interest in the chain." : ""}${s.mostPutOi ? " Most put open interest in the chain." : ""}`}
                  className={"grid min-h-[30px] grid-cols-[1fr_62px_1fr] items-center " + (s.isAtm ? "bg-blue-50/70" : "")}
                >
                  <Side b={s.call} maxAbs={maxAbs} side="call" tag={s.mostCallOi ? "R" : null} strike={s.strike} />
                  <div className="flex flex-col items-center justify-center border-x border-slate-100 py-0.5" aria-hidden>
                    <span className="font-mono text-[12px] font-semibold leading-tight text-slate-900">{s.strike}</span>
                    {s.isAtm && <span data-testid="oi-atm" className="rounded-full bg-accent px-1.5 text-[8.5px] font-bold uppercase leading-snug tracking-wide text-white">ATM</span>}
                  </div>
                  <Side b={s.put} maxAbs={maxAbs} side="put" tag={s.mostPutOi ? "S" : null} strike={s.strike} />
                </li>
                {spotAfter === s.strike && (
                  <li data-testid="oi-spot" aria-label={`Spot ${spotText(ov.spot)}`} className="relative flex h-5 items-center justify-center" role="presentation">
                    <span className="absolute inset-x-0 top-1/2 h-px bg-accent" aria-hidden />
                    <span className="relative rounded-full border border-accent bg-surface px-2 font-mono text-[10px] font-semibold leading-4 text-slate-900">Spot {spotText(ov.spot)}</span>
                  </li>
                )}
              </React.Fragment>
            ))}
          </ul>
        ) : (
          <p data-testid="oi-chart-empty" className="p-5 text-center text-[12.5px] text-slate-400">
            No strike near the money has both today&apos;s and the previous session&apos;s open interest yet, so there is no change to draw.
          </p>
        )}
      </div>

      <div className="space-y-2">
        <ul aria-label="Legend" className="flex flex-wrap gap-1.5">
          {BUILDUP_ORDER.map((k) => (
            <li key={k} className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-surface py-0.5 pl-1 pr-2.5 text-[10.5px] text-slate-600">
              <span className={"rounded-full px-1.5 py-px font-mono text-[9.5px] font-bold " + BADGE_BG[k] + " " + BADGE_TEXT[k]}>{BUILDUP_META[k].code}</span>
              {BUILDUP_META[k].label}
            </li>
          ))}
          <li className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-surface py-0.5 pl-1 pr-2.5 text-[10.5px] text-slate-600">
            <span className="rounded-full bg-slate-200 px-1.5 py-px font-mono text-[9.5px] font-bold text-slate-700">—</span>
            No state
          </li>
        </ul>
        <p className="text-[11px] leading-snug text-slate-400">
          Bar length is the size of the open-interest change; the figure carries its sign (+ added, − shed). R and S tag the strikes with the most call and
          put open interest in the whole chain, the levels often read as resistance and support. A contract that has hardly traded, or whose price did not
          move, has no state.
        </p>
      </div>

      <div data-testid="oi-overview" className="space-y-2">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Fig testid="oi-net-call" label="Net call OI change" value={ov.netCallOiChange == null ? "--" : fmtOiChange(ov.netCallOiChange)} sub={ov.callStrikes ? `${ov.callStrikes} strikes` : undefined} />
          <Fig testid="oi-net-put" label="Net put OI change" value={ov.netPutOiChange == null ? "--" : fmtOiChange(ov.netPutOiChange)} sub={ov.putStrikes ? `${ov.putStrikes} strikes` : undefined} />
          <Fig testid="oi-spot-fig" label="Spot" value={spotText(ov.spot)} />
          <Fig testid="oi-atm-fig" label="ATM strike" value={String(ov.atmStrike)} />
          <Fig testid="oi-resistance" label="Most call OI (R)" value={ov.mostCallOi ? String(ov.mostCallOi.strike) : "--"} sub={ov.mostCallOi ? `OI ${fmtOiChange(ov.mostCallOi.oi).replace(/^\+/, "")}` : undefined} />
          <Fig testid="oi-support" label="Most put OI (S)" value={ov.mostPutOi ? String(ov.mostPutOi.strike) : "--"} sub={ov.mostPutOi ? `OI ${fmtOiChange(ov.mostPutOi.oi).replace(/^\+/, "")}` : undefined} />
        </div>

        <div data-testid="oi-states" className="overflow-hidden rounded-lg border border-slate-200 bg-surface">
          <div className="grid grid-cols-[1fr_56px_56px] border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Contracts in each state</span>
            <span className="text-right">Calls</span>
            <span className="text-right">Puts</span>
          </div>
          {BUILDUP_ORDER.map((k) => (
            <div key={k} data-testid={`oi-state-${k}`} className="grid min-h-[30px] grid-cols-[1fr_56px_56px] items-center border-b border-slate-100 px-3 text-[12px] last:border-b-0">
              <span className="flex items-center gap-1.5 text-slate-700">
                <span className={"inline-block h-2.5 w-2.5 shrink-0 rounded-sm"} style={{ background: `rgb(${tintRgb(k)} / 0.85)` }} aria-hidden />
                {BUILDUP_META[k].label}
              </span>
              <span data-testid={`oi-state-${k}-calls`} className="text-right font-mono font-semibold text-slate-900">{ov.calls[k]}</span>
              <span data-testid={`oi-state-${k}-puts`} className="text-right font-mono font-semibold text-slate-900">{ov.puts[k]}</span>
            </div>
          ))}
          <div className="grid min-h-[28px] grid-cols-[1fr_56px_56px] items-center border-t border-slate-200 bg-slate-50 px-3 text-[11px] text-slate-500">
            <span>Classed of the strikes counted</span>
            <span className="text-right font-mono">{callTotal}/{ov.callStrikes}</span>
            <span className="text-right font-mono">{putTotal}/{ov.putStrikes}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
