"use client";

import React, { useEffect, useMemo, useState } from "react";
import DataBadge from "@/components/DataBadge";
import { BADGE_BG, BADGE_TEXT, tintRgb } from "@/components/buildup-style";
import { fmtOiChange } from "@/lib/helpers";
import LearnMore from "@/components/LearnMore";
import { LEVELS_NOTE, NO_LEVEL_REASON, distanceText, windowText, type OiLevelRead, type OiLevels } from "@/lib/oi-levels";
import { BAND, fmtAxisOi, niceScale, oiChangeChart, stateTotal, type LevelRule, type OiBar, type OiStrike } from "@/lib/oi-change";
import { BUILDUP_META, BUILDUP_ORDER, type Buildup, type BuildupBreakdown, type ChainRow } from "@/lib/options";

const spotText = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const pctText = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}%`;

type Side = "call" | "put";
interface Sel {
  strike: number;
  side: Side;
}

/** The width of an element, kept up to date: the chart is drawn in real pixels so its text stays the size it is meant to be on any screen. */
function useWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [el, setEl] = useState<T | null>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!el) return;
    const read = () => setW(Math.round(el.getBoundingClientRect().width));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, w];
}

const fill = (b: OiBar | null): string => (b?.kind ? `rgb(${tintRgb(b.kind)} / 0.92)` : "var(--color-slate-400)");

/** The line below the chart: what the touched bar is. */
function readoutText(s: OiStrike | undefined, side: Side): string {
  if (!s) return "";
  const b = side === "call" ? s.call : s.put;
  const head = `${s.strike} · ${side === "call" ? "Call" : "Put"}`;
  if (!b) return `${head} · no open interest change available`;
  const prem = b.priceChangePct == null ? "premium change not available" : `premium ${pctText(b.priceChangePct)}`;
  const state = b.kind ? BUILDUP_META[b.kind].label : "no state (hardly traded, or its price or open interest did not move)";
  return `${head} · OI ${fmtOiChange(b.oiChange)} · ${prem} · ${state}`;
}

/** "OI 12.3L · 0.9% above": the same line the Options page's Levels show under a strike */
const levelRead = (l: OiLevelRead): string => `OI ${fmtOiChange(l.oi).replace(/^\+/, "")} · ${distanceText(l.pct)}`;

// All text in the chart is 11px: the phone type scale (e2e/type-scale.spec.ts) has nothing smaller, and a strike label is the thing to read.
const FONT = 12; // nothing below 12px, in the chart's own text too
const CHAR = 6.7; // the width of a character of it, in the monospace face
const PAD = { left: 48, right: 6, top: 46, plot: 196, bottom: 48 };

/**
 * Open-interest change per strike, from the rows it is given (the page hands it the rows of the chosen time window, so the chart, the overview under
 * it and the table below the page always come from the same numbers). Strikes run along the bottom; each has a call bar (left) and a put bar
 * (right), up where open interest was added and down where it was shed, coloured by the contract's buildup state. The spot is a vertical line, the
 * at-the-money strike is highlighted on the axis, and the strikes with the most call and put open interest are labelled C and P. Touch or drag across
 * the chart (or use the arrow keys) and the line under it says what the bar is. Educational data: it describes how positions changed.
 */
export default function OiChangeChart({
  rows,
  spot,
  source,
  windowText,
  dayText,
  loading,
  partial,
  levelRule,
  sourceTag,
}: {
  /** the rows of the strikes near the money, for the window shown */
  rows: ChainRow[];
  spot: number;
  source: "live" | "simulated";
  /** "Since the previous close" or "09:45 → 11:00 IST · 75 min" */
  windowText: string;
  /** "Fri 04 Dec 2026 · live session" */
  dayText: string;
  /** the moment the open interest figures are as of: "the previous close's session, now" or "11:00" */
  endText: string;
  /** a newer window is being read; these are the earlier bars */
  loading: boolean;
  /** Upstox limited how much minute data could be read: strikes farthest from the money are missing */
  partial: boolean;
  /** how the highest call and put OI are read: the rule the Options page's Levels use (the ATM IV and the days to expiry, and the rows to read them from) */
  levelRule: LevelRule;
  /** where the figures come from (Live, Simulated, Market closed): the same pill the Options page's Levels carry */
  sourceTag: string | null;
}) {
  const data = useMemo(() => oiChangeChart(rows, spot, BAND, levelRule), [rows, spot, levelRule]);
  const [wrap, width] = useWidth<HTMLDivElement>();
  const [sel, setSel] = useState<Sel | null>(null);
  if (!data) return null;
  const { strikes, maxAbs, spotIndex, overview: ov } = data;
  const n = strikes.length;
  const band = n === 2 * 12 + 1 ? "12 strikes each side of the money" : `${n} strikes around the money (up to 12 each side)`;

  const anyBar = maxAbs > 0;
  const scale = niceScale(
    Math.min(0, ...strikes.flatMap((s) => [s.call?.oiChange ?? 0, s.put?.oiChange ?? 0])),
    Math.max(0, ...strikes.flatMap((s) => [s.call?.oiChange ?? 0, s.put?.oiChange ?? 0]))
  );

  // geometry, in pixels
  const W = Math.max(280, width || 326);
  const plotW = W - PAD.left - PAD.right;
  const slot = plotW / n;
  const bw = Math.max(2, Math.min(14, (slot - 3) / 2));
  const yOf = (v: number) => (scale ? PAD.top + ((scale.hi - v) / (scale.hi - scale.lo)) * PAD.plot : PAD.top + PAD.plot / 2);
  const y0 = yOf(0);
  const H = PAD.top + PAD.plot + PAD.bottom;
  const cx = (i: number) => PAD.left + slot * (i + 0.5);
  // A label under every strike where there is room for it. Where there is not (a narrow phone), the ATM strike comes first, then the strikes with the most
  // call and put open interest, then the rest in order, and a label is left out when it would touch one already placed.
  const MIN_GAP = 12.5;
  const shownLabels = new Set<number>();
  const placed: number[] = [];
  const priority = [...strikes.keys()].sort((a, b) => Number(!strikes[a].isAtm) - Number(!strikes[b].isAtm) || Number(!(strikes[a].mostCallOi || strikes[a].mostPutOi)) - Number(!(strikes[b].mostCallOi || strikes[b].mostPutOi)) || a - b);
  for (const i of priority) {
    if (placed.every((j) => Math.abs(j - i) * slot >= MIN_GAP)) {
      placed.push(i);
      shownLabels.add(i);
    }
  }
  const selStrike = sel ? strikes.find((s) => s.strike === sel.strike) : undefined;
  const selIndex = selStrike ? strikes.indexOf(selStrike) : -1;

  const pick = (clientX: number, el: SVGSVGElement) => {
    const x = clientX - el.getBoundingClientRect().left - PAD.left;
    const i = Math.min(n - 1, Math.max(0, Math.floor(x / slot)));
    const inSlot = x - i * slot;
    setSel({ strike: strikes[i].strike, side: inSlot < slot / 2 ? "call" : "put" });
  };
  const onKey = (e: React.KeyboardEvent) => {
    const order = strikes.flatMap((s) => [{ strike: s.strike, side: "call" as Side }, { strike: s.strike, side: "put" as Side }]);
    const at = sel ? order.findIndex((o) => o.strike === sel.strike && o.side === sel.side) : -1;
    let next = at;
    if (e.key === "ArrowRight") next = Math.min(order.length - 1, at + 1);
    else if (e.key === "ArrowLeft") next = Math.max(0, at < 0 ? 0 : at - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = order.length - 1;
    else if (e.key === "Escape") return setSel(null);
    else return;
    e.preventDefault();
    setSel(order[next]);
  };

  // The C and P labels (highest call and put open interest) sit on top of their strikes' dashed guides. When the two strikes are next to each other (or the same) the labels would overlap, so
  // they are spread to either side of the middle between them; each guide stays on its own strike.
  const cI = strikes.findIndex((s) => s.mostCallOi);
  const pI = strikes.findIndex((s) => s.mostPutOi);
  const PILL = 18;
  const clampX = (x: number) => Math.min(PAD.left + plotW - PILL, Math.max(PAD.left, x));
  const pillXs = (() => {
    const out: { C?: number; P?: number } = {};
    if (cI >= 0) out.C = clampX(cx(cI) - PILL / 2);
    if (pI >= 0) out.P = clampX(cx(pI) - PILL / 2);
    if (out.C != null && out.P != null && Math.abs(out.C - out.P) < PILL + 1.5) {
      const mid = (cx(cI) + cx(pI)) / 2;
      const [left, right] = out.P <= out.C ? (["P", "C"] as const) : (["C", "P"] as const);
      out[left] = clampX(mid - PILL - 0.75);
      out[right] = clampX(mid + 0.75);
    }
    return out;
  })();
  const pill = (i: number, text: "C" | "P") => {
    const x = pillXs[text] ?? clampX(cx(i) - PILL / 2);
    return (
      <g key={text}>
        <line x1={cx(i)} x2={cx(i)} y1={PAD.top - 7} y2={PAD.top + PAD.plot} stroke="var(--color-slate-400)" strokeWidth={1} strokeDasharray="2 3" opacity={0.7} />
        <rect x={x} y={PAD.top - 23} width={PILL} height={16} rx={3} fill="var(--color-slate-700)" />
        <text x={x + PILL / 2} y={PAD.top - 15} textAnchor="middle" dominantBaseline="middle" fontSize={FONT} fontWeight={700} fill="var(--color-surface)" className="font-mono">
          {text}
        </text>
      </g>
    );
  };

  const spotX = spotIndex == null ? null : cx(spotIndex);
  const spotLabel = `Spot ${spotText(ov.spot)}`;
  const spotLabelW = spotLabel.length * CHAR + 12;
  const spotLabelX = spotX == null ? 0 : Math.min(PAD.left + plotW - spotLabelW / 2, Math.max(PAD.left + spotLabelW / 2, spotX));

  return (
    <section data-testid="oi-chart" aria-label="Open interest change by strike" className="space-y-3">
      <div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="font-display text-[13px] font-semibold text-slate-900">Open interest change by strike</h3>
          <DataBadge source={source === "live" ? "live" : "sim"} />
          {loading && (
            <span data-testid="oi-loading" role="status" className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
              Loading…
            </span>
          )}
        </div>
        <p data-testid="oi-scope" className="mt-0.5 text-[11.5px] leading-snug text-slate-500">
          <span data-testid="oi-window" className="font-medium text-slate-700">{windowText}</span> · <span data-testid="oi-day">{dayText}</span> ·{" "}
          <span data-testid="oi-band">{band}</span>
        </p>
        <p className="text-[11px] leading-snug text-slate-400">Educational data, not a recommendation.</p>
        {source !== "live" && <p className="text-[11px] leading-snug text-slate-400">Simulated chain: the figures are examples, not exchange data.</p>}
        {partial && (
          <p data-testid="oi-partial" className="mt-1.5 rounded-lg bg-amber-50 px-3 py-2 text-[11.5px] leading-snug text-amber-700">
            Partial: Upstox limited how much minute data could be read just now, so the strikes farthest from the money are missing. This chart, the overview and
            the table below use only the strikes that were read. Try again in a few minutes.
          </p>
        )}
      </div>

      <div className={"rounded-xl border border-slate-200 bg-surface p-2 transition-opacity " + (loading ? "opacity-50" : "")}>
        <div ref={wrap} className="w-full">
          {!anyBar ? (
            <p data-testid="oi-chart-empty" className="px-3 py-10 text-center text-[12.5px] text-slate-400">
              No strike here has both opening and closing open interest for this window, so there is no change to draw.
            </p>
          ) : (
            <div
              role="group"
              tabIndex={0}
              aria-label="Chart of open interest change by strike. Left and right arrow keys move between the call and put bar of each strike."
              onKeyDown={onKey}
              className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <svg
                data-testid="oi-svg"
                width={W}
                height={H}
                viewBox={`0 0 ${W} ${H}`}
                className="block max-w-full select-none"
                style={{ touchAction: "pan-y" }}
                onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
                onPointerMove={(e) => (e.buttons > 0 || e.pointerType === "mouse") && pick(e.clientX, e.currentTarget)}
                onPointerLeave={(e) => e.pointerType === "mouse" && setSel(null)}
              >
                {/* the vertical axis: a faint line and a label at each tick, and a heavier line at zero */}
                {scale?.ticks.map((t) => (
                  <g key={t}>
                    <line x1={PAD.left} x2={PAD.left + plotW} y1={yOf(t)} y2={yOf(t)} stroke="var(--color-slate-200)" strokeWidth={1} />
                    <text x={PAD.left - 4} y={yOf(t)} textAnchor="end" dominantBaseline="middle" fontSize={FONT} fill="var(--color-slate-500)" className="font-mono">
                      {fmtAxisOi(t)}
                    </text>
                  </g>
                ))}

                {/* the touched strike */}
                {selIndex >= 0 && <rect x={PAD.left + slot * selIndex} y={PAD.top} width={slot} height={PAD.plot} fill="var(--color-slate-200)" opacity={0.55} />}

                {/* the at-the-money strike: a faint column behind its bars */}
                {strikes.map((s, i) => s.isAtm && <rect key="atm" data-testid="oi-atm-col" x={PAD.left + slot * i} y={PAD.top} width={slot} height={PAD.plot} fill="var(--color-primary)" opacity={0.1} />)}

                {/* the bars */}
                {strikes.map((s, i) => {
                  const draw = (b: OiBar | null, side: Side) => {
                    if (!b || b.oiChange === 0) return null;
                    const y = yOf(b.oiChange);
                    const h = Math.max(1.5, Math.abs(y - y0)); // a change too small to see still shows, growing away from zero
                    const top = b.oiChange > 0 ? y0 - h : y0;
                    const x = side === "call" ? cx(i) - bw - 0.5 : cx(i) + 0.5;
                    const on = sel?.strike === s.strike && sel.side === side;
                    return (
                      <rect
                        key={side}
                        data-testid={`oi-bar-${s.strike}-${side === "call" ? "CE" : "PE"}`}
                        data-kind={b.kind ?? "none"}
                        data-dir={b.oiChange > 0 ? "up" : "down"}
                        x={x}
                        y={top}
                        width={bw}
                        height={h}
                        rx={Math.min(1.5, bw / 2)}
                        fill={fill(b)}
                        stroke={on ? "var(--color-slate-900)" : "none"}
                        strokeWidth={on ? 1.5 : 0}
                      />
                    );
                  };
                  return (
                    <g key={s.strike}>
                      {draw(s.call, "call")}
                      {draw(s.put, "put")}
                    </g>
                  );
                })}

                {/* zero */}
                <line data-testid="oi-zero" x1={PAD.left} x2={PAD.left + plotW} y1={y0} y2={y0} stroke="var(--color-slate-500)" strokeWidth={1.25} />

                {/* the strikes with the highest call and put open interest among those drawn */}
                {strikes.map((s, i) => (s.mostCallOi ? <g key={`c${s.strike}`} data-testid="oi-tag-call">{pill(i, "C")}</g> : null))}
                {strikes.map((s, i) => (s.mostPutOi ? <g key={`p${s.strike}`} data-testid="oi-tag-put">{pill(i, "P")}</g> : null))}

                {/* the spot */}
                {spotX != null && (
                  <g data-testid="oi-spot">
                    <line x1={spotX} x2={spotX} y1={17} y2={PAD.top + PAD.plot} stroke="var(--color-primary-600)" strokeWidth={1.5} />
                    <rect x={spotLabelX - spotLabelW / 2} y={1} width={spotLabelW} height={17} rx={8.5} fill="var(--color-surface)" stroke="var(--color-primary-600)" strokeWidth={1} />
                    <text x={spotLabelX} y={9.5} textAnchor="middle" dominantBaseline="middle" fontSize={FONT} fontWeight={600} fill="var(--color-slate-900)" className="font-mono">
                      {spotLabel}
                    </text>
                  </g>
                )}

                {/* the strike axis: rotated labels, the ATM strike on a filled tag */}
                {strikes.map((s, i) => {
                  if (!shownLabels.has(i)) return null;
                  const len = String(s.strike).length * CHAR;
                  const base = PAD.top + PAD.plot + 5;
                  return (
                    <g key={s.strike} data-testid={`oi-axis-${s.strike}`} data-atm={s.isAtm ? "1" : undefined}>
                      {s.isAtm && <rect x={cx(i) - 7.5} y={base - 2} width={15} height={len + 10} rx={3} fill="var(--color-primary)" />}
                      <text
                        transform={`translate(${cx(i)},${base + len + 4}) rotate(-90)`}
                        textAnchor="start"
                        dominantBaseline="middle"
                        fontSize={FONT}
                        fontWeight={s.isAtm ? 700 : 500}
                        fill={s.isAtm ? "var(--color-on-primary)" : "var(--color-slate-700)"}
                        className="font-mono"
                      >
                        {s.strike}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </div>
        <p data-testid="oi-readout" aria-live="polite" className="mt-1 min-h-[34px] px-1 pt-1 font-mono text-[11.5px] leading-snug text-slate-700">
          {sel && selStrike ? readoutText(selStrike, sel.side) : <span className="font-sans text-slate-400">Touch or drag across the chart to read a bar: strike, side, open interest change, premium change and state.</span>}
        </p>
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
        <p data-testid="oi-legend-line" className="text-[11px] leading-snug text-slate-400">
          Left bar of a strike is its call, right bar its put. <LearnMore id="oi-change-chart" />
        </p>
      </div>
    </section>
  );
}


/** What the page hands every part of the chart: the rows of the strikes near the money for the window shown, the spot, and how the highest call and put OI are read. */
interface OiParts {
  rows: ChainRow[];
  spot: number;
  levelRule: LevelRule;
}

/** One line of the slim list: the label on the left, the figure on the right (a small note beside it when there is one). */
function FigRow({ testid, label, children, note }: { testid: string; label: string; children: React.ReactNode; note?: string }) {
  return (
    <div data-testid={testid} className="flex items-baseline justify-between gap-3 py-2">
      <span className="text-[12px] text-slate-500">{label}</span>
      <span className="flex min-w-0 flex-wrap items-baseline justify-end gap-x-1.5 text-right">
        {note && <span className="text-[11px] text-slate-400">{note}</span>}
        <span className="font-mono text-[13px] font-semibold text-slate-900">{children}</span>
      </span>
    </div>
  );
}

/** A highest-OI row: the strike, its open interest and how far it is from the spot, the next strike as a smaller line under it. */
function LevelRow({ kind, side, tag, whole }: { kind: "call" | "put"; side: OiLevels["call"] | undefined; tag: string | null; whole: OiLevels["call"] | null }) {
  const top = side?.top ?? null;
  const next = side?.second ?? null;
  // a time window reads the strikes from the window's own minute data; the whole chain as it stands now can name another strike: both are said
  const other = whole?.top && top && whole.top.strike !== top.strike ? whole.top : null;
  return (
    <div data-testid={`oi-highest-${kind}`} className="py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="flex items-center gap-1.5 text-[12px] text-slate-500">
          {kind === "call" ? "Highest call OI" : "Highest put OI"}
          {tag && (
            <span data-testid={`oi-highest-${kind}-tag`} className="rounded bg-slate-100 px-1 py-px text-[11px] font-bold uppercase tracking-wide text-slate-600">
              {tag}
            </span>
          )}
        </span>
        <span className="flex min-w-0 flex-wrap items-baseline justify-end gap-x-2 text-right">
          <span className="font-mono text-[13px] font-semibold text-slate-900">{top ? String(top.strike) : "--"}</span>
          <span className="font-mono text-[11px] text-slate-500">{top ? levelRead(top) : NO_LEVEL_REASON}</span>
        </span>
      </div>
      {next && <div className="mt-0.5 break-words text-right font-mono text-[11px] leading-tight text-slate-500">Next {next.strike} · {levelRead(next)}</div>}
      {other && (
        <div data-testid={`oi-whole-${kind}`} className="mt-0.5 break-words text-right font-mono text-[11px] leading-tight text-slate-400">
          Whole chain now: {other.strike} · {levelRead(other)}
        </div>
      )}
    </div>
  );
}

/**
 * The figures above the chart, as one slim list (label on the left, value on the right, thin lines between): the net call and put open interest change, the
 * spot with the at-the-money strike, and the strikes with the most call and put open interest, said once. A "Market closed" (or "Simulated") chip sits on
 * those two rows only when the figures are not live. `wholeChain` is the same levels read from the whole chain as it stands, for a time window that names another strike.
 */
export function OiFigures({ rows, spot, levelRule, sourceTag = null, wholeChain = null }: OiParts & { sourceTag?: string | null; wholeChain?: OiLevels | null }) {
  const data = useMemo(() => oiChangeChart(rows, spot, BAND, levelRule), [rows, spot, levelRule]);
  if (!data) return null;
  const { overview: ov } = data;
  const tag = sourceTag && sourceTag !== "Live" ? sourceTag : null;
  return (
    <div data-testid="oi-overview" className="rounded-lg border border-slate-200 bg-surface px-3">
      <div className="divide-y divide-slate-100">
        <FigRow testid="oi-net-call" label="Net call OI change" note={ov.callStrikes ? `${ov.callStrikes} strikes` : undefined}>
          {ov.netCallOiChange == null ? "--" : fmtOiChange(ov.netCallOiChange)}
        </FigRow>
        <FigRow testid="oi-net-put" label="Net put OI change" note={ov.putStrikes ? `${ov.putStrikes} strikes` : undefined}>
          {ov.netPutOiChange == null ? "--" : fmtOiChange(ov.netPutOiChange)}
        </FigRow>
        <FigRow testid="oi-spot-atm" label="Spot · ATM strike">
          <span data-testid="oi-spot-fig">{spotText(ov.spot)}</span>
          <span className="font-normal text-slate-400"> · </span>
          <span data-testid="oi-atm-fig">{String(ov.atmStrike)}</span>
        </FigRow>
        <LevelRow kind="call" side={ov.levels?.call} tag={tag} whole={wholeChain?.call ?? null} />
        <LevelRow kind="put" side={ov.levels?.put} tag={tag} whole={wholeChain?.put ?? null} />
      </div>
      {ov.levels && (
        <p data-testid="strip-levels-note" className="border-t border-slate-100 py-2 text-[11px] leading-snug text-slate-500">
          {LEVELS_NOTE} {windowText(ov.levels.window)} <LearnMore id="oi-levels" />
        </p>
      )}
    </div>
  );
}

/**
 * How the strikes divide among the four buildup states, in one block: a bar of the shares, then a row for each state (its colour and name, its share, how many
 * calls and how many puts are in it), the leading state in bold. The share follows the "By contracts / By OI change" switch; the counts are the number of contracts.
 * The footer says how many of the strikes counted were classified.
 */
export function OiStatesBlock({ rows, spot, levelRule, shares, basis, total }: OiParts & { shares: Record<Buildup, number> | null; basis: "contracts" | "oi"; total: BuildupBreakdown["totalContracts"] }) {
  const data = useMemo(() => oiChangeChart(rows, spot, BAND, levelRule), [rows, spot, levelRule]);
  if (!data) return null;
  const { overview: ov } = data;
  const callTotal = stateTotal(ov.calls);
  const putTotal = stateTotal(ov.puts);
  const has = shares != null && total > 0;
  const dominant = has ? BUILDUP_ORDER.reduce((a, k) => (shares[k] > shares[a] ? k : a), BUILDUP_ORDER[0]) : null;
  const COLS = "grid-cols-[minmax(0,1fr)_52px_48px_44px]";
  return (
    <div data-testid="oi-states" className="overflow-hidden rounded-lg border border-slate-200 bg-surface">
      {has && (
        <div className="px-3 pt-3">
          <div
            data-testid="oi-share-bar"
            className="flex h-2.5 w-full gap-px overflow-hidden rounded-full bg-slate-100"
            role="img"
            aria-label={BUILDUP_ORDER.map((k) => `${BUILDUP_META[k].label} ${shares[k].toFixed(0)} percent`).join(", ")}
          >
            {BUILDUP_ORDER.map((k) =>
              shares[k] > 0 ? <div key={k} className={BUILDUP_META[k].swatch} style={{ width: `${shares[k]}%` }} title={`${BUILDUP_META[k].label}: ${shares[k].toFixed(1)}%`} /> : null
            )}
          </div>
        </div>
      )}
      <div className={"mt-2 grid items-center border-y border-slate-200 bg-slate-50 px-3 py-1 text-[10px] font-semibold uppercase tracking-normal text-slate-500 " + COLS}>
        <span>State</span>
        <span className="text-right">Share</span>
        <span className="text-right">Calls</span>
        <span className="text-right">Puts</span>
      </div>
      {BUILDUP_ORDER.map((k) => {
        const lead = k === dominant;
        return (
          <div key={k} data-testid={`oi-state-${k}`} data-leading={lead ? "1" : undefined} className={"grid min-h-[32px] items-center border-b border-slate-100 px-3 text-[12px] last:border-b-0 " + COLS}>
            <span className={"flex min-w-0 items-center gap-1.5 " + (lead ? "font-bold text-slate-900" : "text-slate-700")}>
              <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: `rgb(${tintRgb(k)} / 0.92)` }} aria-hidden />
              <span className="min-w-0 break-words">{BUILDUP_META[k].label}</span>
              <span className="shrink-0 font-mono text-[10px] font-medium text-slate-400">{BUILDUP_META[k].code}</span>
            </span>
            <span data-testid={`oi-state-${k}-share`} className={"text-right font-mono " + (lead ? "font-bold text-slate-900" : "font-medium text-slate-700")}>
              {has ? `${shares[k].toFixed(0)}%` : "--"}
            </span>
            <span data-testid={`oi-state-${k}-calls`} className="text-right font-mono font-semibold text-slate-900">{ov.calls[k]}</span>
            <span data-testid={`oi-state-${k}-puts`} className="text-right font-mono font-semibold text-slate-900">{ov.puts[k]}</span>
          </div>
        );
      })}
      <div className={"grid min-h-[26px] items-center border-t border-slate-200 bg-slate-50 px-3 text-[11px] text-slate-500 " + COLS}>
        <span className="col-span-2">Strikes classified</span>
        <span className="text-right font-mono">{callTotal}/{ov.callStrikes}</span>
        <span className="text-right font-mono">{putTotal}/{ov.putStrikes}</span>
      </div>
      {has && (
        <p className="px-3 py-1.5 text-[11px] leading-snug text-slate-400">
          {basis === "contracts" ? "Share of liquid contracts in each class." : "Share of the total open interest moved, so heavier positioning counts for more."}
        </p>
      )}
    </div>
  );
}
