import { test, expect, type Page } from "@playwright/test";
import { phone } from "./action-helpers";
import { openTrade } from "./chart-helpers";

/**
 * Two small things on the phone chart, at 360 and 390 px in the light, dark and colour-blind looks:
 *  1. An index has no volume. The studies that need it (Volume, OBV, A/D, VWAP) say "Requires volume" in the legend, at the phone's text size, and nowhere else:
 *     no second note at the bottom of the chart, no pane for them, and nothing written over the time axis.
 *  2. The first label of the time axis is never cut by the left edge of the chart ("ct" for "Oct", ")9:30"): it is dropped when it cannot fit.
 * The mocked clock is Wed 11 Nov 2026, 13:50 IST. Screenshots go to test-results/ only.
 */
const look = (l: "light" | "dark" | "colour-blind") => (p: Page) =>
  p.addInitScript((x) => localStorage.setItem("zestoxx:theme:v1", JSON.stringify(x === "dark" ? { v: 1, mode: "dark" } : x === "colour-blind" ? { v: 1, mode: "light", cb: true, colourBlind: true } : { v: 1, mode: "light" })), l);

const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;

/** the chart as it was left on this device: the four studies that need volume (and nothing else) */
const NEEDING_VOLUME = ["volume", "obv", "ad", "vwap"];
const seedVolumeStudies = (p: Page) =>
  p.addInitScript((ids) => localStorage.setItem("zestoxx:chart-settings:v1", JSON.stringify({ studies: ids.map((id, i) => ({ uid: i + 1, id, params: {} })) })), NEEDING_VOLUME);

const pickInterval = async (page: Page, id: string) => {
  await page.getByTestId("interval-button").click();
  await page.getByTestId(`interval-${id}`).click();
  await page.waitForTimeout(1200);
};
interface Plotted { id: string; available: boolean; reason: string | null; pane: number | null }
const plotted = async (page: Page): Promise<Plotted[]> => JSON.parse((await page.getByTestId("trade-chart").getAttribute("data-studies")) ?? "[]");

/** every piece of text on the chart screen's plot area (not in the Studies sheet or the bars) that lies, even in part, over the time axis */
const textOverTimeAxis = (page: Page) =>
  page.evaluate(() => {
    const chart = document.querySelector('[data-testid="trade-chart"]') as HTMLElement;
    const root = chart.parentElement!; // the box the chart and everything floating over it share
    const cr = chart.getBoundingClientRect();
    const axis = { top: cr.bottom - Number(chart.dataset.timeAxisHeight), bottom: cr.bottom };
    const over: string[] = [];
    root.querySelectorAll("*").forEach((el) => {
      if (chart.contains(el)) return;
      const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== "");
      if (!own) return;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      if (r.bottom > axis.top + 0.5 && r.top < axis.bottom - 0.5) over.push(`${(el.textContent ?? "").trim()} @${Math.round(r.top)}-${Math.round(r.bottom)} (axis ${Math.round(axis.top)}-${Math.round(axis.bottom)})`);
    });
    return { axisHeight: Number(chart.dataset.timeAxisHeight), over };
  });

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("an index says 'Requires volume' in the legend only: no note at the bottom, no pane, nothing over the time axis", async ({ page }, testInfo) => {
        await look(l)(page);
        await seedVolumeStudies(page);
        await openTrade(page, "NIFTY50");
        await pickInterval(page, "5m");
        await expect(page.getByTestId("volume-note")).toHaveCount(0);
        // the legend says it for each of the four, at the phone's text size (12 px at least), and the studies are not plotted
        const legend = page.locator('[data-testid^="legend-reason-"]');
        await expect(legend).toHaveCount(4);
        for (let i = 0; i < 4; i++) {
          await expect(legend.nth(i)).toHaveText("Requires volume");
          expect(await legend.nth(i).evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(12);
        }
        const studies = await plotted(page);
        expect(studies.map((s) => s.id)).toEqual(NEEDING_VOLUME);
        for (const s of studies) {
          expect(s.available, s.id).toBe(false);
          expect(s.reason, s.id).toBe("Requires volume");
          expect(s.pane, `${s.id} has no pane`).toBeNull();
        }
        expect(JSON.parse((await page.getByTestId("trade-chart").getAttribute("data-series")) ?? "{}").volume).toBe(0);
        // "Requires volume" is written once for each study, in the legend: nowhere else on the chart
        expect(await page.getByTestId("chart-with-tools").getByText("Requires volume", { exact: true }).count()).toBe(4);
        // and no text of the chart's own lies over the time axis
        const t = await textOverTimeAxis(page);
        expect(t.axisHeight).toBeGreaterThan(15);
        expect(t.over, "text over the time axis").toEqual([]);
        await page.getByTestId("chart-with-tools").screenshot({ path: testInfo.outputPath(`index-${w}-${l}.png`) });
      });
    });
  }
}

/**
 * Whether anything is drawn in the leftmost or the rightmost two pixels of the time axis's text rows: a label the edge (or, at the right, the price axis) has cut leaves ink there.
 * `inked` counts the pixels in the text rows over the whole width, so a blank axis cannot pass for an uncut one.
 */
const axisInk = (page: Page) =>
  page.evaluate(() => {
    const chart = document.querySelector('[data-testid="trade-chart"]') as HTMLElement;
    const axisH = Number(chart.dataset.timeAxisHeight);
    const cr = chart.getBoundingClientRect();
    let left = 0;
    let right = 0;
    let inked = 0;
    let canvases = 0;
    chart.querySelectorAll("canvas").forEach((c) => {
      const r = c.getBoundingClientRect();
      if (r.height > axisH + 2 || Math.abs(r.bottom - cr.bottom) > 2 || Math.abs(r.left - cr.left) > 2) return;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      canvases++;
      const k = c.width / r.width;
      const y0 = Math.round(8 * k); // under the tick marks
      const rows = c.height - y0;
      const all = ctx.getImageData(0, y0, c.width, rows).data;
      for (let i = 3; i < all.length; i += 4) if (all[i] > 0) inked++;
      const edge = ctx.getImageData(0, y0, Math.max(1, Math.round(2 * k)), rows).data;
      for (let i = 3; i < edge.length; i += 4) if (edge[i] > 0) left++;
      const far = ctx.getImageData(c.width - Math.max(1, Math.round(2 * k)), y0, Math.max(1, Math.round(2 * k)), rows).data;
      for (let i = 3; i < far.length; i += 4) if (far[i] > 0) right++;
    });
    return { canvases, inked, left, right };
  });

const CONFIGS = [
  { symbol: "NIFTY50", interval: "5m" },
  { symbol: "RELIANCE", interval: "15m" },
  { symbol: "RELIANCE", interval: "" }, // the daily chart
] as const;

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    for (const c of CONFIGS) {
      test.describe(`${w}x${h}, ${l}`, () => {
        test.use(phone(w, h));

        test(`no label of the time axis is cut by the left edge or by the price axis at the right: ${c.symbol} ${c.interval || "daily"}, as it opens and as it is panned`, async ({ page }, testInfo) => {
          await look(l)(page);
          await openTrade(page, c.symbol);
          if (c.interval) await pickInterval(page, c.interval);
          await page.waitForTimeout(500);
          const chart = (await page.getByTestId("trade-chart").boundingBox())!;
          const first = await axisInk(page);
          expect(first.canvases, "the time axis was found").toBeGreaterThan(0);
          expect(first.inked, "the axis has labels").toBeGreaterThan(20);
          expect(first.left, "opens with no label cut by the left edge").toBe(0);
          expect(first.right, "opens with no label cut by the price axis").toBe(0);
          // pan a bar or two at a time: every label crosses the edge in turn
          await page.mouse.move(chart.x + chart.width / 2, chart.y + chart.height / 3);
          for (let step = 0; step < 14; step++) {
            await page.mouse.wheel(24, 0);
            await page.waitForTimeout(120);
            const now = await axisInk(page);
            expect(now.left, `panned by ${step + 1} steps: no label cut by the left edge`).toBe(0);
            expect(now.right, `panned by ${step + 1} steps: no label cut by the price axis`).toBe(0);
          }
          // and back the other way, a bar or two at a time: every label crosses the right edge in turn
          for (let step = 0; step < 28; step++) {
            await page.mouse.wheel(-24, 0);
            await page.waitForTimeout(120);
            const now = await axisInk(page);
            expect(now.left, `panned back by ${step + 1} steps: no label cut by the left edge`).toBe(0);
            expect(now.right, `panned back by ${step + 1} steps: no label cut by the price axis`).toBe(0);
          }
          await page.screenshot({ path: testInfo.outputPath(`axis-${c.symbol}-${c.interval || "1D"}-${w}-${l}.png`), clip: { x: chart.x, y: chart.y + chart.height - 40, width: chart.width, height: 40 } });
        });
      });
    }
  }
}
