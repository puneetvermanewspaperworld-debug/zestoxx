/**
 * The time axis of the chart draws each label centred on its bar. The label nearest the left edge of the plot, if its centre is closer to the edge than
 * half its width, is cut off by the canvas ("Oct" reads "ct", "09:30" reads ")9:30"); so is the one nearest the right edge, where the price axis begins
 * ("13:30" reads "13:3"). The library does not move them, so the chart asks here, label by label: a label that would not fit is dropped (drawn as
 * nothing) instead of being shown cut.
 */

/** the library's kinds of tick mark, in its own order: Year, Month, DayOfMonth, Time, TimeWithSeconds */
export type TickKind = number;

/**
 * Half the width, in px, of a label of each kind at the chart's 12 px text (bold for a year or a month), a little over so that a label is
 * dropped rather than touched by the edge: "2026", "Nov", "16", "09:30", "09:30:15".
 */
const HALF_WIDTH_BY_KIND = [18, 17, 11, 21, 28];
/** the space kept between a label and the edge, in px */
const EDGE_MARGIN = 2;
/** half the width of a character of the chart's text, in px, for a label whose text is known (a Renko or Line Break brick's date) */
const HALF_CHAR = 3.8;

/** Half the width of a label: from its text when it is known, else from the kind of tick mark. */
export function labelHalfWidth(kind: TickKind, text?: string | null): number {
  if (text) return Math.ceil(text.length * HALF_CHAR);
  return HALF_WIDTH_BY_KIND[kind] ?? HALF_WIDTH_BY_KIND[HALF_WIDTH_BY_KIND.length - 1];
}

/** Whether a label centred at `x` (px from the left edge of the plot) would be cut by that edge. An unknown position is never a reason to drop one. */
export function clippedAtLeft(x: number | null | undefined, kind: TickKind, text?: string | null): boolean {
  if (x === null || x === undefined || !Number.isFinite(x)) return false;
  return x - labelHalfWidth(kind, text) < EDGE_MARGIN;
}

/** Whether a label centred at `x` would be cut by the right edge of the plot (`plotWidth` px wide: where the price axis begins). An unknown position or width never is. */
export function clippedAtRight(x: number | null | undefined, plotWidth: number | null | undefined, kind: TickKind, text?: string | null): boolean {
  if (x === null || x === undefined || !Number.isFinite(x)) return false;
  if (plotWidth === null || plotWidth === undefined || !Number.isFinite(plotWidth) || plotWidth <= 0) return false;
  return x + labelHalfWidth(kind, text) > plotWidth - EDGE_MARGIN;
}

/**
 * What the chart's tick formatter answers: the label's own text, `null` (the library's default text) when there is none, or "" (nothing is drawn)
 * when it would be cut by the left edge or, when the plot's width is given, by the right one.
 */
export function edgeSafeLabel(x: number | null | undefined, kind: TickKind, text: string | null, plotWidth?: number | null): string | null {
  return clippedAtLeft(x, kind, text) || clippedAtRight(x, plotWidth, kind, text) ? "" : text;
}
