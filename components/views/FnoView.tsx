"use client";

import React, { useMemo, useReducer, useState } from "react";
import PayoffChart, { chartRange } from "@/components/fno/PayoffChart";
import LegGreeks from "@/components/fno/LegGreeks";
import Fold from "@/components/fno/Fold";
import PremiumFold from "@/components/fno/PremiumFold";
import RiskRewardSection from "@/components/fno/RiskReward";
import StrikeCompare, { type CmpState } from "@/components/fno/StrikeCompare";
import { RATES } from "@/lib/fno/charges";
import {
  PRESETS,
  atmStrike,
  computeExtremes,
  computeStatic,
  evaluate,
  greeksNow,
  prepareLegs,
  profitGrid,
  presetLegs,
  tradeSide,
  type ExitStyle,
  type LegInput,
  type LegType,
  type SideView,
  type Market,
} from "@/lib/fno/engine";
import type { OptType } from "@/lib/fno/pricing";
import { explain, slopeText } from "@/lib/fno/explain";
import { TONE_CLASS, compact, gammaStr, nf, pct, pointWord, rs, rsS, tone } from "@/lib/fno/format";
import { UNDERLYINGS } from "@/lib/fno/lots";
import UnderlyingPicker from "@/components/UnderlyingPicker";
import { appId, optionName, useVisitUnderlying } from "@/lib/visit-underlying";
import { expiresToday, quoteFromSnapshot, snapshotForward, type FnoSource } from "@/lib/fno/snapshot";
import { resolveValuation, whyManual } from "@/lib/indexpe/valuation";
import type { IndexPE } from "@/lib/indexpe/types";
import { buildMarket, feedMoved, freezeReducer, initialFreeze, pricedAtText, snapKey, spotNote, spotNoteText, type Overrides, type PriceMode } from "@/lib/fno/freeze";
import { CALENDAR, calendarYearsText } from "@/lib/market-calendar";
import { useMarketStatus } from "@/lib/useMarketStatus";
import { compareStrikes } from "@/lib/fno/strikes";
import { fmtIsoDate } from "@/lib/helpers";
import { useFnoSnapshot } from "@/lib/useFnoSnapshot";

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const round2 = (x: number) => Math.round(x * 100) / 100;
// On a phone (max-md) a section is not a card: no box, no fill, a thin rule above it. A wide screen keeps its cards.
const card = "rounded-xl border border-slate-200 bg-surface p-3 md:p-4 max-md:rounded-none max-md:border-0 max-md:border-t max-md:bg-transparent max-md:px-0 max-md:py-3";
const inputCls =
  "mt-0.5 w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-[13px] text-slate-900 outline-none focus:border-primary-400";
/** A field in the Market section: a label with its hint on the left and the control on the right, one thin rule under each (phone); stacked (wide). */
const row = "max-md:grid max-md:grid-cols-[1fr_auto] max-md:items-center max-md:gap-x-3 max-md:border-b max-md:border-slate-100 max-md:py-1";
const rowLabel = "text-[11px] text-slate-500 max-md:col-start-1 max-md:row-start-1";
const rowControl = " max-md:col-start-2 max-md:row-start-1 max-md:row-span-2 max-md:mt-0 max-md:w-[9.5rem] max-md:text-right";
const rowHint = "mt-0.5 text-[10.5px] text-slate-500 max-md:col-start-1 max-md:row-start-2 max-md:mt-0";

/* ------------------------------------------------------------ small parts ---- */

/** Numeric field: lets you type "1." or an empty box without fighting the parsed value. */
function Num({ label, value, onChange, min, step, hint, id }: { label: string; value: number; onChange: (v: number) => void; min?: number; step?: number | "any"; hint?: string; id: string }) {
  const [text, setText] = useState<string | null>(null); // non-null while the field is focused
  // What you are typing wins while it still matches the value (or is half-typed, like "-" or empty); if the
  // value changed from outside (e.g. "Use live values"), show the new value instead of stale text.
  const parsed = text == null ? NaN : parseFloat(text);
  const shown = text !== null && (!isFinite(parsed) || parsed === value) ? text : String(round2(value));
  return (
    <div className={row}>
      <label htmlFor={id} className={rowLabel}>{label}</label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={min}
        step={step ?? "any"}
        value={shown}
        onFocus={() => setText(String(round2(value)))}
        onBlur={() => setText(null)}
        onChange={(e) => {
          setText(e.target.value);
          const v = parseFloat(e.target.value);
          if (isFinite(v)) onChange(v);
        }}
        className={inputCls + rowControl}
      />
      {hint && <p className={rowHint}>{hint}</p>}
    </div>
  );
}

function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; text: string; tone?: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1 rounded-lg border border-slate-200 p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={"flex-1 rounded-md px-2.5 py-1 text-[12px] font-medium " + (value === o.id ? (o.tone ? o.tone + " text-white" : "bg-primary text-on-primary") : "text-slate-500 hover:text-slate-900")}
        >
          {o.text}
        </button>
      ))}
    </div>
  );
}

const BADGE: Record<FnoSource | "manual" | "loading" | "unavailable", { text: string; cls: string; dot: string }> = {
  loading: { text: "Loading prices...", cls: "bg-slate-100 text-slate-600", dot: "bg-slate-400" },
  unavailable: { text: "Prices unavailable", cls: "bg-slate-100 text-slate-600", dot: "bg-slate-400" },
  live: { text: "Live feed", cls: "bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" },
  delayed: { text: "Delayed feed", cls: "bg-slate-100 text-slate-700", dot: "bg-slate-500" },
  simulated: { text: "Simulated feed", cls: "bg-amber-50 text-amber-700", dot: "bg-amber-500" },
  manual: { text: "Manual", cls: "bg-primary-50 text-primary-700", dot: "bg-primary-500" },
};

function Stat({ k, v, s, cls = "" }: { k: string; v: string; s?: string; cls?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-surface px-3 py-2.5 max-md:rounded-none max-md:border-0 max-md:border-t max-md:bg-transparent max-md:px-0 max-md:py-2">
      <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">{k}</div>
      <div className={"mt-1 font-mono text-[17px] font-semibold leading-none max-md:mt-0.5 " + (cls || "text-slate-900")}>{v}</div>
      <div className="mt-1.5 min-h-[14px] text-[10.5px] text-slate-500 max-md:mt-0.5 max-md:min-h-0">{s}</div>
    </div>
  );
}

/**
 * Best or worst case for a side of the trade that never stops growing (a long call's profit, a naked short's loss...).
 * Instead of one huge number it gives the slope, what the side is worth at sensible distances, and a labelled stress case.
 */
function OpenStat({ k, kind, view, cls }: { k: string; kind: "best" | "worst"; view: SideView; cls: string }) {
  const rowCls = "flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5";
  const val = (v: number) => <b className={"font-mono " + (v >= 0 ? "text-emerald-600" : "text-rose-500")}>{rs(v)}</b>;
  return (
    <div className="col-span-2 rounded-lg border border-slate-200 bg-surface px-3 py-2.5 max-md:rounded-none max-md:border-0 max-md:border-t max-md:bg-transparent max-md:px-0 max-md:py-2">
      <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">{k}</div>
      <div className={"mt-1 text-[14px] font-semibold leading-snug max-md:mt-0.5 " + cls}>{slopeText(view.open, kind)}</div>
      <div className="mt-2 space-y-1 text-[12px] leading-snug text-slate-600 max-md:mt-1">
        <div className={rowCls}>
          <span>Inside the expected range ({nf(view.inRange.lo)}–{nf(view.inRange.hi)})</span>
          {val(view.inRange.value)}
        </div>
        <div className={rowCls}>
          <span>At 3 standard deviations ({nf(view.at3.lo)}–{nf(view.at3.hi)})</span>
          {val(view.at3.value)}
        </div>
        {view.stress.map((s) => (
          <div key={s.dir} className={rowCls + " rounded bg-slate-50 px-1.5 py-1 max-md:rounded-none max-md:bg-transparent max-md:px-0"}>
            <span>
              <b>Stress case</b>, index 20% {s.dir === "down" ? "lower" : "higher"} ({nf(s.spot)})
              {kind === "worst" && <span className="block text-slate-500">The loss is open-ended.</span>}
            </span>
            {val(s.value)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The chosen price mode lives for the browser session (it survives trade, expiry and underlying changes, and a reload of the tab). */
const MODE_KEY = "zestoxx-fno-price-mode";
const readMode = (): PriceMode => {
  try {
    return sessionStorage.getItem(MODE_KEY) === "frozen" ? "frozen" : "live";
  } catch {
    return "live";
  }
};
const saveMode = (mode: PriceMode) => {
  try {
    sessionStorage.setItem(MODE_KEY, mode);
  } catch {
    /* private window or blocked storage: the mode just lasts until the page is closed */
  }
};

/* ------------------------------------------------------------------ view ---- */

export default function FnoView() {
  // the underlying of this visit (the Nifty 50 until one is picked here, on Buildup or on the Option chain), under the analyzer's own names
  const [visit] = useVisitUnderlying();
  const und = optionName(visit);
  const [expiry, setExpiry] = useState<string | null>(null);
  const { snap, loading, feedLost, updating } = useFnoSnapshot(und, expiry);
  // `feed` is the latest answer and keeps refreshing in the background. The analysis is priced from `fz.snap`, one snapshot
  // held still until the user acts (Update to live prices, a trade edit, another expiry or underlying), so no number moves under them.
  const feed = snap && snap.underlying === und ? snap : null;
  // a built-in underlying has its own table entry; any other F&O stock is a stock, with the exchange's lot and the chain's strike gap
  const info = UNDERLYINGS[und] ?? { name: appId(und), lot: snap?.lot ?? 1, step: snap?.step ?? 1, sampleSpot: 0, kind: "stock" as const };

  const [fz, dispatch] = useReducer(freezeReducer, undefined, () => ({ ...initialFreeze, mode: readMode() }));
  // Take the first snapshot, and a fresh one for a different contract; the same contract refreshing changes nothing.
  if (freezeReducer(fz, { type: "feed", feed }) !== fz) dispatch({ type: "feed", feed });
  // Shown only while the frozen snapshot is for the contract the feed is on (not for a moment after switching expiry).
  const live = fz.snap && feed && snapKey(fz.snap) === snapKey(feed) ? fz.snap : null;
  const feedAhead = feedMoved(live, feed);
  // One spot everywhere: the index quote. The note and every number below read this same snapshot (Live or Frozen).

  // Anything the user types over the feed is a "manual" override; an update replaces the snapshot, never these.
  const ov = fz.ov;
  const setOv = (patch: Partial<Overrides>) => dispatch({ type: "override", patch });
  const manual = ov.spot != null || ov.dte != null || ov.iv != null;
  const note = spotNote(live, ov);
  const [costs, setCosts] = useState({ r: 6.5, q: 1.3, brokerage: 20, slab: 30 });
  const [exitStyle, setExitStyle] = useState<ExitStyle>("square");

  const market = useMemo<Market | null>(() => buildMarket(live, ov, costs, exitStyle, info.kind), [live, ov, costs, exitStyle, info.kind]);

  // The legs follow a preset around the money until the user edits them.
  const [preset, setPreset] = useState("lc");
  const [legs, setLegs] = useState<LegInput[]>([]);
  const [legsFor, setLegsFor] = useState(""); // "" = (re)generate from the preset; "custom" = the user's own
  const nextId = (ls: LegInput[]) => ls.reduce((a, l) => Math.max(a, l.id), 0) + 1;
  if (market && legsFor === "") {
    setLegsFor(`${und}|${preset}`);
    setLegs(presetLegs(preset, market, nextId(legs)));
  }
  // The strike comparison starts on the same side as the trade (puts for a put trade) until the user picks a side.
  const [cmpSide, setCmpSide] = useState<OptType | null>(null);
  const editLegs = (fn: (ls: LegInput[]) => LegInput[]) => {
    setLegs(fn);
    setLegsFor("custom");
    setPreset("");
    setCmpSide(null);
    dispatch({ type: "tradeEdit", feed }); // changing the trade takes a fresh snapshot
    setExitSpotRaw(null); // a new trade starts with the exit at the current spot, never at a leftover marker
  };

  // Exit controls.
  const [exitSpotRaw, setExitSpotRaw] = useState<number | null>(null);
  const [days, setDays] = useState(0);
  const [dIV, setDIV] = useState(0);

  const [cmp, setCmp] = useState<CmpState>({ dir: "CE", risk: 15000, hold: "half", mode: "lot" });
  // phone: the costs and assumptions and the notes about the feed are behind a tap
  const [costsOpen, setCostsOpen] = useState(false);
  // on a phone the market and cost fields are behind one line that says what they hold, so the first screen shows the results; a wide screen shows them all
  const [inputsOpen, setInputsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [ctx, setCtx] = useState<CtxInputs>({ bond: 6.5 });

  // Chain prices only describe the market the feed saw, so they're dropped once the user overrides it.
  const usingChain = !!live && live.source !== "simulated" && !manual;
  const quote = useMemo(
    () => (usingChain && market ? quoteFromSnapshot(live, { r: market.r / 100, q: market.q / 100, dte: market.dte }) : undefined),
    [usingChain, live, market]
  );

  // What the options say about their own forward, when it is outside what the carry band allows: measured numbers, no cause
  const fwdNote = useMemo(() => (usingChain && live && market ? snapshotForward(live, market.r / 100, market.q / 100, market.dte)?.note ?? null : null), [usingChain, live, market]);

  const P = useMemo(() => (market ? prepareLegs(legs, market, quote) : []), [legs, market, quote]);
  const ok = !!market && P.length > 0 && market.spot > 0 && market.dte > 0 && market.iv > 0 && market.lot > 0;
  const st = useMemo(() => (ok && market ? computeStatic(P, market) : null), [ok, P, market]);
  const cmpState = useMemo<CmpState>(() => ({ ...cmp, dir: cmpSide ?? tradeSide(legs) }), [cmp, cmpSide, legs]);
  const comparison = useMemo(() => (ok && market ? compareStrikes(market, cmpState.dir, cmpState.risk, cmpState.hold, quote) : null), [ok, market, cmpState, quote]);

  // ---- handlers
  const changeUnderlying = () => {
    setExpiry(null);
    dispatch({ type: "reset" });
    setExitSpotRaw(null);
    setCmpSide(null);
    setLegsFor("");
    setPreset((p) => p || "lc");
  };
  const useLive = () => { dispatch({ type: "clearOverrides" }); setExitSpotRaw(null); };
  // "Update to live prices": a new snapshot now (typed values stay), and the exit goes back to the current spot.
  const updateLive = () => { dispatch({ type: "update", feed }); setExitSpotRaw(null); };
  // The Live / Frozen choice is kept for the session; going Live re-prices at once (the exit scenario you chose is left alone).
  const chooseMode = (mode: PriceMode) => { saveMode(mode); dispatch({ type: "setMode", mode, feed }); };

  // Before the first answer the badge says nothing about the source (no "Simulated feed" while loading); "Simulated feed" is only for an answer that really is simulated.
  const badgeKey: FnoSource | "manual" | "loading" | "unavailable" = manual ? "manual" : live ? live.source : loading || updating ? "loading" : "unavailable";
  const badge = BADGE[badgeKey];
  const name = info.name;
  const mk = useMarketStatus();
  // Why the prices aren't live, in plain words, using the exchange calendar when it has an answer.
  const delayedWhy = !mk
    ? "The exchange feed hasn’t updated in the last minute, so spot, VIX and option prices are the last values received."
    : mk.open
      ? "NSE is scheduled to be open, but its feed hasn’t updated in the last minute — it may have stalled. Spot, VIX and option prices are the last values received."
      : mk.kind === "holiday"
        ? `NSE is closed today (${mk.reason}), so spot, VIX and option prices are the last values from the previous session.`
        : mk.kind === "special"
          ? `${mk.label}. The exchange feed hasn’t updated in the last minute, so prices are the last values received.`
          : "The market is shut, so spot, VIX and option prices are the last values from the previous session.";

  return (
    <div className="mx-auto max-w-6xl space-y-3 max-md:-mx-3 max-md:-mt-3 max-md:space-y-0 max-md:bg-surface max-md:px-3 max-md:pt-3">
      {/* header */}
      <div className={card + " max-md:border-t-0 max-md:pt-0"}>
        <div className="mb-3 max-w-md" data-testid="fno-picker">
          <UnderlyingPicker onPick={changeUnderlying} />
        </div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-[17px] font-semibold text-slate-900 max-md:text-[15px]">F&amp;O Analyzer</h1>
            <p className="mt-0.5 text-[12px] text-slate-500 max-md:text-[11px]">Test an options or futures trade: what it can make or lose, where it breaks even, and what the charges do to it.</p>
            <p data-testid="fno-whatif" className="mt-1 text-[12px] text-slate-600 max-md:text-[11px]">
              This is a what-if tool: nothing here is traded. A spread’s sold leg is a short option, and the paper account cannot hold one (there is no short selling), so the sold leg of a spread cannot be paper traded.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span data-testid="fno-badge" className={"flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold " + badge.cls}>
              <span className={"h-1.5 w-1.5 rounded-full " + badge.dot} />
              {badge.text}
            </span>
            {manual && (
              <button type="button" onClick={useLive} className="rounded-md border border-slate-200 px-2.5 py-1 text-[11.5px] font-medium text-primary-600 hover:bg-primary-50">
                Use live values
              </button>
            )}
          </div>
        </div>
        {live && (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <div data-testid="price-mode" className="w-44">
              <Seg
                label="Price mode"
                value={fz.mode}
                onChange={chooseMode}
                options={[
                  { id: "live", text: "Live" },
                  { id: "frozen", text: "Frozen" },
                ]}
              />
            </div>
            <p data-testid="priced-at" className="text-[13px] font-semibold text-slate-800">
              {pricedAtText(live)}
            </p>
            {updating && <span data-testid="updating-prices" role="status" className="text-[12px] font-semibold text-amber-700">Updating prices...</span>}
            {fz.mode === "frozen" && feedAhead ? (
              <button
                type="button"
                data-testid="update-live"
                onClick={updateLive}
                className="min-h-[44px] rounded-md bg-primary px-3 text-[12.5px] font-semibold text-on-primary hover:bg-primary-hover md:min-h-0 md:py-1"
              >
                Update to live prices
              </button>
            ) : (
              <span className="text-[11.5px] text-slate-500">
                {fz.mode === "live"
                  ? "Everything re-prices together with each feed update."
                  : "Frozen: prices stay put until you change the trade or update."}
              </span>
            )}
          </div>
        )}
        {live && (
          <button type="button" data-fold="About these prices" aria-expanded={aboutOpen} onClick={() => setAboutOpen((v) => !v)} className="mt-1 hidden min-h-[32px] items-center gap-1 text-[12px] font-medium text-primary-700 max-md:flex">
            About these prices
            <span aria-hidden className={"inline-block transition-transform " + (aboutOpen ? "rotate-180" : "")}>⌄</span>
          </button>
        )}
        {live && (
          <p className={"mt-2 text-[11px] text-slate-500 " + (aboutOpen ? "" : "max-md:hidden")}>
            {live.source === "simulated"
              ? "Upstox isn’t answering, so every number here is generated — treat it as a demonstration, not a market."
              : live.source === "delayed"
                ? delayedWhy
                : "The feed refreshes every 5 seconds while the market is open. In Live mode the whole analysis re-prices with it; in Frozen mode it stays put until you update it."}{" "}
            {live.source !== "simulated" && live.feedAsOf && (
              <>Exchange’s last update: {new Date(live.feedAsOf).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}.</>
            )}
            {feedLost && <b className="ml-1 text-rose-500">The feed stopped answering — these are the last values received.</b>}
          </p>
        )}
      </div>

      {!market || !live ? (
        <div className="h-[320px] animate-pulse rounded-xl bg-slate-50" aria-busy="true">
          {updating ? <p data-testid="updating-prices" role="status" className="p-6 text-[12.5px] text-slate-500">Updating prices...</p> : loading ? <p data-testid="loading-prices" role="status" className="p-6 text-[12.5px] text-slate-500">Loading prices...</p> : <p className="p-6 text-[12.5px] text-slate-500">Couldn’t load market data.</p>}
        </div>
      ) : (
        <>
          {/* market + costs */}
          <section aria-label="Market" className={card}>
            <button type="button" data-testid="fno-inputs-toggle" aria-expanded={inputsOpen} onClick={() => setInputsOpen((v) => !v)} className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left md:hidden">
              <span className="min-w-0">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Your inputs</span>
                <span data-testid="fno-inputs-summary" className="block truncate text-[13px] font-medium text-slate-900">
                  {name} · {fmtIsoDate(live.expiry)} · {Math.round(market.spot * 100) / 100}
                </span>
              </span>
              <span aria-hidden className={"inline-block shrink-0 text-[12px] text-slate-500 transition-transform " + (inputsOpen ? "rotate-180" : "")}>⌄</span>
            </button>
            <div data-testid="fno-inputs" className={inputsOpen ? "max-md:mt-2" : "max-md:hidden"}>
            <div className="grid grid-cols-2 gap-3 max-md:flex max-md:flex-col max-md:gap-0 md:grid-cols-4">
              <div className={row}>
                <label htmlFor="fno-exp" className={rowLabel}>Expiry</label>
                <select
                  id="fno-exp"
                  value={live.expiry}
                  onChange={(e) => { setExpiry(e.target.value); setOv({ dte: undefined }); }}
                  className={inputCls + " font-sans" + rowControl}
                >
                  {live.expiries.map((e) => <option key={e} value={e}>{fmtIsoDate(e)}</option>)}
                </select>
              </div>
              <Num id="fno-spot" label={`${name} price`} value={market.spot} onChange={(v) => setOv({ spot: v })} min={0} hint={ov.spot != null ? "typed by you" : "from the feed"} />
              <Num id="fno-dte" label="Days to expiry" value={market.dte} onChange={(v) => setOv({ dte: v })} min={0} hint={ov.dte != null ? "typed by you" : live.source === "delayed" ? "from the feed’s last update to 15:30 IST on expiry day" : "to 15:30 IST on expiry day"} />
              <Num id="fno-iv" label={info.kind === "index" ? "VIX" : "Volatility (ATM IV)"} value={market.iv} onChange={(v) => setOv({ iv: v })} min={0} hint={ov.iv != null ? "typed by you" : info.kind === "index" ? "India VIX" : "at-the-money implied volatility"} />
              {/* the exit style, then (phone) the costs and assumptions behind a tap; a wide screen shows every field in one grid, in the order below */}
              <div className="hidden max-md:order-2 max-md:block">
                <button type="button" data-fold="Costs and assumptions" aria-expanded={costsOpen} onClick={() => setCostsOpen((v) => !v)} className="flex min-h-[32px] w-full items-center justify-between py-1 text-left text-[12px] font-medium text-primary-700">
                  Lot size, strike gap, charges, rates
                  <span aria-hidden className={"inline-block transition-transform " + (costsOpen ? "rotate-180" : "")}>⌄</span>
                </button>
              </div>
              <div className={"md:contents max-md:order-3 " + (costsOpen ? "" : "max-md:hidden")}>
              <Num id="fno-lot" label="Lot size" value={market.lot} onChange={(v) => setOv({ lot: v })} min={1} hint={ov.lot != null ? "typed by you" : "from the exchange contract list"} />
              <Num id="fno-step" label="Strike gap" value={market.step} onChange={(v) => setOv({ step: v })} min={0} />
              <Num id="fno-brok" label="Brokerage per order (₹)" value={costs.brokerage} onChange={(v) => setCosts((c) => ({ ...c, brokerage: Math.max(0, v) }))} min={0} />
              <div className={row}>
                <label htmlFor="fno-slab" className={rowLabel}>Income-tax slab</label>
                <select id="fno-slab" value={String(costs.slab)} onChange={(e) => setCosts((c) => ({ ...c, slab: Number(e.target.value) }))} className={inputCls + " font-sans" + rowControl}>
                  {[0, 5, 10, 15, 20, 25, 30].map((s) => <option key={s} value={s}>{s}%</option>)}
                </select>
              </div>
              <Num id="fno-r" label="Risk-free rate (%)" value={costs.r} onChange={(v) => setCosts((c) => ({ ...c, r: v }))} hint="What a safe government bond pays a year; used to price options." />
              <Num id="fno-q" label="Dividend yield (%)" value={costs.q} onChange={(v) => setCosts((c) => ({ ...c, q: v }))} hint="Dividends the index pays out in a year, as a share of its price." />
              </div>
              <div className="max-md:order-1 max-md:flex max-md:items-center max-md:justify-between max-md:gap-3 max-md:border-b max-md:border-slate-100 max-md:py-1">
                <span className="text-[11px] text-slate-500">If you hold to expiry</span>
                <div className="mt-0.5 max-md:mt-0">
                  <Seg label="Exit style" value={exitStyle} onChange={setExitStyle} options={[{ id: "square", text: "Square off" }, { id: "expire", text: "Hold to expiry" }]} />
                </div>
              </div>
            </div>
            {note && (
              <p role="note" data-testid="spot-note" className="mt-3 text-[12px] leading-snug text-slate-600">
                {spotNoteText(note)}
              </p>
            )}
            {fwdNote && (
              <p role="note" data-testid="fwd-note" className="mt-3 text-[12px] leading-snug text-slate-600">
                {fwdNote} Option prices are read against that forward.
              </p>
            )}
            {expiresToday(live.expiry, new Date(live.feedAsOf ?? live.asOf)) && (
              <p role="note" className="mt-3 rounded-lg border-l-2 border-amber-400 bg-amber-50 px-3 py-2 text-[12px] leading-snug text-amber-800 max-md:mt-2 max-md:rounded-none max-md:bg-transparent max-md:px-2 max-md:py-0">
                This expiry is today ({fmtIsoDate(live.expiry)}, 15:30 IST). Prices move very fast on expiry day and almost no time value is left; the next expiry is in the list above.
              </p>
            )}
            <p className="mt-3 text-[11px] text-slate-500">
              Every field is editable — type your broker’s numbers over the feed and the badge turns to Manual.
              {live.pcr != null && <> Put-call ratio (OI) {live.pcr.toFixed(2)}.</>}
            </p>
            </div>
          </section>

          {/* strategy */}
          <section aria-label="Your trade" className={card}>
            <h2 className="font-display text-[14px] font-semibold text-slate-900 max-md:text-[13px]">Your trade</h2>
            <div className="mt-2 flex flex-wrap gap-1.5 max-md:flex-nowrap max-md:overflow-x-auto max-md:pb-1">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={preset === p.id}
                  onClick={() => { setPreset(p.id); setLegsFor(""); setCmpSide(null); dispatch({ type: "tradeEdit", feed }); setExitSpotRaw(null); }}
                  className={"shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-[12px] " + (preset === p.id ? "border-primary-600 bg-primary text-on-primary" : "border-slate-200 text-slate-600 hover:border-primary-300")}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="mt-3 space-y-2 max-md:mt-2 max-md:space-y-0">
              {legs.length === 0 && <p className="py-3 text-center text-[12px] text-slate-500">No legs yet. Pick a strategy above or add a leg.</p>}
              {legs.map((L) => {
                const pl = P.find((x) => x.id === L.id);
                const fut = L.type === "FUT";
                const upd = (patch: Partial<LegInput>) => editLegs((ls) => ls.map((x) => (x.id === L.id ? { ...x, ...patch } : x)));
                return (
                  <div key={L.id} className="rounded-lg border border-slate-200 p-3 max-md:rounded-none max-md:border-0 max-md:border-t max-md:border-slate-100 max-md:px-0 max-md:py-2.5">
                    <div className="grid grid-cols-2 items-end gap-2 max-md:grid-cols-6 md:grid-cols-[auto_1fr_1fr_1fr_1.2fr_auto]">
                      <div className="max-md:col-span-2">
                        <Seg label="Action" value={L.side} onChange={(side) => upd({ side })} options={[{ id: "B", text: "Buy", tone: "bg-up-500" }, { id: "S", text: "Sell", tone: "bg-down-500" }]} />
                      </div>
                      <div className="max-md:col-span-2">
                        <label className="text-[11px] text-slate-500">Type</label>
                        <select
                          value={L.type}
                          onChange={(e) => { const type = e.target.value as LegType; upd({ type, strike: type !== "FUT" && !(L.strike > 0) ? atmStrike(market.spot, market.step) : L.strike, price: null }); }}
                          className={inputCls + " font-sans"}
                        >
                          <option value="CE">Call</option><option value="PE">Put</option><option value="FUT">Future</option>
                        </select>
                      </div>
                      <div className="max-md:col-span-2">
                        <label className="text-[11px] text-slate-500">Strike</label>
                        <input type="number" step="any" disabled={fut} placeholder={fut ? "Not needed" : ""} value={fut ? "" : L.strike} onChange={(e) => { const v = parseFloat(e.target.value); if (isFinite(v)) upd({ strike: v }); }} className={inputCls} />
                      </div>
                      <div className="max-md:col-span-2">
                        <label className="text-[11px] text-slate-500">Lots</label>
                        <input type="number" min={1} step={1} value={L.lots} onChange={(e) => { const v = parseFloat(e.target.value); if (isFinite(v) && v >= 1) upd({ lots: Math.round(v) }); }} className={inputCls} />
                      </div>
                      <div className="max-md:col-span-3">
                        <label className="text-[11px] text-slate-500">Entry price in ₹ (optional)</label>
                        <input
                          type="number" step="any" min={0}
                          placeholder={pl ? `${pl.priceSource === "chain" ? "Chain" : "Model"} ${nf(pl.entry, 2)}` : ""}
                          value={L.price ?? ""}
                          onChange={(e) => { const v = parseFloat(e.target.value); upd({ price: isFinite(v) && v > 0 ? v : null }); }}
                          className={inputCls}
                        />
                      </div>
                      <button type="button" aria-label="Remove this leg" onClick={() => editLegs((ls) => ls.filter((x) => x.id !== L.id))} className="h-8 rounded-md px-2 text-[18px] leading-none text-slate-300 hover:text-rose-500 max-md:col-span-1 max-md:justify-self-end">×</button>
                    </div>
                    {pl && (
                      <p className="mt-1.5 text-[11px] text-slate-500">
                        {pl.isOpt
                          ? `Priced from ${pl.priceSource === "chain" ? (pl.quoteBasis === "mid" ? "the middle of the live bid and ask" : "the live chain") : pl.priceSource === "typed" ? "your price" : "the model"} · volatility ${((pl.iv ?? 0) * 100).toFixed(1)}%${pl.ivNote === "implied" ? " (this strike’s own)" : ""} · model value ${nf(pl.model, 2)}${pl.lowConfidence ? ` · low confidence: ${pl.lowConfidence}` : ""}`
                          : "Futures price follows the index"}
                        {pl.priceSource === "typed" && (
                          <button type="button" onClick={() => upd({ price: null })} className="ml-2 text-primary-600 hover:underline">
                            Use {usingChain ? "chain" : "model"} price
                          </button>
                        )}
                      </p>
                    )}
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() => editLegs((ls) => [...ls, { id: nextId(ls), side: "B", type: "CE", strike: atmStrike(market.spot, market.step), lots: 1, price: null }])}
                className="rounded-md border border-dashed border-slate-300 px-3 py-1.5 text-[12px] font-medium text-slate-500 hover:border-primary-300 hover:text-primary-600 max-md:mt-1 max-md:border-0 max-md:px-0 max-md:text-primary-700"
              >
                + Add a leg
              </button>
            </div>
          </section>

          {ok && st ? (
            <Analysis
              P={P}
              market={market}
              st={st}
              name={name}
              exitSpotRaw={exitSpotRaw}
              setExitSpotRaw={setExitSpotRaw}
              days={days}
              setDays={setDays}
              dIV={dIV}
              setDIV={setDIV}
              resetExit={() => { setExitSpotRaw(null); setDays(0); setDIV(0); }}
            />
          ) : (
            <p className={card + " text-center text-[12.5px] text-slate-500"}>Add at least one leg, and check the price, days to expiry and volatility are above zero, to see the analysis.</p>
          )}

          {ok && comparison && (
            <StrikeCompare
              m={market}
              name={name}
              result={comparison}
              state={cmpState}
              onChange={(next) => { setCmp(next); if (next.dir !== cmpState.dir) setCmpSide(next.dir); }}
              usingChain={usingChain}
              onLoad={(K, lots) => { editLegs(() => [{ id: 1, side: "B", type: cmpState.dir, strike: K, lots, price: null }]); }}
            />
          )}

          <Context iv={market.iv} percentile={manual ? null : live.vixPercentile} vixPrev={live.vixPrevClose} vix={live.vix} ctx={ctx} setCtx={setCtx} indexPE={live.indexPE} />

          <footer className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-[11.5px] leading-relaxed text-slate-500 max-md:rounded-none max-md:border-0 max-md:border-t max-md:bg-transparent max-md:px-0 max-md:py-3">
            <p>
              These are model estimates for learning, not advice. Margin isn’t included, and Zestoxx does not place orders — check everything in
              your broker before you trade. Charges use rates verified on <b>{fmtIsoDate(RATES.verifiedOn)}</b> (STT, exchange fees, SEBI fee,
              stamp duty and GST change from time to time). The exchange holiday calendar ({calendarYearsText()}, NSE equity derivatives, including the
              Diwali Muhurat session) was verified on <b>{fmtIsoDate(CALENDAR.verifiedOn)}</b>; for dates outside {calendarYearsText()} only weekday hours are known.
            </p>
          </footer>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ the analysis --- */

function Analysis({
  P, market, st, name, exitSpotRaw, setExitSpotRaw, days, setDays, dIV, setDIV, resetExit,
}: {
  P: ReturnType<typeof prepareLegs>;
  market: Market;
  st: NonNullable<ReturnType<typeof computeStatic>>;
  name: string;
  exitSpotRaw: number | null;
  setExitSpotRaw: (v: number) => void;
  days: number;
  setDays: (v: number) => void;
  dIV: number;
  setDIV: (v: number) => void;
  resetExit: () => void;
}) {
  const m = market;
  const { lo, hi } = chartRange(P, m);
  // The exit starts at the current spot. A marker left outside the chart (the legs or the market changed under it) is
  // dropped rather than pinned to an edge.
  const exitSpot = exitSpotRaw != null && exitSpotRaw >= m.spot * 0.5 && exitSpotRaw <= m.spot * 1.5 ? exitSpotRaw : m.spot;
  const d = m.exitStyle === "expire" ? m.dte : clamp(days, 0, m.dte);
  const sc = useMemo(() => evaluate(P, m, exitSpot, d, dIV, m.exitStyle), [P, m, exitSpot, d, dIV]);
  const gk = useMemo(() => greeksNow(P, m), [P, m]);
  const lines = useMemo(() => explain(P, m, st, sc, gk, name, d), [P, m, st, sc, gk, name, d]);
  const heat = useMemo(() => profitGrid(P, m, dIV), [P, m, dIV]);
  const ex = useMemo(() => computeExtremes(P, m, st), [P, m, st]);

  // a slider: the label on the left and its value on the right of one line, the track under both (phone)
  const slider = "max-md:grid max-md:grid-cols-[1fr_auto] max-md:items-baseline max-md:gap-x-3";
  const sliderLabel = "text-[11px] text-slate-500 max-md:col-start-1 max-md:row-start-1";
  const sliderInput = " max-md:col-span-2 max-md:row-start-2";
  const sliderValue = " max-md:col-start-2 max-md:row-start-1";
  const be = st.beNet.length ? st.beNet.map((x) => nf(x)).join(" / ") : "None in range";
  const n = gk.net;
  const kind = (k: string) => (k === "warn" ? "border-amber-400" : k === "bad" ? "border-rose-400" : k === "good" ? "border-emerald-400" : "border-slate-200");
  const keep = (label: string, v: number, text: string, strong = false) => (
    <tr className={"border-t border-slate-100 " + (strong ? "bg-slate-50 font-semibold max-md:border-slate-300 max-md:bg-transparent" : "")}>
      <td className="px-3 py-1.5 text-[12.5px] text-slate-600 max-md:px-0 max-md:py-0.5">{label}</td>
      <td className={"px-3 py-1.5 text-right font-mono text-[12.5px] max-md:px-0 max-md:py-0.5 " + TONE_CLASS[tone(v)]}>{text}</td>
    </tr>
  );

  return (
    <>
      <section aria-label="Result" className="grid grid-cols-2 gap-2 max-md:gap-x-4 max-md:gap-y-0 md:grid-cols-4">
        {ex.best.open.length ? <OpenStat k="Best case" kind="best" view={ex.best} cls="text-emerald-600" /> : <Stat k="Best case" v={rs(ex.best.cap)} s="at expiry, after charges" cls="text-emerald-600" />}
        {ex.worst.open.length ? <OpenStat k="Worst case" kind="worst" view={ex.worst} cls="text-rose-500" /> : <Stat k="Worst case" v={rs(ex.worst.cap)} s="at expiry, after charges" cls="text-rose-500" />}
        <Stat k="Breakeven" v={be} s={st.beNet.length ? `${st.beNet.map((x) => pct((x / m.spot - 1) * 100)).join(" / ")} from spot` : ""} />
        <Stat k="Chance of profit" v={`${Math.round(st.pop * 100)}%`} s="model estimate" />
      </section>

      <div className="grid grid-cols-1 gap-3 max-md:gap-0 lg:grid-cols-[3fr_2fr]">
        <section aria-label="Profit and loss chart" className={card + " min-w-0"}>
          <h2 className="font-display text-[14px] font-semibold text-slate-900 max-md:text-[13px]">Profit or loss at different index levels</h2>
          <PayoffChart P={P} m={m} st={st} sc={sc} exitSpot={exitSpot} days={d} dIV={dIV} onPick={setExitSpotRaw} />
          <div className="mt-3 grid gap-3 max-md:mt-1 max-md:gap-1 sm:grid-cols-3">
            <div className={slider}>
              <label htmlFor="fno-exs" className={sliderLabel}>{name} at exit</label>
              <input id="fno-exs" type="range" min={lo} max={hi} step={Math.max(0.05, m.step / 10)} value={clamp(exitSpot, lo, hi)} onChange={(e) => setExitSpotRaw(parseFloat(e.target.value))} className={"w-full accent-primary-600" + sliderInput} />
              <div className={"font-mono text-[11.5px] text-slate-600" + sliderValue}>{nf(exitSpot, 2)} ({pct((exitSpot / m.spot - 1) * 100)})</div>
            </div>
            <div className={slider}>
              <label htmlFor="fno-days" className={sliderLabel}>Days held</label>
              <input id="fno-days" type="range" min={0} max={m.dte} step={m.dte <= 5 ? 0.25 : 1} disabled={m.exitStyle === "expire"} value={d} onChange={(e) => setDays(parseFloat(e.target.value))} className={"w-full accent-primary-600" + sliderInput} />
              <div className={"font-mono text-[11.5px] text-slate-600" + sliderValue}>
                {m.exitStyle === "expire" ? "Held to expiry" : d >= m.dte - 1e-9 ? "At expiry" : `${nf(d, d % 1 ? 2 : 0)} of ${nf(m.dte, m.dte % 1 ? 1 : 0)} days`}
              </div>
            </div>
            <div className={slider}>
              <label htmlFor="fno-div" className={sliderLabel}>Volatility change</label>
              <input id="fno-div" type="range" min={-10} max={10} step={0.5} value={dIV} onChange={(e) => setDIV(parseFloat(e.target.value))} className={"w-full accent-primary-600" + sliderInput} />
              <div className={"font-mono text-[11.5px] text-slate-600" + sliderValue}>{(m.iv + dIV).toFixed(1)} ({dIV >= 0 ? "+" : "−"}{Math.abs(dIV).toFixed(1)})</div>
            </div>
          </div>
          <button type="button" onClick={resetExit} className="mt-2 text-[11.5px] font-medium text-primary-600 hover:underline">Reset exit</button>
        </section>

        <section aria-label="What you keep" className={card + " min-w-0"}>
          <h2 className="font-display text-[14px] font-semibold text-slate-900 max-md:text-[13px]">What you keep</h2>
          <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-[12.5px] leading-snug text-slate-700">
            <span>
              <b>Exit scenario:</b> {name} at {nf(exitSpot, 2)} ({pct((exitSpot / m.spot - 1) * 100)}), {m.exitStyle === "expire" ? "held to expiry" : d >= m.dte - 1e-9 ? "squared off at expiry" : `squared off after ${nf(d, d % 1 ? 2 : 0)} day${d === 1 ? "" : "s"}`}
              {dIV ? `, volatility ${dIV > 0 ? "up " : "down "}${Math.abs(dIV)} ${pointWord(dIV)}` : ", volatility unchanged"}.
            </span>
            <button type="button" onClick={resetExit} className="min-h-[44px] text-[12px] font-medium text-primary-600 hover:underline md:min-h-0">Reset exit</button>
          </p>
          <table className="mt-2 w-full">
            <tbody>
              {keep("Profit or loss on the trade", sc.gross, rsS(sc.gross))}
              {keep(`Brokerage (${sc.orders} order${sc.orders === 1 ? "" : "s"})`, -sc.brokerage, rsS(-sc.brokerage))}
              {keep(`STT${sc.sttEx > 0 ? " (includes exercise STT)" : ""}`, -sc.stt, rsS(-sc.stt))}
              {keep("Exchange charges", -sc.txn, rsS(-sc.txn))}
              {keep("SEBI fee", -sc.sebi, rsS(-sc.sebi, 2))}
              {keep("Stamp duty", -sc.stamp, rsS(-sc.stamp))}
              {keep("GST on brokerage and fees", -sc.gst, rsS(-sc.gst))}
              {keep("Result after charges", sc.pre, rsS(sc.pre), true)}
              {keep(`Estimated income tax (${nf(m.slab * 1.04, 1)}%)`, -sc.tax, rsS(-sc.tax))}
              {keep("Reaches your pocket", sc.net, rsS(sc.net), true)}
            </tbody>
          </table>
        </section>
      </div>

      <PremiumFold P={P} m={m} st={st} card={card} />

      <section aria-label="In plain words" className={card}>
        <h2 className="font-display text-[14px] font-semibold text-slate-900 max-md:text-[13px]">In plain words</h2>
        <ul className="mt-2 space-y-2 max-md:space-y-1">
          {lines.map((l, i) => (
            <li key={i} className={"rounded-lg border-l-2 bg-slate-50 px-3 py-2 text-[12.5px] leading-relaxed text-slate-700 max-md:rounded-none max-md:bg-transparent max-md:px-2 max-md:py-1 max-md:leading-snug " + kind(l.kind)} dangerouslySetInnerHTML={{ __html: l.html }} />
          ))}
        </ul>
      </section>

      <RiskRewardSection legs={P} className={card + " min-w-0"} />

      <div className="grid grid-cols-1 gap-3 max-md:gap-0 lg:grid-cols-2">
        <Fold label="Greeks" title="How the position behaves" className={card + " min-w-0"}>
          <table className="no-sticky-col mt-2 w-full text-[12.5px]">
            <thead>
              <tr className="text-left text-[11px] text-slate-500">
                <th className="py-1 font-medium">Measure</th>
                <th className="py-1 text-right font-medium">Your position</th>
                <th className="hidden py-1 pl-3 font-medium md:table-cell">In plain terms</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ["Delta", nf(n.delta, 1), TONE_CLASS[tone(n.delta)], `${rsS(n.delta)} for each 1 point the index rises`],
                  ["Gamma", gammaStr(n.gamma), "", `Delta changes by ${gammaStr(Math.abs(n.gamma))} per point. ${n.gamma >= 0 ? "Gains speed up, losses slow down." : "Losses speed up, gains slow down."}`],
                  ["Theta", rsS(n.theta), TONE_CLASS[tone(n.theta)], n.theta < 0 ? "You lose this each day from time passing" : "You earn this each day from time passing"],
                  ["Vega", rsS(n.vega), TONE_CLASS[tone(n.vega)], "For each 1 point rise in volatility"],
                ] as const
              ).map(([name, value, cls, text]) => (
                <tr key={name} className="border-t border-slate-100 align-top">
                  <td className="py-1.5 pr-2">
                    {name}
                    <span className="mt-0.5 block text-[12px] leading-snug text-slate-500 md:hidden">{text}</span>
                  </td>
                  <td className={"whitespace-nowrap py-1.5 text-right font-mono " + cls}>{value}</td>
                  <td className="hidden py-1.5 pl-3 text-slate-500 md:table-cell">{text}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <LegGreeks rows={gk.rows} net={n} />
        </Fold>

        <Fold label="Profit grid" title="Profit or loss by index move and day" className={card + " min-w-0"}>
          <p className="mt-0.5 text-[11px] text-slate-500">After charges, before tax.</p>
          <div className="mt-2 overflow-x-auto">
            <table className="no-sticky-col w-full border-collapse text-[12px] md:min-w-[380px]">
              <thead>
                <tr className="text-[11px] text-slate-500">
                  <th className="px-1 py-1 text-left font-medium md:px-2">Move</th>
                  {heat.cols.map((c) => <th key={c} className="px-1 py-1 text-right font-medium md:px-2">{c === 0 ? "Today" : c >= m.dte - 1e-9 ? "Expiry" : `D${nf(c, c % 1 ? 1 : 0)}`}</th>)}
                </tr>
              </thead>
              <tbody>
                {heat.moves.map((mv, ri) => (
                  <tr key={mv} className="border-t border-slate-100">
                    <td className="px-1 py-1 text-[12px] text-slate-600 md:px-2">{mv === 0 ? "0%" : pct(mv, 1)}<span className="block text-[12px] text-slate-500">{nf(m.spot * (1 + mv / 100))}</span></td>
                    {heat.cells[ri].map((v, ci) => {
                      const a = 0.08 + 0.5 * Math.min(1, Math.abs(v) / heat.mx);
                      return <td key={ci} className="px-1 py-1 text-right font-mono md:px-2" style={{ background: v >= 0 ? `rgb(var(--cell-up) / ${a.toFixed(2)})` : `rgb(var(--cell-down) / ${a.toFixed(2)})` }}>{compact(v)}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Fold>
      </div>
    </>
  );
}

/* ----------------------------------------------------------------- context --- */

/** What the user has typed in the valuation panel: the P/E and long-run P/E only when typed over NSE's figures; the bond yield is always theirs. */
type CtxInputs = { pe?: number; peAvg?: number; bond: number };

function Context({
  iv, percentile, vix, vixPrev, ctx, setCtx, indexPE,
}: {
  iv: number;
  percentile: number | null;
  vix: number | null;
  vixPrev: number | null;
  ctx: CtxInputs;
  setCtx: (c: CtxInputs) => void;
  /** NSE's stored P/E for this index, from the same snapshot as everything else on the page */
  indexPE: IndexPE | null | undefined;
}) {
  const band = iv < 12 ? "very low" : iv < 15 ? "low" : iv < 20 ? "normal" : iv < 25 ? "elevated" : "high";
  const txt = {
    "very low": "Options are cheap, so buyers pay little for time, but moves are usually small too.",
    low: "Premiums are on the lighter side. Sudden jumps in VIX can lift option prices quickly.",
    normal: "Premiums are in a typical range. Buyers need a real move to beat time decay; sellers collect a fair premium.",
    elevated: "Options are expensive. Buyers face “IV crush” if the VIX falls back; sellers earn more but carry bigger swings.",
    high: "Fear is priced in. Premiums are rich, moves are large, and a falling VIX can hurt buyers badly even when they are right on direction.",
  }[band];
  const val = resolveValuation(indexPE, ctx);
  const pe = val.pe.value;
  const peAvg = val.peAvg.value;
  const bond = ctx.bond;
  const ey = pe > 0 ? 100 / pe : 0;
  const spread = ey - bond;
  const vs = pe > 0 && peAvg > 0 ? (pe / peAvg - 1) * 100 : 0;
  const lbl = vs > 10 ? "richer than its long-run average" : vs < -10 ? "cheaper than its long-run average" : "close to its long-run average";
  const field = "mt-0.5 w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-[13px] outline-none focus:border-primary-400";
  const setNum = (k: "pe" | "peAvg" | "bond") => (e: React.ChangeEvent<HTMLInputElement>) => { const v = parseFloat(e.target.value); if (isFinite(v)) setCtx({ ...ctx, [k]: v }); };
  const badge = (v: { source: string; label: string }) => (
    <span data-testid="pe-source" className={"mt-0.5 block text-[12px] " + (v.source === "nse" ? "text-emerald-700" : "text-amber-700")}>{v.label}</span>
  );
  // you typed over a figure that NSE could have supplied: offer the way back
  const typedOverNse = (ctx.pe != null || ctx.peAvg != null) && !whyManual(indexPE);

  return (
    <div className="grid grid-cols-1 gap-3 max-md:gap-0 md:grid-cols-2">
      <section aria-label="Volatility context" className={card}>
        <h2 className="font-display text-[14px] font-semibold text-slate-900 max-md:text-[13px]">Is volatility high or low?</h2>
        <p className="mt-2 text-[12.5px] leading-relaxed text-slate-600">
          <b>Volatility {iv.toFixed(2)} is {band}.</b> {txt}
        </p>
        {vix != null && (
          <p className="mt-2 text-[12.5px] leading-relaxed text-slate-600">
            India VIX is <b>{vix.toFixed(2)}</b>
            {vixPrev != null && <> ({vix >= vixPrev ? "up" : "down"} from {vixPrev.toFixed(2)} at the last close)</>}
            {percentile != null && <>, higher than about <b>{Math.round(percentile)}%</b> of the past year’s closes</>}.
          </p>
        )}
      </section>
      <section aria-label="Valuation context" className={card}>
        <h2 className="font-display text-[14px] font-semibold text-slate-900 max-md:text-[13px]">Is the market cheap or expensive?</h2>
        <div className="mt-2 grid grid-cols-3 gap-2">
          <div><label className="block min-h-[2.6em] text-[11px] text-slate-500 md:min-h-0" htmlFor="ctx-pe">Index PE</label><input id="ctx-pe" type="number" step="any" value={Number(val.pe.value.toFixed(2))} onChange={setNum("pe")} className={field} />{badge(val.pe)}</div>
          <div><label className="block min-h-[2.6em] text-[11px] text-slate-500 md:min-h-0" htmlFor="ctx-avg">Long-run avg PE</label><input id="ctx-avg" type="number" step="any" value={Number(val.peAvg.value.toFixed(2))} onChange={setNum("peAvg")} className={field} />{badge(val.peAvg)}</div>
          <div><label className="block min-h-[2.6em] text-[11px] text-slate-500 md:min-h-0" htmlFor="ctx-bond">10-year bond yield %</label><input id="ctx-bond" type="number" step="any" value={ctx.bond} onChange={setNum("bond")} className={field} /><span className="mt-0.5 block text-[12px] text-slate-500">Editable</span></div>
        </div>
        {pe > 0 && peAvg > 0 && (
          <p className="mt-3 text-[12.5px] leading-relaxed text-slate-600">
            A PE of <b>{pe.toFixed(1)}</b> is <b>{Math.abs(vs).toFixed(0)}% {vs >= 0 ? "above" : "below"}</b> the long-run level, so it looks <b>{lbl}</b>. Earnings yield is{" "}
            <b>{ey.toFixed(2)}%</b> against a {bond.toFixed(2)}% bond, a gap of <b className={spread >= 0 ? "text-emerald-600" : "text-rose-500"}>{spread >= 0 ? "+" : "−"}{Math.abs(spread).toFixed(2)} points</b>.
            Valuation moves over months and years, so it says little about a weekly expiry.
          </p>
        )}
        <p data-testid="pe-detail" className="mt-2 text-[12px] leading-snug text-slate-600">
          {val.pe.detail}{" "}
          {/* when both are Manual for the same reason, say it once */}
          {val.peAvg.source !== "typed" && !(val.pe.source === "manual" && val.peAvg.source === "manual" && whyManual(indexPE)) && val.peAvg.detail}
        </p>
        {typedOverNse && (
          <button type="button" onClick={() => setCtx({ bond: ctx.bond })} className="mt-1 min-h-[44px] text-[12px] font-medium text-primary-600 hover:underline md:min-h-0">
            Use NSE’s figures again
          </button>
        )}
      </section>
    </div>
  );
}
