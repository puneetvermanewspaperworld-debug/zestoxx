import { toChartSeconds } from "../chart/intervals";
import { THEMES, type ThemeId } from "../chart/theme";
import { DIRECTION } from "../theme/tokens";
import { sma } from "./indicators";
import { PIVOT_ORDER, pivotValue } from "./pivots";
import { fmtClock, fmtDay } from "./freshness";
import { istDay } from "./pivots";
import type { Analysis } from "./analyze";
import type { Frame } from "./frames";

/**
 * What the small candle chart at the top of the Technicals page draws, worked out from the page's own analysis (the candles it already holds: no request of
 * its own), and the words that say what is drawn. Pure: no chart library and no DOM, so a test can read it. The chart component only turns it into series.
 */
export interface ChartCandle {
  /** seconds on the chart's clock: IST-shifted, the same shift the Trade chart uses */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** the bar still in progress: drawn paler, and in no average or range */
  forming: boolean;
}

export interface ChartAverage {
  len: number;
  points: { time: number; value: number }[];
  /** the value at the last closed bar; null when there are too few bars to have one */
  last: number | null;
}

export interface ChartModel {
  candles: ChartCandle[];
  /** closed bars: the ones every line is worked out from */
  closedBars: number;
  averages: ChartAverage[];
  /** the highest high and lowest low of the last 20 closed bars; null with fewer than 20 */
  range: { high: number; low: number } | null;
  pivots: { name: string; value: number }[];
  pivotDate: string | null;
  forming: boolean;
}

export const AVERAGE_LENGTHS = [5, 20, 50, 200] as const;
/** how many bars are in view when the chart opens: the latest ones, so a phone can read them */
export const VISIBLE_BARS = 60;

export function chartModel(a: Analysis): ChartModel {
  const closes = a.closed.map((b) => b.c);
  const averages: ChartAverage[] = AVERAGE_LENGTHS.map((len) => {
    const s = sma(closes, len);
    const points: ChartAverage["points"] = [];
    s.forEach((v, i) => {
      if (v !== null) points.push({ time: toChartSeconds(a.closed[i].t), value: v });
    });
    return { len, points, last: s.length ? s[s.length - 1] : null };
  });
  return {
    candles: a.bars.map((b, i) => ({ time: toChartSeconds(b.t), open: b.o, high: b.h, low: b.l, close: b.c, forming: a.fresh.forming && i === a.bars.length - 1 })),
    closedBars: a.closed.length,
    averages,
    range: a.watch.enough && a.watch.high !== null && a.watch.low !== null ? { high: a.watch.high, low: a.watch.low } : null,
    pivots: a.pivots ? PIVOT_ORDER.map((name) => ({ name, value: pivotValue(a.pivots!.levels, name) })) : [],
    pivotDate: a.pivots ? a.pivots.period.date : null,
    forming: a.fresh.forming,
  };
}

/** The least gap, in pixels, between two tags on the price axis: a tag is about 16 px tall, so a closer pair would sit on each other. */
export const TAG_GAP_PX = 20;
/** The least gap between a plain axis number and a tag before the number is left out. */
export const NUMBER_GAP_PX = 14;

export interface TagInput {
  id: string;
  title: string;
  /** where the line is on the chart, in pixels from the top; null when the chart cannot say (the line is out of view) */
  y: number | null;
}
export interface TagOutput {
  id: string;
  /** the words on the tag: when lines are merged, the first one's tag carries every name */
  title: string;
  /** false for a tag that is folded into a neighbour's */
  show: boolean;
}

/**
 * Which price tags to show when several levels sit close together on the axis. A line within TAG_GAP_PX of the one above it is kept (it is still drawn) but its
 * tag is folded into that line's: "R1 · 20-bar high". The tags come in order of importance, so the first of a group keeps its place on the axis; a group of
 * more than three names shows two and a count. A line the chart cannot place keeps its own tag.
 */
export function tagLayout(tags: readonly TagInput[], gap: number = TAG_GAP_PX): TagOutput[] {
  const out = new Map<string, TagOutput>();
  const placed = tags.map((t, order) => ({ t, order })).filter((x) => x.t.y !== null).sort((a, b) => (a.t.y as number) - (b.t.y as number) || a.order - b.order);
  const groups: { t: TagInput; order: number }[][] = [];
  for (const x of placed) {
    const g = groups[groups.length - 1];
    if (g && (x.t.y as number) - (g[g.length - 1].t.y as number) < gap) g.push(x);
    else groups.push([x]);
  }
  for (const g of groups) {
    const byImportance = [...g].sort((a, b) => a.order - b.order);
    const names = byImportance.map((x) => x.t.title);
    const title = names.length <= 3 ? names.join(" · ") : `${names.slice(0, 2).join(" · ")} +${names.length - 2}`;
    byImportance.forEach((x, i) => out.set(x.t.id, { id: x.t.id, title: i === 0 ? title : x.t.title, show: i === 0 }));
  }
  return tags.map((t) => out.get(t.id) ?? { id: t.id, title: t.title, show: true });
}

/** Whether a plain axis number at `y` would sit under or against a tag at one of `tagYs`. */
export const numberHidden = (y: number | null, tagYs: readonly number[], gap: number = NUMBER_GAP_PX): boolean => y !== null && tagYs.some((t) => Math.abs(t - y) < gap);

export interface Show {
  averages: boolean;
  pivots: boolean;
  range: boolean;
}
export const DEFAULT_SHOW: Show = { averages: true, pivots: false, range: false };

const px = (n: number): string => n.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });

/** The names of the overlays that are switched on, in a fixed order: for a test and for a data attribute. */
export const drawnNames = (s: Show): string[] => (["averages", "pivots", "range"] as const).filter((k) => s[k]);

/** In plain words, what the chart shows right now: for a screen reader and for a test. */
export function chartSummary(m: ChartModel, show: Show, frame: Frame): string {
  const parts: string[] = [];
  if (m.candles.length === 0) return "Candle chart: there are no candles to draw.";
  // (the chart's clock is IST-shifted: the real moment is the shifted one less the shift)
  const real = (t: number) => t * 1000 - 19_800_000;
  const stamp = (t: number) => `${fmtDay(istDay(real(t)))}${frame.barSeconds ? ` ${fmtClock(real(t))}` : ""}`;
  parts.push(`Candle chart, ${frame.label} candles: ${m.candles.length} from ${stamp(m.candles[0].time)} to ${stamp(m.candles[m.candles.length - 1].time)}${m.forming ? "; the last one is still forming and is paler" : ""}.`);
  if (show.averages) {
    const drawn = m.averages.filter((x) => x.last !== null);
    const missing = m.averages.filter((x) => x.last === null);
    parts.push(
      drawn.length ? `Averages drawn: ${drawn.map((x) => `${x.len}-bar ${px(x.last as number)}`).join(", ")} (at the last closed bar).` : "No average can be drawn yet."
    );
    if (missing.length) parts.push(`Not drawn, too few closed bars (${m.closedBars}): ${missing.map((x) => `${x.len}-bar`).join(", ")}.`);
  }
  if (show.range) parts.push(m.range ? `20-bar range drawn: high ${px(m.range.high)}, low ${px(m.range.low)} (last 20 closed bars).` : `20-bar range not drawn: needs 20 closed bars, has ${m.closedBars}.`);
  if (show.pivots) {
    parts.push(
      m.pivots.length
        ? `Pivot levels drawn, from ${fmtDay(m.pivotDate as string)}: ${[...m.pivots].reverse().map((p) => `${p.name} ${px(p.value)}`).join(", ")}. A level outside the price range in view is not visible.`
        : "Pivot levels not drawn: there is no day to work them from."
    );
  }
  if (!show.averages && !show.range && !show.pivots) parts.push("No lines are switched on.");
  return parts.join(" ");
}

export interface ChartColors {
  background: string;
  text: string;
  grid: string;
  border: string;
  up: string;
  down: string;
  /** the average lines, by length */
  average: Record<number, string>;
  range: string;
  pivot: string;
}

/** Colours for a chart in the light or the dark look, and the colour-blind look (blue and orange for up and down) on either. */
export function chartColors(mode: ThemeId, colourBlind: boolean): ChartColors {
  const t = THEMES[mode];
  const d = DIRECTION[colourBlind ? "cb" : "normal"][mode];
  return {
    background: t.background,
    text: t.text,
    grid: t.grid,
    border: t.border,
    up: d.up,
    down: d.down,
    // none of the four is a red, a green, a blue-against-orange pair: they tell the averages apart for anyone, and each reads against the chart's background
    average: mode === "dark" ? { 5: "#fbbf24", 20: "#60a5fa", 50: "#c4b5fd", 200: "#94a3b8" } : { 5: "#b45309", 20: "#2563eb", 50: "#7c3aed", 200: "#475569" },
    range: t.crosshair,
    pivot: t.muted,
  };
}
