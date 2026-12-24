import { test, expect, type Page } from "@playwright/test";
import { simulateChain, type OptionChain } from "../lib/options";
import { makeContractId } from "../lib/contract";
import { account, openApp, phone, type PortfolioBlob } from "./action-helpers";
import { OPEN, openTrade, stored, waitStored } from "./chart-helpers";

/**
 * Room for the chart on a phone. The drawing tools are no longer a column beside the plot (52 px of the width): they sit behind one "Drawing tools" button in the chart's
 * tool row and open over the chart's left edge, so the chart has the whole width but for the price axis. Opening them does not shrink the chart; a tool chosen, or the
 * button again, closes them; the drawings stay on the chart; open or closed is kept on the device. The Part H line tags still never cover each other or the price axis
 * with five lines at once. At 360 and 390 px in the light, dark and colour-blind looks, on the Trade chart and on an option contract's chart.
 * The chart's width before this change (tool column beside it) was the screen's width less 52 px: 308 at 360 and 338 at 390. Screenshots go to test-results/ only.
 */
const look = (l: "light" | "dark" | "colour-blind") => async (p: Page): Promise<void> => {
  await p.addInitScript((x) => localStorage.setItem("zestoxx:theme:v1", JSON.stringify(x === "dark" ? { v: 1, mode: "dark" } : x === "colour-blind" ? { v: 1, mode: "light", cb: true, colourBlind: true } : { v: 1, mode: "light" })), l);
};
const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;
const RAIL = 52;
const PLACED = OPEN.getTime();

const gtt = (side: "buy" | "sell", limitPrice: number, trigger: "above" | "below") => ({ symbol: "RELIANCE", side, qty: 10, limitPrice, time: "10:00:00", orderType: "GTT", placedDate: "2026-11-11", trigger, placedAtMs: PLACED });
const limit = (side: "buy" | "sell", limitPrice: number) => ({ symbol: "RELIANCE", side, qty: 10, limitPrice, time: "10:00:00", orderType: "LIMIT", placedDate: "2026-11-11" });
/** five lines at once: the average price, a stop-loss, a target, a limit order and a GTT */
const FIVE: PortfolioBlob = account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1520 } }, openOrders: [gtt("sell", 1495, "below"), gtt("sell", 1600, "above"), limit("sell", 1550), gtt("buy", 1580, "above")] });

async function trade(page: Page, l: (typeof LOOKS)[number], portfolio?: PortfolioBlob) {
  if (portfolio) await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: portfolio })));
  await look(l)(page);
  await openTrade(page, "RELIANCE");
  if (portfolio) await page.getByTestId("trade-lines").waitFor({ timeout: 15_000 });
}

const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!;
const axisWidth = async (page: Page) => Number(await page.getByTestId("trade-chart").getAttribute("data-axis-width"));
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("zestoxx:chart-settings:v1") ?? "{}").phoneTools);

async function expectClear(page: Page, count: number) {
  const loc = page.locator('[data-testid^="trade-tag-"]');
  await expect.poll(() => loc.count()).toBe(count);
  const chart = await box(page, "trade-chart");
  const axis = await axisWidth(page);
  const all: { text: string; b: { x: number; y: number; width: number; height: number } }[] = [];
  for (let i = 0; i < count; i++) all.push({ text: ((await loc.nth(i).textContent()) ?? "").trim(), b: (await loc.nth(i).boundingBox())! });
  for (const t of all) {
    expect(t.b.x + t.b.width, `${t.text} ends before the price axis`).toBeLessThanOrEqual(chart.x + chart.width - axis + 0.5);
    expect(t.b.x, `${t.text} starts inside the chart`).toBeGreaterThanOrEqual(chart.x);
    expect(t.b.y, `${t.text} is inside the chart (top)`).toBeGreaterThanOrEqual(chart.y - 0.5);
    expect(t.b.y + t.b.height, `${t.text} is inside the chart (bottom)`).toBeLessThanOrEqual(chart.y + chart.height + 0.5);
  }
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i].b;
      const b = all[j].b;
      expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height, `"${all[i].text}" and "${all[j].text}" do not cover each other`).toBe(false);
    }
}

/** the controls of the chart screen that must stay reachable: in the viewport, 44 px, and not under the chart */
async function expectReachable(page: Page, w: number, h: number, ids: string[]) {
  for (const id of ids) {
    const b = await box(page, id);
    expect(b.width, `${id} is 44 px wide`).toBeGreaterThanOrEqual(43.5);
    expect(b.height, `${id} is 44 px tall`).toBeGreaterThanOrEqual(43.5);
    expect(b.x, `${id} is on the screen`).toBeGreaterThanOrEqual(-0.5);
    expect(b.x + b.width, `${id} is on the screen`).toBeLessThanOrEqual(w + 0.5);
    expect(b.y + b.height, `${id} is on the screen`).toBeLessThanOrEqual(h + 1.5);
  }
}

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`Trade chart ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("the chart has the whole width but for the price axis; the tools are behind one button and open over it without shrinking it", async ({ page }, testInfo) => {
        await trade(page, l);
        await expect(page.getByTestId("tool-rail")).toHaveCount(0);
        const closed = await box(page, "trade-chart");
        const axis = await axisWidth(page);
        expect(Math.round(closed.x)).toBe(0);
        expect(Math.round(closed.width), "the chart is as wide as the screen").toBe(w);
        const candles = closed.width - axis;
        console.log(`candle area ${w}x${h} ${l}: before ${Math.round(candles - RAIL)} px (tool column beside it), after ${Math.round(candles)} px (+${RAIL}); chart ${Math.round(closed.width)} px wide, axis ${axis} px`);
        expect(candles).toBeGreaterThanOrEqual(w - axis - 1);
        expect(await noSideways(page)).toBe(true);

        const button = page.getByTestId("tools-button");
        await expect(button).toHaveAttribute("aria-label", "Drawing tools");
        await expect(button).toHaveAttribute("aria-pressed", "false");
        await button.tap();
        await expect(page.getByTestId("tool-rail")).toBeVisible();
        await expect(button).toHaveAttribute("aria-pressed", "true");
        const open = await box(page, "trade-chart");
        expect(Math.round(open.width), "opening the tools does not shrink the chart").toBe(Math.round(closed.width));
        expect(Math.round(open.height)).toBe(Math.round(closed.height));
        // it is over the chart's left edge, inside the chart, and every button in it is 44 px
        const rail = await box(page, "tool-rail");
        expect(rail.x).toBeLessThanOrEqual(open.x + 1);
        expect(rail.x + rail.width).toBeLessThan(open.x + open.width - axis);
        expect(rail.y).toBeGreaterThanOrEqual(open.y - 1);
        expect(rail.y + rail.height).toBeLessThanOrEqual(open.y + open.height + 1);
        for (const id of ["select", "trend", "hline", "rect"]) {
          const b = await box(page, `tool-${id}`);
          expect(b.width).toBeGreaterThanOrEqual(43.5);
          expect(b.height).toBeGreaterThanOrEqual(43.5);
        }
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`trade-tools-open-${l}-${w}.png`) });
        // the button again closes it
        await button.tap();
        await expect(page.getByTestId("tool-rail")).toHaveCount(0);
        await expect(button).toHaveAttribute("aria-pressed", "false");
        await page.screenshot({ path: testInfo.outputPath(`trade-tools-closed-${l}-${w}.png`) });
      });

      test("a tool chosen closes the tools, the chart is ready to draw with it, a dot on the button says a tool is in use, and the drawing stays on the chart", async ({ page }) => {
        await trade(page, l);
        await page.getByTestId("tools-button").tap();
        await page.getByTestId("tool-trend").tap();
        await expect(page.getByTestId("tool-rail")).toHaveCount(0);
        await expect(page.getByTestId("chart-with-tools")).toHaveAttribute("data-tool", "trend");
        await expect(page.getByTestId("tools-in-use")).toBeVisible();
        // a trend line, two taps on the chart (the tools are closed, so the whole chart is there to draw on)
        const layer = await box(page, "drawing-layer");
        await page.touchscreen.tap(layer.x + layer.width * 0.4, layer.y + layer.height * 0.55);
        await page.waitForTimeout(600);
        await page.touchscreen.tap(layer.x + layer.width * 0.7, layer.y + layer.height * 0.4);
        await waitStored(page, 1);
        await expect(page.getByTestId("chart-with-tools")).toHaveAttribute("data-tool", "select");
        await expect(page.getByTestId("tools-in-use")).toHaveCount(0);
        // closed: the drawing is still drawn
        await expect(page.getByTestId("tool-rail")).toHaveCount(0);
        expect(await page.getByTestId("drawing-layer").locator("line, polyline").count()).toBeGreaterThan(0);
        expect((await stored(page)).length).toBe(1);
        // opened and closed again: still there
        await page.getByTestId("tools-button").tap();
        await expect(page.getByTestId("tool-rail")).toBeVisible();
        expect(await page.getByTestId("drawing-layer").locator("line, polyline").count()).toBeGreaterThan(0);
      });

      test("the actions in the tools (undo, magnet...) keep it open; Escape closes it; open or closed is kept on the device", async ({ page }) => {
        await trade(page, l);
        expect(await saved(page)).toBeFalsy();
        await page.getByTestId("tools-button").tap();
        await page.getByTestId("magnet").tap();
        await expect(page.getByTestId("tool-rail"), "an action is not a tool: the tools stay").toBeVisible();
        await expect.poll(() => saved(page)).toBe(true);
        await page.reload();
        await page.getByTestId("trade-chart").waitFor({ timeout: 30_000 });
        await expect(page.getByTestId("tool-rail"), "open stays open after a reload").toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("tool-rail")).toHaveCount(0);
        await expect.poll(() => saved(page)).toBe(false);
        await page.reload();
        await page.getByTestId("trade-chart").waitFor({ timeout: 30_000 });
        await expect(page.getByTestId("tool-rail"), "closed stays closed after a reload").toHaveCount(0);
        await expect(page.getByTestId("tools-button")).toBeVisible();
      });

      test("the interval bar, the tool row, Paper buy and Paper sell, and the Lines switch are reachable, and nothing in the row is under the chart", async ({ page }) => {
        await trade(page, l, FIVE);
        await expectReachable(page, w, h, ["tools-button", "chart-type-button", "studies-button", "more-button", "paper-buy", "paper-sell", "interval-button"]);
        const controls = await box(page, "chart-controls");
        const chart = await box(page, "trade-chart");
        expect(controls.y + controls.height).toBeLessThanOrEqual(chart.y + 2);
        const drawer = await box(page, "drawer-collapsed");
        expect(chart.y + chart.height).toBeLessThanOrEqual(drawer.y + 1);
        // an interval of the strip is reachable by scrolling it (the strip scrolls; the icons at its end stay put)
        await page.getByTestId("ibar-5m").scrollIntoViewIfNeeded();
        await page.getByTestId("ibar-15m").tap();
        await expect(page.getByTestId("ibar-15m")).toHaveAttribute("aria-checked", "true");
        // the Lines switch is in the More sheet
        await page.getByTestId("more-button").tap();
        await expect(page.getByTestId("lines-button")).toBeVisible();
        // no text under the phone's smallest size in the lines
        await page.keyboard.press("Escape");
        for (const t of await page.locator('[data-testid^="trade-tag-"]').all()) expect(await t.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(12);
      });

      test("five lines at once (average, stop-loss, target, order, GTT): the tags stay clear of each other and of the price axis, with the tools closed and open", async ({ page }) => {
        await trade(page, l, FIVE);
        await expectClear(page, 5);
        await page.getByTestId("tools-button").tap();
        await expect(page.getByTestId("tool-rail")).toBeVisible();
        await expectClear(page, 5);
        // the tags are wider now that the chart is: at least as much room as before for the longest one
        const chart = await box(page, "trade-chart");
        expect(chart.width).toBeGreaterThanOrEqual(w - 1);
      });
    });
  }
}

// ----------------------------------------------------------------------------------------------------------------------------- an option contract's chart

const EXPIRIES = ["2026-11-12", "2026-11-19"];
const KEY = "NSE_FO|C1500";
const chain = (): OptionChain => {
  const c = simulateChain("RELIANCE", 1500, EXPIRIES[0], new Date("2026-11-11T08:20:00Z"));
  for (const r of c.rows) {
    r.call.key = `NSE_FO|C${r.strike}`;
    r.put.key = `NSE_FO|P${r.strike}`;
  }
  return { ...c, underlying: "RELIANCE", source: "live", expiry: EXPIRIES[0], expiries: EXPIRIES } as OptionChain;
};
const liveQuote = { source: "live", ltp: 18.35, change: 2.1, changePct: 12.92, open: 16.5, high: 19.4, low: 15.9, prevClose: 16.25, bids: [], asks: [], totalBuyQty: 40000, totalSellQty: 52000, volume: 123000, oi: 410000, avgPrice: 17.8, lowerCircuit: 0, upperCircuit: 0 };
const bars = (n = 50) =>
  Array.from({ length: n }, (_, i) => {
    const t = Date.UTC(2026, 10, 11, 3, 45 + i * 5);
    const c = 16 + Math.sin(i / 5) * 2 + i * 0.03;
    return [t, c - 0.2, c + 0.6, c - 0.7, c, 1000 + i * 10, 400_000 + i * 120];
  });

async function openContract(page: Page, l: (typeof LOOKS)[number]) {
  const c = chain();
  const id = makeContractId({ underlying: "RELIANCE", expiry: EXPIRIES[0], strike: 1500, type: "CE", key: KEY });
  await openApp(page, "/app/options", account({ holdings: { [id]: { qty: c.lotSize, avgPrice: 15.5 } } }), async (p) => {
    await look(l)(p);
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: c }));
    await p.route("**/api/option-quote**", (r) => r.fulfill({ json: liveQuote }));
    await p.route("**/api/candles**", (r) => {
      const q = new URL(r.request().url()).searchParams;
      return r.fulfill({ json: { source: "live", symbol: q.get("symbol"), interval: q.get("interval"), range: q.get("range"), bars: bars() } });
    });
  });
  await page.getByTestId("chain-spot-row").waitFor();
  await page.getByTestId("chain-ce-1500").click();
  await page.getByTestId("contract-chart").click();
  await expect(page.getByTestId("action-label")).toHaveText("Chart");
  await expect(page.getByTestId("contract-chart-full").locator("canvas").first()).toBeVisible();
  await page.getByTestId("trade-chart").waitFor();
}

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`contract chart ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("the contract's chart is as wide as the Trade chart's: the tools are behind the same button, and open and close the same way", async ({ page }, testInfo) => {
        await openContract(page, l);
        const closed = await box(page, "trade-chart");
        const axis = await axisWidth(page);
        const frame = await box(page, "contract-chart-full");
        expect(Math.round(closed.width), "the chart fills its frame").toBe(Math.round(frame.width) - 2); // the frame's border
        const candles = closed.width - axis;
        console.log(`contract candle area ${w}x${h} ${l}: before ${Math.round(candles - RAIL)} px, after ${Math.round(candles)} px (+${RAIL}); chart ${Math.round(closed.width)} px wide, axis ${axis} px`);
        await expect(page.getByTestId("tool-rail")).toHaveCount(0);
        expect(await noSideways(page)).toBe(true);
        await page.getByTestId("tools-button").scrollIntoViewIfNeeded();
        await page.getByTestId("tools-button").tap();
        await expect(page.getByTestId("tool-rail")).toBeVisible();
        const open = await box(page, "trade-chart");
        expect(Math.round(open.width)).toBe(Math.round(closed.width));
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`contract-tools-open-${l}-${w}.png`) });
        await page.getByTestId("tool-hline").tap();
        await expect(page.getByTestId("tool-rail")).toHaveCount(0);
        await expect(page.getByTestId("chart-with-tools")).toHaveAttribute("data-tool", "hline");
        await expectReachable(page, w, 4000, ["tools-button", "more-button"]);
        await page.getByTestId("tools-button").tap();
        await expect(page.getByTestId("tool-rail")).toBeVisible();
        await expect.poll(() => saved(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`contract-tools-reopened-${l}-${w}.png`) });
      });

      test("the contract chart's line tag stays clear of the price axis with the tools closed and open; Buy and Sell are under the chart", async ({ page }) => {
        await openContract(page, l);
        await page.getByTestId("trade-lines").waitFor({ timeout: 15_000 });
        await expectClear(page, 1);
        await page.getByTestId("tools-button").tap();
        await expectClear(page, 1);
        await page.getByTestId("contract-chart-buy").scrollIntoViewIfNeeded();
        await expect(page.getByTestId("contract-chart-buy")).toBeVisible();
        await expect(page.getByTestId("contract-chart-sell")).toBeVisible();
      });
    });
  }
}

test.describe("a wide screen keeps its tool column beside the chart", () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  test("the tools are open beside the chart, with no Drawing tools button", async ({ page }) => {
    await openTrade(page, "RELIANCE");
    await expect(page.getByTestId("tools-button")).toHaveCount(0);
    await expect(page.getByTestId("tool-rail")).toBeVisible();
    await expect(page.getByTestId("tool-trend")).toBeVisible();
  });
});
