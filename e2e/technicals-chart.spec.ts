import { expect, test, type Page } from "@playwright/test";
import { openApp, phone } from "./action-helpers";
import { candlesFor, dailyScenario, intradayScenario, runScenario } from "./technicals-fixtures";
import { withTheme } from "./theme-helpers";
import { BRAND, CHART_LINES, DIRECTION } from "../lib/theme/tokens";

/**
 * The small candle chart at the top of Technicals, on the hand-built candle feed of technicals-fixtures.ts. The chart is a canvas, so what it draws is read two
 * ways: its own words (tech-chart-summary: what a screen reader gets) and, for colours, the pixels of the canvas.
 */
const OPEN_DAY = "2026-11-11";
const fmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const rows = dailyScenario(OPEN_DAY); // 261 bars; the last (today) is still forming at 13:50, so 260 are closed
const closes = rows.map((r) => r[4]);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const closed = rows.slice(0, -1);

const summary = async (page: Page) => (await page.getByTestId("tech-chart-summary").textContent())!.replace(/\s+/g, " ");
const open = (page: Page, answer: (symbol: string, interval: string, range: string) => number[][] = () => rows) => openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, answer));

/** how many pixels of the chart's canvases are near `hex` (opaque, within `tol` on each channel) */
const countNear = (page: Page, hex: string, tol = 40) =>
  page.evaluate(
    ([h, t]) => {
      const n = parseInt(h.slice(1), 16);
      const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      let count = 0;
      for (const c of document.querySelectorAll('[data-testid="tech-chart"] canvas')) {
        const cv = c as HTMLCanvasElement;
        const ctx = cv.getContext("2d");
        if (!ctx || cv.width === 0) continue;
        const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && Math.abs(d[i] - r) <= t && Math.abs(d[i + 1] - g) <= t && Math.abs(d[i + 2] - b) <= t) count++;
      }
      return count;
    },
    [hex, tol] as const
  );

/** one finger from `from` to `to`, as real touch events */
async function swipe(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 12) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", p?: { x: number; y: number }) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 1 }] : [] });
  await touch("touchStart", from);
  for (let s = 1; s <= steps; s++) {
    await touch("touchMove", { x: from.x + ((to.x - from.x) * s) / steps, y: from.y + ((to.y - from.y) * s) / steps });
    await page.waitForTimeout(12);
  }
  await touch("touchEnd");
  await page.waitForTimeout(350);
}

for (const [w, h] of [[360, 780], [390, 844]] as const) {
  test.describe(`technicals chart at ${w}`, () => {
    test.use(phone(w, h));

    test("a candle chart about 220 px tall sits at the top, with only the averages drawn, and says what it drew", async ({ page }) => {
      await open(page);
      const chart = page.getByTestId("tech-chart");
      await expect(chart.locator("canvas").first()).toBeVisible();
      const box = (await chart.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(218);
      expect(box.height).toBeLessThanOrEqual(222);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(w);
      // at the top: the chart card comes before the counts
      const [c, n] = [await page.getByTestId("tech-chart-card").boundingBox(), await page.getByTestId("tech-counts").boundingBox()];
      expect(c!.y).toBeLessThan(n!.y);
      // only the averages are on
      await expect(page.getByTestId("chart-chip-averages")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("chart-chip-pivots")).toHaveAttribute("aria-pressed", "false");
      await expect(page.getByTestId("chart-chip-range")).toHaveAttribute("aria-pressed", "false");
      await expect(chart).toHaveAttribute("data-drawn", "averages");
      await expect(chart).toHaveAttribute("data-bars", "261");
      const s = await summary(page);
      expect(s).toMatch(/^Candle chart, 1D candles: 261 from \d+ \w+ 2025 to 11 Nov 2026; the last one is still forming and is paler\./);
      // the averages are those of the 260 closed bars, not of the forming one
      const avg = (n: number) => fmt(mean(closed.slice(-n).map((r) => r[4])));
      expect(s).toContain(`Averages drawn: 5-bar ${avg(5)}, 20-bar ${avg(20)}, 50-bar ${avg(50)}, 200-bar ${avg(200)} (at the last closed bar).`);
      expect(s).not.toMatch(/Pivot|range/);
      await expect(page.getByTestId("tech-chart-legend")).toContainText("Paler candle: still forming");
      for (const len of [5, 20, 50, 200]) await expect(page.getByTestId(`legend-avg-${len}`)).toBeVisible();
      expect(closes.length).toBe(261);
    });

    test("the chips add and take away the pivot levels, the 20-bar range and the averages", async ({ page }) => {
      await open(page);
      await page.getByTestId("chart-chip-pivots").click();
      await expect(page.getByTestId("tech-chart")).toHaveAttribute("data-drawn", "averages,pivots");
      // the levels of the day before today (10 Nov: high 1,024, low 1,009, close 1,018), as the pivot card has them
      expect(await summary(page)).toContain("Pivot levels drawn, from 10 Nov 2026: R3 1,040.00, R2 1,032.00, R1 1,025.00, P 1,017.00, S1 1,010.00, S2 1,002.00, S3 995.00.");
      await expect(page.getByTestId("legend-pivots")).toBeVisible();
      await page.getByTestId("chart-chip-range").click();
      await expect(page.getByTestId("tech-chart")).toHaveAttribute("data-drawn", "averages,pivots,range");
      const last20 = closed.slice(-20);
      const hi = Math.max(...last20.map((r) => r[2]));
      const lo = Math.min(...last20.map((r) => r[3]));
      expect(await summary(page)).toContain(`20-bar range drawn: high ${fmt(hi)}, low ${fmt(lo)} (last 20 closed bars).`);
      await expect(page.getByTestId("legend-range")).toBeVisible();
      // the page's own breakout watch says the same numbers
      await expect(page.getByTestId("watch-high")).toContainText(fmt(hi));
      await page.getByTestId("chart-chip-averages").click();
      await expect(page.getByTestId("tech-chart")).toHaveAttribute("data-drawn", "pivots,range");
      expect(await summary(page)).not.toContain("Averages drawn");
      await expect(page.getByTestId("legend-avg-5")).toHaveCount(0);
      await page.getByTestId("chart-chip-pivots").click();
      await page.getByTestId("chart-chip-range").click();
      await expect(page.getByTestId("tech-chart")).toHaveAttribute("data-drawn", "");
      expect(await summary(page)).toContain("No lines are switched on.");
    });

    test("with the market shut the pivot lines are the next session's, and the chart says so", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, async (p) => {
        await candlesFor(p, () => dailyScenario("2026-11-13"));
        await p.clock.setSystemTime(new Date("2026-11-15T12:00:00+05:30"));
      });
      await page.getByTestId("chart-chip-pivots").click();
      expect(await summary(page)).toContain("Pivot levels drawn, from 13 Nov 2026: R3 1,072.33, R2 1,056.67, R1 1,048.33, P 1,032.67, S1 1,024.33, S2 1,008.67, S3 1,000.33.");
      expect(await summary(page)).not.toContain("still forming"); // the market is shut: every candle is a whole one
    });

    test("too few bars: the lines that cannot be worked out are not drawn, and the words say how many bars there are", async ({ page }) => {
      await open(page, () => rows.slice(-12));
      await page.getByTestId("chart-chip-range").click();
      const s = await summary(page);
      expect(s).toContain("Candle chart, 1D candles: 12 from");
      expect(s).toContain("Averages drawn: 5-bar");
      expect(s).toContain("Not drawn, too few closed bars (11): 20-bar, 50-bar, 200-bar.");
      expect(s).toContain("20-bar range not drawn: needs 20 closed bars, has 11.");
      await expect(page.getByTestId("legend-avg-20")).toHaveCount(0);
      await expect(page.getByTestId("legend-range")).toHaveCount(0);
    });

    test("an intraday frame draws its own candles on the IST clock, and changes back to the daily ones", async ({ page }) => {
      await open(page, (_s, i) => (i === "1D" ? rows : intradayScenario(300, 5, OPEN_DAY, 13 * 60 + 45)));
      await page.getByTestId("tf-5m").click();
      await expect(page.getByTestId("tf-5m")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("tech-chart")).toHaveAttribute("data-bars", "354"); // four whole days of 75 bars, and 54 on the fifth, the last opening at 13:40
      const s = await summary(page);
      // the last candle opened at 13:40 Indian time: not 08:10 (UTC) and not 19:10
      expect(s).toMatch(/^Candle chart, 5m candles: 354 from \d+ \w+ 2026 09:15 to 11 Nov 2026 13:40\./);
      await expect(page.getByTestId("tech-chart").locator("canvas").first()).toBeVisible();
      await page.getByTestId("tf-1D").click();
      await expect(page.getByTestId("tech-chart")).toHaveAttribute("data-bars", "261");
      expect(await summary(page)).toMatch(/^Candle chart, 1D candles: 261/);
    });

    test("a vertical swipe on the chart scrolls the page; a sideways drag moves the chart", async ({ page }) => {
      await open(page);
      const chart = page.getByTestId("tech-chart");
      await expect(chart.locator("canvas").first()).toBeVisible();
      // nothing in the chart takes the touch from the page
      const touchActions = await chart.evaluate((el) => [el, ...el.querySelectorAll("*")].map((n) => getComputedStyle(n).touchAction).filter((t) => t === "none"));
      expect(touchActions).toEqual([]);
      await expect(chart).toHaveAttribute("data-vert-touch-drag", "false");
      const content = page.getByTestId("app-content");
      await content.evaluate((el) => (el.scrollTop = 0));
      await chart.scrollIntoViewIfNeeded();
      await content.evaluate((el) => (el.scrollTop = 0));
      const box = (await chart.boundingBox())!;
      const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const before = await content.evaluate((el) => el.scrollTop);
      await swipe(page, mid, { x: mid.x + 6, y: mid.y - 120 });
      const after = await content.evaluate((el) => el.scrollTop);
      expect(after, "the page moved with the swipe").toBeGreaterThan(before + 40);
      // a sideways drag moves the chart: the picture changes
      await content.evaluate((el) => (el.scrollTop = 0));
      const box2 = (await chart.boundingBox())!;
      const y = box2.y + box2.height / 2;
      const pic = await chart.screenshot();
      await swipe(page, { x: box2.x + 80, y }, { x: box2.x + box2.width - 60, y });
      expect(Buffer.compare(pic, await chart.screenshot()), "the chart moved").not.toBe(0);
    });

    test("it fits the screen: nothing sideways, the chips are 44 px tall, the chart is inside the card", async ({ page }) => {
      await open(page);
      await page.getByTestId("chart-chip-pivots").click();
      await page.getByTestId("chart-chip-range").click();
      await expect(page.getByTestId("tech-chart").locator("canvas").first()).toBeVisible();
      const over = await page.evaluate(() => {
        const c = document.querySelector('[data-testid="app-content"]')!;
        return { doc: document.documentElement.scrollWidth, win: window.innerWidth, content: c.scrollWidth, contentW: c.clientWidth };
      });
      expect(over.doc).toBeLessThanOrEqual(over.win);
      expect(over.content).toBeLessThanOrEqual(over.contentW);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll('[data-testid="technicals"] button, [data-testid="technicals"] summary')]
          .map((b) => ({ id: b.getAttribute("data-testid") ?? b.textContent?.trim().slice(0, 30), h: b.getBoundingClientRect().height, w: b.getBoundingClientRect().width }))
          .filter((b) => b.h < 43.5 || b.w < 43.5)
      );
      expect(small).toEqual([]);
      const [card, chart, legend] = await Promise.all(["tech-chart-card", "tech-chart", "tech-chart-legend"].map(async (id) => (await page.getByTestId(id).boundingBox())!));
      expect(chart.x).toBeGreaterThanOrEqual(card.x);
      expect(chart.x + chart.width).toBeLessThanOrEqual(card.x + card.width + 0.5);
      expect(legend.x + legend.width).toBeLessThanOrEqual(w);
      const chips = await page.getByTestId("chart-chips").boundingBox();
      expect(chips!.x + chips!.width).toBeLessThanOrEqual(w);
    });

    test("screenshots for the report", async ({ page }) => {
      await open(page);
      await expect(page.getByTestId("tech-chart").locator("canvas").first()).toBeVisible();
      const SHOTS = "test-results/technicals-chart";
      await page.waitForTimeout(400);
      await page.getByTestId("tech-chart-card").screenshot({ path: `${SHOTS}/default-${w}.png` });
      await page.getByTestId("chart-chip-pivots").click();
      await page.getByTestId("chart-chip-range").click();
      await page.waitForTimeout(400);
      await page.getByTestId("tech-chart-card").screenshot({ path: `${SHOTS}/all-on-${w}.png` });
      await page.screenshot({ path: `${SHOTS}/page-${w}.png` });
    });
  });
}

test.describe("technicals chart colours", () => {
  test.use(phone(390, 844));

  test("light look: the chart is in the light colours, with the normal up and down", async ({ page }) => {
    await open(page);
    const chart = page.getByTestId("tech-chart");
    await expect(chart.locator("canvas").first()).toBeVisible();
    await expect(chart).toHaveAttribute("data-theme", "light");
    await expect(chart).toHaveAttribute("data-colour-blind", "false");
    await expect(chart).toHaveAttribute("data-up", DIRECTION.normal.light.up);
    await expect(chart).toHaveAttribute("data-down", DIRECTION.normal.light.down);
    await page.waitForTimeout(300);
    expect(await countNear(page, DIRECTION.normal.light.up, 24), "up candles drawn").toBeGreaterThan(20);
    expect(await countNear(page, DIRECTION.normal.light.down, 24), "down candles drawn").toBeGreaterThan(20);
  });

  test("dark look: dark chart colours, a card that is dark, and the candles and average lines readable on it", async ({ page }) => {
    await withTheme(page, { mode: "dark" });
    await open(page);
    const chart = page.getByTestId("tech-chart");
    await expect(chart.locator("canvas").first()).toBeVisible();
    await expect(chart).toHaveAttribute("data-theme", "dark");
    await expect(chart).toHaveAttribute("data-background", BRAND.charcoal);
    const bg = await page.getByTestId("tech-chart-card").evaluate((el) => getComputedStyle(el).backgroundColor.match(/\d+/g)!.map(Number));
    expect(bg[0] + bg[1] + bg[2], "the card is dark").toBeLessThan(200);
    await page.waitForTimeout(300);
    expect(await countNear(page, DIRECTION.normal.dark.up, 24)).toBeGreaterThan(20);
    expect(await countNear(page, DIRECTION.normal.dark.down, 24)).toBeGreaterThan(20);
    // the 5-bar average's own colour (the orange indicator line), drawn
    expect(await countNear(page, CHART_LINES.avg5, 50), "the 5-bar average line").toBeGreaterThan(10);
    // the legend text is readable on the dark card: light text
    const legend = await page.getByTestId("legend-avg-20").evaluate((el) => getComputedStyle(el).color.match(/\d+/g)!.map(Number));
    expect(legend[0] + legend[1] + legend[2], "light text").toBeGreaterThan(300);
    await page.getByTestId("tech-chart-card").screenshot({ path: "test-results/technicals-chart/dark-390.png" });
  });

  test("colour-blind look: up is blue and down is wine on the candles, on a light and on a dark chart, and no normal green or red is left", async ({ page }) => {
    await withTheme(page, { colourBlind: true });
    await open(page);
    const chart = page.getByTestId("tech-chart");
    await expect(chart.locator("canvas").first()).toBeVisible();
    await expect(chart).toHaveAttribute("data-colour-blind", "true");
    await expect(chart).toHaveAttribute("data-up", DIRECTION.cb.light.up);
    await expect(chart).toHaveAttribute("data-down", DIRECTION.cb.light.down);
    await page.waitForTimeout(300);
    expect(await countNear(page, DIRECTION.cb.light.up, 24)).toBeGreaterThan(20);
    expect(await countNear(page, DIRECTION.cb.light.down, 24)).toBeGreaterThan(20);
    expect(await countNear(page, DIRECTION.normal.light.up, 24)).toBe(0);
    expect(await countNear(page, DIRECTION.normal.light.down, 24)).toBe(0);
  });

  test("colour-blind and dark together: the brighter blue and rose", async ({ page }) => {
    await withTheme(page, { colourBlind: true, mode: "dark" });
    await open(page);
    const chart = page.getByTestId("tech-chart");
    await expect(chart.locator("canvas").first()).toBeVisible();
    await expect(chart).toHaveAttribute("data-theme", "dark");
    await expect(chart).toHaveAttribute("data-up", DIRECTION.cb.dark.up);
    await expect(chart).toHaveAttribute("data-down", DIRECTION.cb.dark.down);
    await page.waitForTimeout(300);
    expect(await countNear(page, DIRECTION.cb.dark.up, 24)).toBeGreaterThan(20);
    expect(await countNear(page, DIRECTION.cb.dark.down, 24)).toBeGreaterThan(20);
    await page.getByTestId("chart-chip-pivots").click();
    await page.waitForTimeout(300);
    await page.getByTestId("tech-chart-card").screenshot({ path: "test-results/technicals-chart/dark-cb-pivots-390.png" });
  });
});

test.describe("technicals chart, other cases", () => {
  test.use(phone(390, 844));

  test("no candles: no chart, and the page says so", async ({ page }) => {
    await open(page, () => []);
    await expect(page.getByTestId("tech-nodata")).toBeVisible();
    await expect(page.getByTestId("tech-chart")).toHaveCount(0);
  });

  test("an index and a run of breakouts: the chart still draws", async ({ page }) => {
    await openApp(page, "/app/technicals/NIFTY50", undefined, (p) => candlesFor(p, () => runScenario(OPEN_DAY)));
    await expect(page.getByTestId("tech-chart").locator("canvas").first()).toBeVisible();
    expect(await summary(page)).toMatch(/^Candle chart, 1D candles: 261/);
  });

  test("the chart makes no request of its own: the page's candle request is the only one", async ({ page }) => {
    const seen: string[] = [];
    await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => rows, seen));
    await expect(page.getByTestId("tech-chart").locator("canvas").first()).toBeVisible();
    await page.getByTestId("chart-chip-pivots").click();
    await page.getByTestId("chart-chip-range").click();
    await page.getByTestId("chart-chip-averages").click();
    expect(seen).toEqual(["?symbol=RELIANCE&interval=1D&range=1Y"]);
  });
});
