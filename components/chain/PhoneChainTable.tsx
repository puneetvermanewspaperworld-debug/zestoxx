"use client";

import React, { useCallback, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { COL_META, cellFor, fmtOiChangeShort, isItm, maxOiIn, spotSlot, textWidth, windowRows, type ChainTab, type ChangeMode, type ColId } from "@/lib/chain-view";
import { buildupMarkClass, legFigures } from "@/lib/chain-buildup";
import { fmt, fmtSigned } from "@/lib/helpers";
import { BUILDUP_META, strikeIv } from "@/lib/options";
import type { OptionChain, OptionLeg } from "@/lib/options";

/** The table's side padding: nothing, not even the right-most tag column or the "Calls" and "Puts" labels, touches the edge of the screen. */
const SIDE = 12;
/** the space inside a cell, both sides together, around its figure: as roomy as the screen's width allows (8, then 6, then 4), so the columns chosen fit beside the pinned centre; when even 4 will not hold them (many columns chosen with Columns) the table scrolls sideways under the pinned centre, with the roomy 8 */
const PADS = { roomy: 8, fit: [8, 6, 4] } as const;
const MIN_LTP = 50;
/** the "Calls ... Puts" line's height; it and the header row under it are the only things that stay at the top while the table scrolls */
const SIDES_H = 24;
/** how much of the top of the scroll is taken by what sticks (the Calls / Puts line and the header row) */
const stuckHeight = (el: HTMLElement) => (el.querySelector<HTMLElement>('[data-head="1"]')?.offsetHeight ?? 0) + (el.querySelector<HTMLElement>('[data-sides="1"]')?.offsetHeight ?? 0);
const MIN_STRIKE = 42;

export interface ChainTableHandle {
  /** scroll the live spot's row to the middle of the table (and the pinned columns to the middle of the screen) */
  jumpToSpot: () => void;
  /** scroll to a strike, put it in the middle, and mark its row for a moment; false when that strike is not in the table */
  goToStrike: (strike: number) => boolean;
}

const TONE = { up: "text-chain-up", down: "text-chain-down", flat: "text-chain-quiet" } as const;
type Tone = keyof typeof TONE;

/** the text of one outer cell and its direction: blank ("") when the leg has no such figure (nothing is made up, and nothing reads "--") */
function textOf(c: ColId, leg: OptionLeg, mode: ChangeMode, ivOfStrike: number | null): { text: string; tone: Tone } {
  if (c === "buTag" || c === "buOi") {
    const f = legFigures(leg);
    if (!f) return { text: "", tone: "flat" };
    if (c === "buTag") return { text: f.kind ? BUILDUP_META[f.kind].code : "", tone: "flat" };
    return { text: fmtOiChangeShort(f.oiChange), tone: "flat" };
  }
  const v = cellFor(c, leg, mode, ivOfStrike);
  return { text: v.text === "--" ? "" : v.text, tone: c === "ltpChg" ? v.tone : "flat" };
}
/**
 * The font size of a column's figures, and of its heading. 12px is the phone type scale's floor (app/globals.css maps anything smaller up to it), so this is
 * the size the browser really draws them at: measuring them at 11 left every Buildup column a little too narrow and the figures stuck out of their cells.
 */
const FIG = 12;
const dir = (n: number): Tone => (n > 0 ? "up" : n < 0 ? "down" : "flat");

/**
 * The phone's option chain, one table with its own scrolling. Rows are a fixed height and every figure is tabular, so a price tick changes digits
 * and nothing moves. The header is sticky, and so are the three middle columns: with columns to the sides, they scroll sideways inside the table
 * under the pinned ones; the page itself never scrolls sideways. The table has 12px of padding at each side.
 *
 * Calls are on the left and puts on the right, every figure right-aligned in a column of its own, sized to the figures it holds. The live spot is a
 * thin line of its own between the two strikes it sits between, with a small label; a call is in the money above that line (strike below the
 * spot), a put below it, and those cells have a barely-there tint. Open interest has a 2px rule under the figure in its cell, scaled to the largest
 * in view. A tap on any cell of a side opens that contract.
 */
export default function PhoneChainTable({ chain, atm, spot, change, pct, cols, mode, tab, onPick, onRow, lead, handle, badge, sides = true }: { /** what scrolls away with the table, above it: the legend, Summary and Levels (not stuck to the screen; only the header row sticks) */ lead?: React.ReactNode; /** Buildup: a tap on a row (any cell of it) opens that strike's sheet; the other views open the contract of the cell tapped (onPick) */ onRow?: (strike: number) => void; chain: OptionChain; atm: number | undefined; spot: number; change: number | null; pct: number | null; cols: ColId[]; mode: ChangeMode; tab: ChainTab; onPick: (strike: number, type: "CE" | "PE") => void; handle: React.Ref<ChainTableHandle>; /** shown between "Calls" and "Puts" (the market-state tag) */ badge?: React.ReactNode; /** the "Calls" and "Puts" labels above the table; not on a phone turned sideways, which has no height to spare */ sides?: boolean }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [cw, setCw] = useState(0);
  const rows = windowRows(chain.rows, atm);
  const maxOi = maxOiIn(rows);
  const callSide = [...cols].reverse(); // outermost first, so the first column chosen ends up beside the LTP
  const putSide = cols;

  // every column is as wide as the widest figure (or the longest word of its label) in view: the table is as narrow as it can be without cutting a figure
  const figureW = useMemo(() => {
    const w = {} as Record<ColId, number>;
    for (const c of cols) {
      let m = textWidth(COL_META[c].label, FIG);
      for (const r of rows) for (const leg of [r.call, r.put]) m = Math.max(m, textWidth(textOf(c, leg, mode, strikeIv(r, atm)).text, FIG));
      w[c] = m;
    }
    return w;
  }, [cols, rows, mode, atm]);
  const ltpW = useMemo(() => Math.max(MIN_LTP, ...rows.flatMap((r) => [r.call.ltp, r.put.ltp]).map((x) => (x > 0 ? textWidth(x.toFixed(2), 14) + 6 : 0))), [rows]);
  const strikeW = useMemo(() => Math.max(MIN_STRIKE, ...rows.map((r) => textWidth(String(r.strike), 14) + 6)), [rows]);
  const centreW = ltpW * 2 + strikeW;
  const figuresW = cols.reduce((n, c) => n + figureW[c], 0);
  // the space round each figure: as much as fits on the screen without a column scrolling away
  const pad = PADS.fit.find((p) => cw > 0 && SIDE * 2 + centreW + 2 * (figuresW + cols.length * p) <= cw) ?? (tab === "buildup" ? 4 : PADS.roomy);
  const widths = useMemo(() => {
    const w = {} as Record<ColId, number>;
    for (const c of cols) w[c] = figureW[c] + pad;
    return w;
  }, [cols, figureW, pad]);
  // the two sides have the same columns, so each is as wide as the other
  const sideW = cols.reduce((n, c) => n + widths[c], 0);
  const leftW = sideW;
  const template = [...callSide.map((c) => `minmax(${widths[c]}px,1fr)`), `${ltpW}px`, `${strikeW}px`, `${ltpW}px`, ...putSide.map((c) => `minmax(${widths[c]}px,1fr)`)].join(" ");
  // the strike whose row is marked for a moment after a tap on a top entry
  const [flash, setFlash] = useState<number | null>(null);
  // true while the table is still being put at the spot (see below); a tap on a top entry or a touch ends it
  const settling = useRef(true);
  const a = Math.max(0, Math.floor((cw - centreW) / 2)); // where the pinned columns start, when they are in the middle of the screen
  const slot = spotSlot(rows, spot);

  const jumpToSpot = useCallback(() => {
    const el = box.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth > el.clientWidth ? Math.max(0, SIDE + leftW - Math.floor((el.clientWidth - centreW) / 2)) : 0;
    const row = el.querySelector<HTMLElement>('[data-spot="1"]');
    if (!row) return;
    const head = stuckHeight(el);
    // Buildup opens with the at-the-money strike near the top (one strike above the spot line, so the move into it is seen); the other views put the spot in the middle
    const strikeH = el.querySelector<HTMLElement>('[data-testid^="chain-strike-"]')?.offsetHeight ?? 40;
    el.scrollTop = Math.max(0, tab === "buildup" ? row.offsetTop - head - strikeH : row.offsetTop - head - (el.clientHeight - head - row.offsetHeight) / 2);
  }, [leftW, centreW, tab]);
  const goToStrike = useCallback(
    (strike: number): boolean => {
      const el = box.current;
      const cell = el?.querySelector<HTMLElement>(`[data-testid="chain-strike-${strike}"]`);
      if (!el || !cell) return false;
      settling.current = false; // from here the table is where this tap put it
      const head = stuckHeight(el);
      el.scrollTop = Math.max(0, cell.offsetTop - head - (el.clientHeight - head - cell.offsetHeight) / 2);
      setFlash(strike);
      return true;
    },
    []
  );
  useImperativeHandle(handle, () => ({ jumpToSpot, goToStrike }), [jumpToSpot, goToStrike]);
  useLayoutEffect(() => {
    if (flash === null) return;
    const t = setTimeout(() => setFlash(null), 1800);
    return () => clearTimeout(t);
  }, [flash]);

  // the width of the table, to know where the middle of the screen is
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setCw(el.clientWidth);
    const ro = new ResizeObserver(() => setCw(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Opening a chain (another underlying or expiry) or changing the columns puts the spot in the middle of the table. The table may still be getting
  // its size (the controls above it settle, fonts load), so it is put there again whenever its size changes, until a finger, a wheel or a key
  // touches it: from then on it is where the user left it.
  const key = `${chain.underlying}|${chain.expiry}|${cols.join(",")}|${tab}`;
  const shown = useRef("");
  useLayoutEffect(() => {
    if (cw === 0 || shown.current === key) return;
    shown.current = key;
    settling.current = true;
    jumpToSpot();
  }, [key, cw, jumpToSpot]);
  // the spot moving to another pair of strikes while the table is still settling is a reason to centre it again
  useLayoutEffect(() => {
    if (settling.current && shown.current === key) jumpToSpot();
  }, [slot, key, jumpToSpot]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const again = () => {
      if (settling.current) jumpToSpot();
    };
    const stop = () => {
      settling.current = false;
    };
    const ro = new ResizeObserver(again);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    const stopAfter = setTimeout(stop, 2500);
    for (const ev of ["touchstart", "wheel", "pointerdown", "keydown"]) el.addEventListener(ev, stop, { passive: true });
    return () => {
      ro.disconnect();
      clearTimeout(stopAfter);
      for (const ev of ["touchstart", "wheel", "pointerdown", "keydown"]) el.removeEventListener(ev, stop);
    };
  }, [key, jumpToSpot]);

  // the pinned columns: the call's LTP, the strike, the put's LTP
  const pinLeft = [a, a + ltpW, a + ltpW + strikeW];
  const pinWidth = [ltpW, strikeW, ltpW];
  // left and right together hold a cell at one x wherever the table is scrolled to: left stops it going left of it, right stops it staying to its right
  const pinStyle = (i: 0 | 1 | 2): React.CSSProperties => ({ position: "sticky", left: pinLeft[i], right: Math.max(0, cw - pinLeft[i] - pinWidth[i]) });

  const head = "sticky z-20 flex tabular-nums h-[var(--chain-head)] items-center justify-end border-b border-slate-200 bg-surface text-right text-[12px] font-medium leading-[12px] text-chain-quiet";
  const cell = "relative flex tabular-nums h-[var(--chain-row)] items-center justify-end border-b border-slate-100 bg-surface text-right";

  // the header row sticks under the Calls / Puts line (which sticks at the top of the table's own scroll)
  const stickTop = sides ? SIDES_H : 0;
  const px = { paddingInline: pad / 2 };
  const pxHead = { ...px, top: stickTop };
  // the pinned centre has the same padding in every view, so its figures do not move when the view changes
  const pxc = { paddingInline: 3 };
  const tone = change == null || change === 0 ? "flat" : change > 0 ? "up" : "down";
  const spotRow = (
    <div key="spot" data-spot="1" data-testid="chain-spot-row" style={{ gridColumn: "1 / -1" }} className="relative z-[5] h-[var(--chain-spot)]">
      <span aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-primary/50" />
      {/* as wide as the screen's content and held at the left, so the label can be read wherever the table is scrolled to */}
      <div className="sticky flex h-full items-center justify-center" style={{ left: SIDE, width: cw ? cw - SIDE * 2 : "100%" }}>
        <span className="flex items-center gap-1.5 bg-surface px-2 text-[11px] text-primary-700">
          <span>Spot</span>
          <span data-testid="chain-spot-price" className="font-medium">
            {spot > 0 ? fmt(spot, "index") : "--"}
          </span>
          {change != null && pct != null && (
            <span data-testid="chain-spot-change" className={"font-medium " + TONE[tone]}>
              {fmtSigned(change, 2)} ({fmtSigned(pct, 2, "%")})
            </span>
          )}
        </span>
      </div>
    </div>
  );

  const oiBar = (oi: number) =>
    maxOi > 0 && oi > 0 ? (
      <span aria-hidden data-testid="chain-oi-bar" className="absolute inset-x-[3px] bottom-[7px] flex justify-end">
        <span className="block h-[2px] rounded-full bg-primary/40" style={{ width: `${Math.max(3, (oi / maxOi) * 100)}%` }} />
      </span>
    ) : null;

  const totalMin = SIDE * 2 + leftW + centreW + sideW;
  return (
    <>
      <div
        ref={box}
        data-testid="chain-scroll"
        role="region"
        aria-label="Option chain"
        className="relative min-h-0 flex-1 overflow-auto overscroll-contain bg-surface"
        onClick={(e) => {
          // Buildup: any cell of a row, the strike too, opens that strike's sheet
          if (tab === "buildup" && onRow) {
            const k = (e.target as HTMLElement).closest<HTMLElement>("[data-k]");
            if (k) onRow(Number(k.dataset.k));
            return;
          }
          const t = (e.target as HTMLElement).closest<HTMLElement>("[data-t]");
          if (t) onPick(Number(t.dataset.k), t.dataset.t as "CE" | "PE");
        }}
      >
        {/* the legend, Summary and Levels: part of what scrolls (held at the left when the table is wider than the screen), so nothing of them is stuck over a row */}
        {lead != null && (
          <div data-testid="chain-lead" className="sticky left-0" style={{ width: cw || "100%" }}>
            {lead}
          </div>
        )}
        {sides && (
          <div data-sides="1" data-testid="chain-sides" className="sticky left-0 top-0 z-30 flex shrink-0 items-end justify-between bg-surface px-3 text-[12px] font-medium text-slate-700" style={{ height: SIDES_H, width: cw || "100%" }}>
            <span>Calls</span>
            {badge}
            <span>Puts</span>
          </div>
        )}
        <div className="grid px-3" style={{ gridTemplateColumns: template, width: `max(100%, ${totalMin}px)` }}>
          {/* header */}
          {callSide.map((c) => (
            <div key={"hc" + c} data-head="1" title={COL_META[c].hint} className={head} style={pxHead}>
              {COL_META[c].label}
            </div>
          ))}
          <div data-head="1" title="Call LTP" className={head + " z-30"} style={{ ...pinStyle(0), ...pxc, top: stickTop }}>
            LTP
          </div>
          <div data-head="1" className={head + " z-30 justify-center"} style={{ ...pinStyle(1), ...pxc, top: stickTop }}>
            Strike
          </div>
          <div data-head="1" title="Put LTP" className={head + " z-30"} style={{ ...pinStyle(2), ...pxc, top: stickTop }}>
            LTP
          </div>
          {putSide.map((c) => (
            <div key={"hp" + c} data-head="1" title={COL_META[c].hint} className={head} style={pxHead}>
              {COL_META[c].label}
            </div>
          ))}

          {rows.map((r, i) => {
            const callItm = isItm(r.strike, spot, "CE");
            const putItm = isItm(r.strike, spot, "PE");
            // Buildup marks the at-the-money strike's row
            const atmRow = tab === "buildup" && r.strike === atm ? "1" : undefined;
            const outer = (side: "call" | "put", c: ColId) => {
              const leg = side === "call" ? r.call : r.put;
              const type = side === "call" ? "CE" : "PE";
              const v = textOf(c, leg, mode, strikeIv(r, atm));
              const itm = side === "call" ? callItm : putItm;
              const common = { "data-k": r.strike, "data-t": type, "data-col": c, "data-flash": flash === r.strike ? "1" : undefined, "data-itm": itm ? "1" : undefined, "data-atm": atmRow } as const;
              if (c === "buTag") {
                const kind = legFigures(leg)?.kind ?? null;
                const meta = kind ? BUILDUP_META[kind] : null;
                return (
                  <div key={`${side}-${c}`} {...common} className={cell} style={px}>
                    {kind && meta ? (
                      <span data-testid={`bu-tag-${r.strike}-${type}`} data-kind={kind} title={meta.label + ": " + meta.meaning} className={"text-[12px] " + buildupMarkClass(kind)}>
                        {meta.code}
                      </span>
                    ) : (
                      <span data-testid={`bu-none-${r.strike}-${type}`} aria-hidden />
                    )}
                  </div>
                );
              }
              if (c === "buOi") {
                return (
                  <div key={`${side}-${c}`} {...common} className={cell + " text-[12px] " + TONE[v.tone]} style={px}>
                    <span data-testid={`bu-oi-${r.strike}-${type}`} className="whitespace-nowrap">
                      {v.text}
                    </span>
                  </div>
                );
              }
              return (
                <div key={`${side}-${c}`} {...common} className={cell + " text-[12px] " + TONE[v.tone]} style={px}>
                  {c === "oi" && oiBar(leg.oi)}
                  <span className="relative whitespace-nowrap">{v.text}</span>
                </div>
              );
            };
            const ltp = (side: "call" | "put") => {
              const leg = side === "call" ? r.call : r.put;
              const type = side === "call" ? "CE" : "PE";
              const itm = side === "call" ? callItm : putItm;
              // Buildup: the LTP carries the price's direction (green up, red down) and is bold where the open interest is up
              const fig = tab === "buildup" ? legFigures(leg) : null;
              const ltpLook = fig ? TONE[dir(fig.priceChangePct)] + (fig.oiChange > 0 ? " font-bold" : " font-medium") : "text-slate-900 font-medium";
              return (
                <div key={`${side}-ltp`} data-k={r.strike} data-t={type} data-col="ltp" data-flash={flash === r.strike ? "1" : undefined} data-itm={itm ? "1" : undefined} data-atm={atmRow} className={cell + " z-10"} style={{ ...pinStyle(side === "call" ? 0 : 2), ...pxc }}>
                  <button type="button" aria-label={tab === "buildup" && onRow ? `Strike ${r.strike} ${type}: details` : `Trade ${r.strike} ${type}`} data-testid={`chain-${type.toLowerCase()}-${r.strike}`} className={"text-[14px] " + ltpLook}>
                    {leg.ltp > 0 ? leg.ltp.toFixed(2) : ""}
                  </button>
                </div>
              );
            };
            return (
              <React.Fragment key={r.strike}>
                {i === slot && spotRow}
                {callSide.map((c) => outer("call", c))}
                {ltp("call")}
                <div data-testid={`chain-strike-${r.strike}`} data-k={tab === "buildup" ? r.strike : undefined} data-atm={atmRow} data-flash={flash === r.strike ? "1" : undefined} className={cell + " z-10 justify-center text-[14px] font-bold text-slate-900"} style={{ ...pinStyle(1), ...pxc }}>
                  {r.strike}
                </div>
                {ltp("put")}
                {putSide.map((c) => outer("put", c))}
              </React.Fragment>
            );
          })}
          {slot === rows.length && spotRow}
        </div>
      </div>
    </>
  );
}
