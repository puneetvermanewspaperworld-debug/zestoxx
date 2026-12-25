"use client";

import React, { useMemo, useState } from "react";
import LearnMore from "@/components/LearnMore";
import { chainStats, type OptionChain } from "@/lib/options";
import { chainSourceTag } from "@/lib/chain-source";
import { fmtOi } from "@/lib/helpers";
import { LEVELS_NOTE, NO_LEVEL_REASON, daysToExpiryAt, distanceText, oiLevels, windowText, type OiLevelRead, type OiSide } from "@/lib/oi-levels";
import { unavailableNote } from "@/lib/closed-notes";
import { useMarketStatus } from "@/lib/useMarketStatus";

/** which side of the open interest a tile is: the call side keeps its rose bar and the put side its green one */
type Accent = "none" | "call" | "put";

const ACCENT_BAR: Record<Accent, string> = {
  none: "bg-slate-200",
  call: "bg-rose-400",
  put: "bg-emerald-400",
};

const TAG_STYLE: Record<Exclude<Accent, "none">, string> = {
  call: "bg-rose-50 text-rose-600",
  put: "bg-emerald-50 text-emerald-600",
};

function Stat({
  label,
  value,
  sub,
  sub2,
  hint,
  accent = "none",
  tag,
  testid,
}: {
  label: string;
  value: string;
  sub?: string;
  /** a second, smaller line: the next level */
  sub2?: string;
  hint?: string;
  accent?: Accent;
  /** where the figure comes from (live, simulated, the last session), shown as a pill */
  tag?: string;
  testid?: string;
}) {
  return (
    <div
      title={hint}
      data-testid={testid}
      className="relative overflow-hidden rounded-lg border border-slate-200 bg-surface py-2.5 pl-3.5 pr-3"
    >
      <span className={"absolute inset-y-0 left-0 w-0.5 " + ACCENT_BAR[accent]} aria-hidden />
      <div className="flex flex-wrap items-center justify-between gap-x-1 gap-y-0.5">
        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">{label}</span>
        {tag && accent !== "none" && (
          <span className={"rounded px-1 py-px text-[9px] font-bold uppercase tracking-wide " + TAG_STYLE[accent]}>
            {tag}
          </span>
        )}
      </div>
      <div className="mt-1 font-mono text-[17px] font-semibold leading-none text-slate-900">{value}</div>
      <div className="mt-1.5 min-h-[14px] break-words font-mono text-[10.5px] leading-tight text-slate-500">{sub}</div>
      {sub2 && <div className="mt-0.5 break-words font-mono text-[10.5px] leading-tight text-slate-500">{sub2}</div>}
    </div>
  );
}

export default function OptionsStatsStrip({ chain, readAt: readAtProp, hideLevels = false }: { chain: OptionChain; /** the moment the days to expiry are counted from; the Buildup page gives its chart the same one */ readAt?: number; /** leave out the Highest call OI and Highest put OI: the page shows them itself, once (Buildup) */ hideLevels?: boolean }) {
  const stats = useMemo(() => chainStats(chain.rows, chain.spot), [chain.rows, chain.spot]);
  const open = useMarketStatus()?.open ?? null;
  // the strikes with the most open interest each side of the spot, within the usual range (lib/oi-levels.ts); read at the moment the chain was opened
  const [ownReadAt] = useState(() => Date.now());
  const readAt = readAtProp ?? ownReadAt;
  const levels = useMemo(() => (stats ? oiLevels(chain.rows, chain.spot, stats.atmIv, daysToExpiryAt(chain.expiry, readAt)) : null), [chain.rows, chain.spot, chain.expiry, stats, readAt]);
  if (!stats) return null;

  // where the figures come from: the same tag as the chain's own, so a simulated chain never looks live
  const source = chainSourceTag(chain.source, open, chain.rows.find((r) => r.strike === stats.atmStrike));
  const read = (l: OiLevelRead) => `OI ${fmtOi(l.oi)} · ${distanceText(l.pct)}`;
  const levelTile = (kind: "call" | "put", side: OiSide | undefined) => (
    <Stat
      testid={`strip-level-${kind}`}
      label={kind === "call" ? "Highest call OI" : "Highest put OI"}
      value={side?.top ? String(side.top.strike) : "--"}
      sub={side?.top ? read(side.top) : NO_LEVEL_REASON}
      sub2={side?.second ? `Next ${side.second.strike} · ${read(side.second)}` : undefined}
      accent={kind}
      tag={source?.text}
      hint={`The strike with the most ${kind} open interest ${kind === "call" ? "at or above" : "at or below"} the spot, within the usual range${levels ? ` (${windowText(levels.window)})` : ""} ${LEVELS_NOTE}`}
    />
  );

  return (
    <div>
    <div className={"grid grid-cols-2 gap-2 " + (hideLevels ? "sm:grid-cols-4" : "sm:grid-cols-3 lg:grid-cols-6")}>
      <Stat
        label="ATM IV"
        value={stats.atmIv != null ? `${stats.atmIv.toFixed(2)}%` : "--"}
        sub={unavailableNote(open, stats.atmIv) ?? `strike ${stats.atmStrike}`}
        hint="Average implied volatility of the at-the-money call and put"
      />
      <Stat
        label="PCR (OI)"
        value={stats.pcr != null ? stats.pcr.toFixed(2) : "--"}
        sub={stats.pcr != null ? (stats.pcr >= 1 ? "more puts than calls" : "more calls than puts") : (unavailableNote(open, stats.pcr) ?? undefined)}
        hint="Put-Call Ratio: total put open interest ÷ total call open interest across the chain (all strikes, this expiry)"
      />
      <Stat
        label="India VIX"
        value={chain.vix != null ? chain.vix.toFixed(2) : "--"}
        sub={chain.source === "simulated" ? "simulated" : (unavailableNote(open, chain.vix) ?? undefined)}
        hint="NSE's expected 30-day volatility index"
      />
      <Stat
        label="Max pain"
        value={stats.maxPain != null ? String(stats.maxPain) : "--"}
        sub={unavailableNote(open, stats.maxPain) ?? "writers' least payout"}
        hint="Strike where option writers' total payout at expiry would be smallest"
      />
      {!hideLevels && levelTile("call", levels?.call)}
      {!hideLevels && levelTile("put", levels?.put)}
    </div>
    {levels && !hideLevels && (
      <p data-testid="strip-levels-note" className="mt-1.5 text-[10.5px] leading-snug text-slate-500">
        {LEVELS_NOTE} {windowText(levels.window)} <LearnMore id="oi-levels" />
      </p>
    )}
    </div>
  );
}
