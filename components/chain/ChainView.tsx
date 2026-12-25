"use client";

import React, { useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Info } from "lucide-react";
import LearnMore from "@/components/LearnMore";
import { useMarketStatus } from "@/lib/useMarketStatus";
import { useScreenMode } from "@/lib/useScreenMode";
import { BUILDUP_META, chainStats, type OptionChain } from "@/lib/options";
import { TOP_ORDER, anyBuildup, buildupMarkClass, buildupNote, topPerCategory, type TopPerCategory } from "@/lib/chain-buildup";
import { COL_META, DEFAULT_COLS, TAB_COLS, availableCols, hasGreeks, oiShare, shownCols, signed, windowRows, type ChainTab, type ChangeMode, type ColId } from "@/lib/chain-view";
import { fmtOi, fmtOiChange } from "@/lib/helpers";
import { chainSourceTag } from "@/lib/chain-source";
import { LEVELS_NOTE, NO_LEVEL_REASON, daysToExpiryAt, distanceText, levelsLine as levelsLineText, oiLevels, windowText, type OiLevelRead, type OiSide } from "@/lib/oi-levels";
import { useIvRankAnswer, type IvPercentile } from "@/lib/useIvRank";
import { NO_IMPLIED_MOVE, SIMULATED_NO_FIGURE, impliedMove, impliedMoveBasis, impliedMoveFigure } from "@/lib/implied-move";
import { ivRankView } from "@/lib/iv-rank-text";
import { fmtIsoDate } from "@/lib/helpers";
import { unavailableNote } from "@/lib/closed-notes";
import PhoneChainTable, { type ChainTableHandle } from "./PhoneChainTable";
import StrikeSheet from "./StrikeSheet";

interface Prefs {
  tab: ChainTab;
  cols: Partial<Record<ChainTab, ColId[]>>;
  mode: ChangeMode;
}
const PREFS_KEY = "zx-chain-prefs";
const DEFAULT_PREFS: Prefs = { tab: "oi", cols: {}, mode: "abs" };

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null") as Partial<Prefs> | null;
    if (!p) return DEFAULT_PREFS;
    const known = new Set<string>([...TAB_COLS.oi, ...TAB_COLS.greeks]);
    const clean = (a: unknown): ColId[] | undefined => (Array.isArray(a) ? (a.filter((c) => typeof c === "string" && known.has(c)) as ColId[]) : undefined);
    return { tab: p.tab === "greeks" ? "greeks" : p.tab === "buildup" ? "buildup" : "oi", mode: p.mode === "pct" ? "pct" : "abs", cols: { oi: clean(p.cols?.oi), greeks: clean(p.cols?.greeks) } };
  } catch {
    return DEFAULT_PREFS;
  }
}

/** the text buttons at the right of the controls row: no boxes, a 36px row whose tap area is still 44px */
const tool = "flex h-9 shrink-0 items-center whitespace-nowrap px-2 text-[13px] font-medium text-slate-700 max-[340px]:px-1 ";

/**
 * The chain itself, for a phone: a controls row (the OI / Greeks switch, Columns, the kind of change, and Spot), the Summary and Levels lines,
 * which are one line each until tapped, and the table, which takes the rest of the height. It is the same on the Options screen and in the index
 * chart's Option Chain tab. A tap on a Call or Put cell is `onPick`.
 */
export default function ChainView({ chain, price, change, pct, onPick, top }: { /** the screen's header row; sideways the controls share its line */ top?: React.ReactNode; chain: OptionChain | null; price: number; change: number | null; pct: number | null; onPick: (strike: number, type: "CE" | "PE") => void }) {
  const open = useMarketStatus()?.open ?? null;
  // sideways there is little height: Summary and Levels share one line
  const landscape = useScreenMode() === "landscape";
  // this view only mounts in the browser (the server renders the wide layout), so this device's choice can be read straight away
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const save = (next: Prefs) => {
    setPrefs(next);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      /* private window: the choice lasts until the page is closed */
    }
  };
  const [picking, setPicking] = useState(false);
  // Summary and Levels are closed on every visit: opening one lasts until the screen is left, and is not kept on this device
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [levelsOpen, setLevelsOpen] = useState(false);
  const table = useRef<ChainTableHandle | null>(null);
  // Buildup: the strike whose sheet is open (a tap on a row), and the legend's "?"
  const [strikeOpen, setStrikeOpen] = useState<number | null>(null);
  const [legendOpen, setLegendOpen] = useState(false);

  const greeks = chain ? hasGreeks(chain) : false;
  const tab: ChainTab = prefs.tab === "greeks" && greeks ? "greeks" : prefs.tab === "buildup" ? "buildup" : "oi";
  const have = useMemo(() => (chain ? availableCols(chain.rows) : new Set<ColId>()), [chain]);
  const cols = shownCols(tab, prefs.cols[tab], have);
  const stats = useMemo(() => (chain ? chainStats(chain.rows, chain.spot) : null), [chain]);
  // the buildup of the strikes the table shows: the tags, and the largest OI change per category on each side
  const shownRows = useMemo(() => (chain ? windowRows(chain.rows, stats?.atmStrike) : []), [chain, stats]);
  const tops = useMemo(() => ({ call: topPerCategory(shownRows, "call"), put: topPerCategory(shownRows, "put") }), [shownRows]);
  const buildupAny = useMemo(() => anyBuildup(shownRows), [shownRows]);

  const toggleCol = (c: ColId) => {
    const now = new Set(shownCols(tab, prefs.cols[tab], have));
    if (now.has(c)) now.delete(c);
    else now.add(c);
    // never an empty table side: the default comes back if everything is switched off
    const next = TAB_COLS[tab].filter((x) => now.has(x));
    save({ ...prefs, cols: { ...prefs.cols, [tab]: next.length ? next : DEFAULT_COLS[tab] } });
  };

  // one small tag says where the numbers come from, and the longer reason is its title
  const atmLegs = chain && stats ? chain.rows.find((r) => r.strike === stats.atmStrike) : null;
  const tag = chain ? chainSourceTag(chain.source, open, atmLegs) : null;
  // the strikes with the most open interest, each side of the spot, within the usual range (lib/oi-levels.ts); read at the moment the chain was opened
  const [readAt] = useState(() => Date.now());
  const levels = useMemo(() => (chain && stats ? oiLevels(chain.rows, chain.spot, stats.atmIv, daysToExpiryAt(chain.expiry, readAt)) : null), [chain, stats, readAt]);

  const split = chain ? oiShare(chain.rows) : null;
  const splitText = split ? `Open interest: calls ${Math.round(split.call * 100)}%, puts ${Math.round(split.put * 100)}%` : "";
  // the closed Summary line: who holds the open interest, and the VIX (PCR, Max Pain and ATM IV are in the bar at the bottom)
  const oneLine = stats && chain ? `${split ? `OI calls ${Math.round(split.call * 100)}% · puts ${Math.round(split.put * 100)}% · ` : ""}VIX ${chain.vix != null ? chain.vix.toFixed(2) : "--"}` : "";
  // the opened Summary scrolls inside itself: up to 48% of the screen, and up to 34% when Levels is open too (upright), so the bar at the bottom stays on screen
  const levelsLine = levels ? levelsLineText(levels) : "";
  // the IV percentile, from the stored history: only when it is really there (20 days or more), never for a simulated chain
  const ivAnswer = useIvRankAnswer(chain?.underlying ?? null, !!chain && chain.source !== "simulated");
  const ivPct: IvPercentile | null = ivAnswer && ivAnswer.status === "ok" ? ivAnswer : null;
  // the implied move (the at-the-money straddle of the chosen expiry) and the IV rank: in the opened Summary, each with its basis
  const move = useMemo(() => (chain && chain.source !== "simulated" ? impliedMove(chain.rows, chain.spot) : null), [chain]);
  // a change in the chart's amounts or per cent matters only while a column of changes is showing
  const changeShown = tab === "oi" && (cols.includes("oiChg") || cols.includes("ltpChg"));
  const fold = "relative flex h-9 items-center gap-3 text-left";
  const chev = (open: boolean) => (open ? <ChevronUp size={16} aria-hidden className="shrink-0 text-chain-quiet" /> : <ChevronDown size={16} aria-hidden className="shrink-0 text-chain-quiet" />);
  // the small tag for where the numbers come from: in the line above the table, between "Calls" and "Puts" (sideways, with no such line, it is at the end of Levels)
  const tagClass = (t: NonNullable<typeof tag>) => "flex shrink-0 items-center gap-1.5 text-[11px] font-normal leading-[16px] " + (t.tone === "live" ? "text-chain-up" : t.tone === "warn" ? "text-amber-700" : "text-chain-quiet");
  const tagEl = tag && (
    <span data-testid="chain-tag" title={tag.why} aria-label={tag.why} className={tagClass(tag)}>
      <i aria-hidden className="block h-1.5 w-1.5 rounded-full bg-current" />
      {tag.text}
    </span>
  );
  // the same tag in the Levels row itself (upright: sideways it already follows the row): the levels are read from this chain, so they carry its source
  const levelsTag = tag && (
    <span data-testid="chain-levels-tag" title={tag.why} aria-label={tag.why} className={tagClass(tag)}>
      <i aria-hidden className="block h-1.5 w-1.5 rounded-full bg-current" />
      {tag.text}
    </span>
  );

  // Summary and Levels: one line each, opened by a tap; they scroll with the table (they are not stuck over its rows)
  const folds = chain && stats ? (
        <div data-testid="chain-folds" className="flex shrink-0 flex-wrap px-3">
          <button type="button" data-compact aria-expanded={summaryOpen} data-testid="chain-summary-toggle" onClick={() => setSummaryOpen((v) => !v)} className={fold + (landscape ? " order-1 w-1/2 pr-3" : " order-1 w-full")}>
            <span className="shrink-0 text-[13px] font-bold text-slate-900">Summary</span>
            <span data-testid="chain-summary-line" title="Who holds the open interest, and India VIX. PCR, Max Pain and ATM IV are in the bar at the bottom." className="min-w-0 flex-1 text-[11px] leading-tight text-chain-quiet">
              {oneLine}
            </span>
            {chev(summaryOpen)}
            {/* the thin bar: calls' share of the open interest against puts' (the same totals as the PCR) */}
            {split && (
              <span role="img" aria-label={splitText} title={splitText} data-testid="chain-oi-split" className="absolute inset-x-0 bottom-0 flex h-[3px] overflow-hidden rounded-full bg-slate-200">
                <i className="block h-full bg-primary/60" style={{ width: `${(split.put * 100).toFixed(1)}%` }} />
              </span>
            )}
          </button>
          {summaryOpen && (
            <div className={"w-full " + (landscape ? "order-3" : "order-2")}>
              <Summary chain={chain} stats={stats} open={open} splitText={splitText} move={move} ivAnswer={ivAnswer} />
              <TopStrikes tops={tops} note={tab === "buildup" ? null : buildupAny ? buildupNote(chain.source, open) : "No strike has both a change in open interest and a change in premium to tag yet."} onGo={(strike) => table.current?.goToStrike(strike)} />
            </div>
          )}
          <div className={"flex items-center " + (landscape ? "order-2 w-1/2 border-l border-slate-200 pl-3" : "order-3 w-full")}>
            <button type="button" data-compact aria-expanded={levelsOpen} data-testid="chain-levels-toggle" onClick={() => setLevelsOpen((v) => !v)} className={fold + " min-w-0 flex-1"}>
              <span className="shrink-0 text-[13px] font-bold text-slate-900">Levels</span>
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3">
                <span data-testid="chain-levels-line" className="text-[11px] leading-tight text-chain-quiet">
                  {levelsLine}
                </span>
                {!landscape && levelsTag}
              </span>
              {chev(levelsOpen)}
            </button>
            {landscape && tagEl && <span className="ml-3 shrink-0">{tagEl}</span>}
          </div>
          {levelsOpen && levels && (
            <div data-testid="chain-levels" className="order-4 grid w-full grid-cols-2 gap-x-6 gap-y-1 pb-2 pt-1">
              <Level kind="call" title="Highest call OI" side={levels.call} />
              <Level kind="put" title="Highest put OI" side={levels.put} />
              <p data-testid="chain-levels-note" className="col-span-2 text-[11px] leading-[16px] text-chain-quiet">
                {LEVELS_NOTE} {windowText(levels.window)} <LearnMore id="oi-levels" />
              </p>
            </div>
          )}
        </div>
  ) : null;
  // Buildup's legend: the four tags in one row, a "?" for what they and the colours mean; the one note about where the tags come from only when it matters (market closed, simulated, nothing to tag)
  const noteText = chain ? (buildupAny ? buildupNote(chain.source, open) : "No strike has both a change in open interest and a change in premium to tag yet.") : "";
  const noteMatters = !!chain && (!buildupAny || chain.source === "simulated" || open === false);
  const legend =
    tab === "buildup" && chain ? (
      <div data-testid="chain-buildup-help" className="px-3 pt-1">
        <div className="flex items-center gap-2">
          <div data-testid="chain-legend" className="flex min-w-0 flex-1 items-center gap-2">
            {TOP_ORDER.map((k) => (
              <span key={k} data-testid={`legend-${BUILDUP_META[k].code}`} title={BUILDUP_META[k].label + ": " + BUILDUP_META[k].meaning} className={"rounded border border-slate-200 px-1.5 text-[12px] leading-[22px] " + buildupMarkClass(k)}>
                {BUILDUP_META[k].code}
              </span>
            ))}
          </div>
          <button type="button" data-compact aria-expanded={legendOpen} aria-controls="chain-legend-key" aria-label="What the tags and the colours mean" data-testid="chain-legend-help" onClick={() => setLegendOpen((v) => !v)} className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center text-chain-quiet">
            <span aria-hidden className="flex h-5 w-5 items-center justify-center rounded-full border border-current text-[12px] font-semibold leading-none">?</span>
          </button>
        </div>
        {noteMatters && (
          <p data-testid="chain-buildup-note" className="pb-1 text-[11px] leading-[16px] text-chain-quiet">
            {noteText}
          </p>
        )}
        {legendOpen && (
          <div id="chain-legend-key" data-testid="chain-legend-key" className="pb-1.5">
            <ul className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-[12px] leading-[18px] text-chain-quiet">
              {TOP_ORDER.map((k) => (
                <li key={k} className="flex items-center gap-1.5 whitespace-nowrap">
                  <span className={"text-[12px] " + buildupMarkClass(k)}>{BUILDUP_META[k].code}</span>
                  {BUILDUP_META[k].label}
                </li>
              ))}
            </ul>
            <p className="mt-0.5 text-[11px] leading-[16px] text-chain-quiet">Green: price up · Red: price down · Bold: OI up</p>
            {!noteMatters && <p className="text-[11px] leading-[16px] text-chain-quiet">{noteText}</p>}
          </div>
        )}
      </div>
    ) : null;

  return (
    <div data-testid="chain-view" className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      {/* the header row, and the controls (sideways: on the header's own line) */}
      <div className={landscape ? "flex shrink-0 items-center border-b border-slate-200" : "contents"}>
      <div className={landscape ? "min-w-0 flex-1" : "contents"}>{top}</div>
      <div data-testid="chain-controls" className="relative z-40 flex shrink-0 items-center justify-between gap-2 px-3">
        <div role="radiogroup" aria-label="Chain view" className="flex gap-5 max-[340px]:gap-3">
          {(
            [
              ["oi", "OI"],
              ...(greeks ? [["greeks", "Greeks"]] : []),
              ["buildup", "Buildup"],
            ] as [ChainTab, string][]
          ).map(([id, label]) => (
            <button key={id} type="button" role="radio" data-compact aria-checked={tab === id} data-testid={`chain-view-${id}`} onClick={() => save({ ...prefs, tab: id })} className={"relative flex h-10 items-center text-[14px] " + (tab === id ? "font-bold text-slate-900" : "font-medium text-chain-quiet")}>
              {label}
              {tab === id && <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary" />}
            </button>
          ))}
        </div>
        <div className="-mr-2 flex items-center">
          {tab !== "buildup" && (
            <>
              <button type="button" data-compact aria-expanded={picking} aria-haspopup="true" data-testid="chain-columns" onClick={() => setPicking((v) => !v)} className={tool}>
                Columns
              </button>
              {changeShown && <button type="button" data-compact data-testid="chain-change" aria-label={prefs.mode === "abs" ? "Changes are shown as amounts: show percentages" : "Changes are shown as percentages: show amounts"} onClick={() => save({ ...prefs, mode: prefs.mode === "abs" ? "pct" : "abs" })} className={tool}>
                Chg <span className="ml-1 font-bold text-primary-700">{prefs.mode === "abs" ? "₹" : "%"}</span>
              </button>}
            </>
          )}
          <button type="button" data-compact data-testid="chain-spot-jump" aria-label="Jump to the live spot" onClick={() => table.current?.jumpToSpot()} className={tool + "text-primary-700"}>
            Spot
          </button>
        </div>
        {picking && (
          <div role="group" aria-label="Columns to show" data-testid="chain-column-menu" className="absolute right-3 top-full mt-1 w-56 rounded-xl border border-slate-200 bg-surface p-1.5 shadow-lg">
            {TAB_COLS[tab].filter((c) => have.has(c)).map((c) => (
              <button key={c} type="button" aria-pressed={cols.includes(c)} data-testid={`chain-col-${c}`} onClick={() => toggleCol(c)} className={"flex w-full items-center justify-between rounded-lg px-3 text-left text-[13px] " + (cols.includes(c) ? "font-semibold text-primary-700" : "text-slate-700")}>
                {COL_META[c].label}
                <span aria-hidden>{cols.includes(c) ? "✓" : ""}</span>
              </button>
            ))}
            <p className="px-3 pb-1 pt-0.5 text-[11px] text-slate-500">Only what this chain really carries is listed.</p>
          </div>
        )}
      </div>
      </div>
      {!landscape && <div aria-hidden className="mx-3 border-b border-slate-200" />}


      {chain ? <PhoneChainTable lead={<>{legend}{folds}</>} onRow={tab === "buildup" ? setStrikeOpen : undefined} chain={chain} atm={stats?.atmStrike} spot={price > 0 ? price : chain.spot} change={change} pct={pct} cols={cols} mode={prefs.mode} tab={tab} handle={table} onPick={onPick} sides={!landscape} badge={tagEl} /> : <div data-testid="chain-loading" className="min-h-0 flex-1 animate-pulse bg-slate-50" aria-busy="true" />}

      {chain && strikeOpen != null && tab === "buildup" && (
        <StrikeSheet chain={chain} strike={strikeOpen} onClose={() => setStrikeOpen(null)} onOpenContract={(type) => { const k = strikeOpen; setStrikeOpen(null); onPick(k, type); }} />
      )}

      {/* PCR, Max Pain and ATM IV (and the IV percentile, once there are 20 days of history to rank it against): always in view, at the bottom of the chain */}
      {chain && stats && <StatBar chain={chain} stats={stats} open={open} ivPct={ivPct} landscape={landscape} />}
    </div>
  );
}

/** One side of the Levels: the highest open interest in the usual range with its distance from the spot, the next one smaller, or "--" and why there is none. */
function Level({ kind, title, side }: { kind: "call" | "put"; title: string; side: OiSide }) {
  const read = (l: OiLevelRead) => `OI ${fmtOi(l.oi)} · ${distanceText(l.pct)}`;
  return (
    <div data-testid={`chain-level-${kind}`}>
      <div className="text-[11px] text-chain-quiet">{title}</div>
      <div data-testid={`chain-level-${kind}-strike`} className="text-[14px] font-medium text-slate-900">{side.top ? side.top.strike : "--"}</div>
      <div className="text-[11px] leading-[16px] text-chain-quiet">{side.top ? read(side.top) : NO_LEVEL_REASON}</div>
      {side.second && (
        <div data-testid={`chain-level-${kind}-second`} className="text-[11px] leading-[16px] text-chain-quiet">
          Next {side.second.strike} · {read(side.second)}
        </div>
      )}
    </div>
  );
}

/**
 * PCR, Max Pain and ATM IV, worked out from this chain, in a slim bar at the bottom of the chain, always in view. The IV percentile joins them only when
 * the stored history can rank it (`ivPct` is null before 20 days, with no database, and for a simulated chain), so a missing figure is never shown as one.
 * A figure the feed does not give is "--", with the reason as its title.
 */
function StatBar({ chain, stats, open, ivPct, landscape }: { chain: OptionChain; stats: NonNullable<ReturnType<typeof chainStats>>; open: boolean | null; ivPct: IvPercentile | null; landscape: boolean }) {
  const items: { id: string; label: string; value: string; title?: string | null }[] = [
    { id: "pcr", label: "PCR", value: stats.pcr != null ? stats.pcr.toFixed(2) : "--", title: unavailableNote(open, stats.pcr) ?? "Put-call ratio: the puts' open interest over the calls'" },
    { id: "maxpain", label: "Max Pain", value: stats.maxPain != null ? String(stats.maxPain) : "--", title: unavailableNote(open, stats.maxPain) ?? "The strike at which option buyers lose the most" },
    { id: "atmiv", label: "ATM IV", value: stats.atmIv != null ? stats.atmIv.toFixed(2) : "--", title: unavailableNote(open, stats.atmIv) ?? "Implied volatility at the at-the-money strike" },
    ...(ivPct ? [{ id: "ivpct", label: "IV %ile", value: String(Math.round(ivPct.percentile)), title: `IV percentile: the nearest expiry's at-the-money IV of ${ivPct.date} was higher than ${Math.round(ivPct.percentile)}% of the ${ivPct.days} days stored` }] : []),
  ];
  void chain;
  return (
    <div data-testid="chain-statbar" role="group" aria-label="PCR, Max Pain and ATM IV" className={"flex shrink-0 items-center justify-between gap-x-3 border-t border-slate-200 bg-surface px-3 pb-[env(safe-area-inset-bottom)] max-[340px]:flex-wrap max-[340px]:gap-y-0 " + (landscape ? "min-h-6" : "min-h-8")}>
      {items.map((i) => (
        <span key={i.id} title={i.title ?? undefined} className="flex items-baseline gap-1 whitespace-nowrap">
          <span className="text-[11px] text-chain-quiet">{i.label}</span>
          <span data-testid={`chain-stat-${i.id}`} className="text-[13px] font-semibold tabular-nums text-slate-900">
            {i.value}
          </span>
        </span>
      ))}
    </div>
  );
}

/** India VIX and the open-interest split: the Summary's opened view (PCR, Max Pain and ATM IV are in the bar at the bottom). */
function Summary({ chain, stats, open, splitText, move, ivAnswer }: { chain: OptionChain; stats: NonNullable<ReturnType<typeof chainStats>>; open: boolean | null; splitText: string; move: ReturnType<typeof impliedMove>; ivAnswer: ReturnType<typeof useIvRankAnswer> }) {
  void stats;
  const [info, setInfo] = useState(false);
  const simulated = chain.source === "simulated";
  const rank = ivRankView(ivAnswer, simulated);
  const moveNote = move ? impliedMoveBasis(move, fmtIsoDate(chain.expiry)) : simulated ? SIMULATED_NO_FIGURE : (unavailableNote(open, null) ?? NO_IMPLIED_MOVE);
  const vix = { value: chain.vix != null ? chain.vix.toFixed(2) : "--", note: chain.source === "simulated" ? "simulated" : unavailableNote(open, chain.vix) };
  return (
    <div data-testid="chain-summary" className="pb-2 pt-1">
      <div title={vix.note ?? undefined} className="flex items-baseline gap-2">
        <span className="text-[11px] text-chain-quiet">India VIX</span>
        <span data-testid="chain-stat-vix" className="text-[14px] font-medium text-slate-900">
          {vix.value}
        </span>
      </div>
      {/* the implied move and the IV rank, on one line (it wraps on a narrow screen); what each is worked out from is behind the info button, so the opened Summary stays short */}
      <div data-testid="chain-move-rank" className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
        <span title={moveNote} className="flex items-baseline gap-2">
          <span className="text-[11px] text-chain-quiet">Implied move</span>
          <span data-testid="chain-implied-move" className="text-[14px] font-medium tabular-nums text-slate-900">
            {move ? impliedMoveFigure(move) : "--"}
          </span>
        </span>
        <span title={rank.basis} className="flex items-baseline gap-2">
          <span className="text-[11px] text-chain-quiet">IV rank</span>
          <span data-testid="chain-iv-rank" data-state={rank.state} className={"font-medium tabular-nums text-slate-900 " + (rank.state === "building" ? "text-[12px]" : "text-[14px]")}>
            {rank.value}
          </span>
        </span>
        <button type="button" data-compact data-testid="chain-move-info-toggle" aria-expanded={info} aria-controls="chain-move-info" aria-label="How the implied move and the IV rank are worked out" onClick={() => setInfo((v) => !v)} className="-my-1.5 flex h-11 w-11 shrink-0 items-center justify-center self-center rounded text-chain-quiet focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
          <Info size={16} aria-hidden />
        </button>
      </div>
      {info && (
        <div id="chain-move-info" data-testid="chain-move-info" className="space-y-1.5 pb-1">
          <p data-testid="chain-implied-move-note" className="text-[11px] leading-[15px] text-chain-quiet">
            {moveNote}
          </p>
          <p data-testid="chain-iv-rank-note" className="text-[11px] leading-[15px] text-chain-quiet">
            {rank.basis}
          </p>
        </div>
      )}
      {splitText && (
        <p data-testid="chain-split-text" className="mt-1.5 text-[11px] text-chain-quiet">
          {splitText} (the bar under the Summary line)
        </p>
      )}
      {chain.rows.some((r) => r.call.iv > 0 || r.put.iv > 0) && (
        <p data-testid="chain-iv-note" className="mt-1.5 text-[11px] text-chain-quiet">
          IV from the out-of-the-money side
        </p>
      )}
    </div>
  );
}

/**
 * For the calls and for the puts, the strike with the largest change in open interest in each of the four buildup categories, as a table of
 * category against Calls and Puts. "Largest" is by size, up or down, among the strikes the table shows; a tie goes to the lower strike. Tapping a
 * strike finds it in the table. The one line that says what it is sits behind the info icon.
 */
function TopStrikes({ tops, note, onGo }: { tops: { call: TopPerCategory; put: TopPerCategory }; note: string | null; onGo: (strike: number) => void }) {
  const [info, setInfo] = useState(false);
  const cell = (t: TopPerCategory, k: (typeof TOP_ORDER)[number], type: "CE" | "PE") => {
    const e = t[k];
    const meta = BUILDUP_META[k];
    return (
      <button key={type} type="button" data-compact disabled={!e} data-testid={`top-${type}-${meta.code}`} onClick={() => e && onGo(e.strike)} aria-label={e ? `${meta.label}, ${type === "CE" ? "call" : "put"} strike ${e.strike}: OI change ${fmtOiChange(e.oiChange)}, price ${signed(e.priceChangePct, 1)} per cent. Show it in the table` : `${meta.label}, ${type === "CE" ? "call" : "put"}: none`} title={e ? `OI change ${fmtOiChange(e.oiChange)}, price ${signed(e.priceChangePct, 1)}%` : undefined} className="flex h-11 w-full items-center justify-end border-b border-slate-100 pr-2 text-right disabled:opacity-100">
        {e ? (
          <span data-testid={`top-${type}-${meta.code}-strike`} className="text-[14px] font-bold text-primary-700">
            {e.strike}
          </span>
        ) : (
          <span data-testid={`top-${type}-${meta.code}-none`} className="text-[13px] text-chain-quiet">
            none
          </span>
        )}
      </button>
    );
  };
  return (
    <div data-testid="chain-tops" className="pb-2">
      <div className="flex h-9 items-center gap-1 text-[13px] font-bold text-slate-900">
        Top buildup strikes
        <button type="button" data-compact data-testid="chain-tops-info-toggle" aria-expanded={info} aria-label="What these are" title="The strike with the largest change in open interest in each category, up or down, among the strikes shown; a tie takes the lower strike" onClick={() => setInfo((v) => !v)} className="flex h-6 w-6 items-center justify-center text-chain-quiet">
          <Info size={16} aria-hidden />
        </button>
      </div>
      {info && (
        <p data-testid="chain-tops-info" className="pb-1 text-[11px] leading-[16px] text-chain-quiet">
          Largest OI change, up or down, per category in the strikes shown. Tap a strike to find it.
        </p>
      )}
      <div className="grid grid-cols-[1fr_76px_76px] items-center">
        <span />
        <span className="pr-2 text-right text-[11px] text-chain-quiet">Calls</span>
        <span className="pr-2 text-right text-[11px] text-chain-quiet">Puts</span>
        {TOP_ORDER.map((k) => (
          <React.Fragment key={k}>
            <div className="flex h-11 items-center gap-2 border-b border-slate-100 text-[13px] text-slate-700">
              <span className={"w-6 text-[12px] " + buildupMarkClass(k)}>{BUILDUP_META[k].code}</span>
              {BUILDUP_META[k].label}
            </div>
            {cell(tops.call, k, "CE")}
            {cell(tops.put, k, "PE")}
          </React.Fragment>
        ))}
      </div>
      {note != null && (
        <p data-testid="chain-tops-note" className="pt-1.5 text-[11px] leading-[16px] text-chain-quiet">
          {note}
        </p>
      )}
    </div>
  );
}
