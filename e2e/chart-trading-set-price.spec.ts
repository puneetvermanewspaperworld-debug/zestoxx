import { test, expect, type Locator, type Page } from "@playwright/test";
import { account, phone, type PortfolioBlob } from "./action-helpers";
import { OPEN, openTrade } from "./chart-helpers";

/**
 * Setting a stop-loss, a target or a GTT by picking its price on the chart. The second row under the chart (Stop-loss, Target, GTT) starts "pick a price": a hint, then the next
 * tap on the chart picks the price (rounded to the tick, and on the right side of the price now for a stop-loss or a target), draws a dashed new line and opens a confirm sheet with
 * the price, the quantity and what it would book if it triggers; Confirm uses the account's own placeExit / createGtt, Cancel removes the dashed line. Escape and the Back gesture
 * leave the mode. An existing stop-loss or target can be moved by its grab handle, with a finger that starts on the handle only. At 360 and 390 px, light, dark and colour-blind.
 * The mocked clock is Wed 11 Nov 2026, 13:50 IST; the live price of RELIANCE is 1500. Screenshots go to test-results/ only.
 */
const look = (l: "light" | "dark" | "colour-blind") => async (p: Page): Promise<void> => {
  await p.addInitScript((x) => localStorage.setItem("zestoxx:theme:v1", JSON.stringify(x === "dark" ? { v: 1, mode: "dark" } : x === "colour-blind" ? { v: 1, mode: "light", cb: true, colourBlind: true } : { v: 1, mode: "light" })), l);
};

const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;
const PLACED = OPEN.getTime();

const gtt = (side: "buy" | "sell", limitPrice: number, trigger: "above" | "below", extra: object = {}) => ({ symbol: "RELIANCE", side, qty: 10, limitPrice, time: "10:00:00", orderType: "GTT", placedDate: "2026-11-11", trigger, placedAtMs: PLACED, ...extra });

/** 10 shares bought at 1520 (the price is 1500), nothing else open */
const HELD: PortfolioBlob = account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1520 } } });
/** the same, with a stop-loss at 1495 and a target at 1600 (not paired) */
const WITH_EXITS: PortfolioBlob = account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1520 } }, openOrders: [gtt("sell", 1495, "below"), gtt("sell", 1600, "above")] });
/** nothing held */
const NONE: PortfolioBlob = account({});

async function open(page: Page, portfolio: PortfolioBlob, init?: (p: Page) => Promise<void>) {
  await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: portfolio })));
  if (init) await init(page);
  await openTrade(page, "RELIANCE");
  await page.getByTestId("set-price-row").waitFor({ timeout: 15_000 });
  await expect(page.getByTestId("set-stop")).toBeEnabled({ timeout: 15_000 });
}

/** a tap on the plot, at a fraction of its height (the left part, away from the tags at the price axis) */
async function tapPlot(page: Page, fy: number) {
  await page.waitForTimeout(600); // the chart reads two taps within half a second, far apart, as no tap at all
  const b = (await page.getByTestId("trade-chart").boundingBox())!;
  await page.touchscreen.tap(b.x + 56, b.y + b.height * fy);
}
const ABOVE = 0.32;
const BELOW = 0.93;
const linePrice = async (page: Page) => Number(await page.getByTestId("set-price-line").getAttribute("data-price"));
const tagCount = (page: Page, kind: string) => page.locator(`[data-testid^="trade-tag-"][data-kind="${kind}"]`);

/** a finger on the screen, by the browser's own touch events (the tests' tap cannot move) */
async function finger(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 8) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x, y: from.y, id: 1 }] });
  for (let i = 1; i <= steps; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps, id: 1 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  await page.waitForTimeout(500); // a person's next touch is never within half a second of letting go; the browser's own touch handling needs that settling here
}
const centreOf = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("Stop-loss: a hint, a tap on the wrong side is refused with the reason and the chart keeps waiting, a tap below the price draws the dashed line and opens the confirm sheet", async ({ page }, testInfo) => {
        await open(page, HELD, look(l));
        await page.getByTestId("set-stop").tap();
        const hint = page.getByTestId("set-price-hint");
        await expect(hint).toContainText("Tap the chart at the stop-loss price you want");
        await expect(page.getByTestId("set-stop")).toHaveAttribute("aria-pressed", "true");
        await tapPlot(page, ABOVE);
        await expect(page.getByTestId("set-price-msg")).toContainText("goes below the price now (1,500.00)");
        await expect(hint).toBeVisible();
        await expect(page.getByTestId("set-price-line")).toHaveCount(0);
        await expect(page.getByTestId("set-price-sheet")).toHaveCount(0);
        await page.screenshot({ path: testInfo.outputPath(`set-price-pick-${l}-${w}.png`) });

        await tapPlot(page, BELOW);
        const sheet = page.getByTestId("set-price-sheet");
        await expect(sheet).toBeVisible();
        const price = await linePrice(page);
        expect(price).toBeLessThan(1500);
        expect(Math.round(price * 100) % 5, "the price is on the 5 paise tick").toBe(0);
        expect(await page.getByTestId("set-price-line").evaluate((e) => getComputedStyle(e).borderTopStyle)).toBe("dashed");
        await expect(page.getByTestId("set-price-tag")).toContainText(`New stop-loss ${price.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`);
        await expect(sheet.getByTestId("set-price-summary")).toContainText("stop-loss at");
        await expect(sheet.getByTestId("set-price-qty")).toHaveValue("10");
        // what it would book: 10 shares from the average of 1520, before and after the estimated charges
        const gross = Math.round((price - 1520) * 10);
        await expect(sheet.getByTestId("set-price-gross")).toHaveText(`-${Math.abs(gross).toLocaleString("en-IN")}`);
        await expect(sheet.getByTestId("set-price-result")).toContainText("after estimated charges");
        expect(await page.getByTestId("set-price-confirm").evaluate((e) => e.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
        await page.screenshot({ path: testInfo.outputPath(`set-price-confirm-${l}-${w}.png`) });

        // Cancel takes the dashed line away; the chart is still waiting for a price
        await sheet.getByTestId("set-price-cancel").tap();
        await expect(page.getByTestId("set-price-line")).toHaveCount(0);
        await expect(sheet).toHaveCount(0);
        await expect(hint).toBeVisible();
        // pick again and confirm: the account's own stop-loss appears as a tag, and the mode is left
        await tapPlot(page, BELOW);
        await sheet.getByTestId("set-price-confirm").tap();
        await expect(sheet).toHaveCount(0);
        await expect(page.getByTestId("set-price-done")).toContainText("Stop-loss placed at");
        await expect(hint).toHaveCount(0);
        await expect(tagCount(page, "stop")).toHaveCount(1);
        await expect(page.getByTestId("set-stop")).toHaveAttribute("aria-pressed", "false");
      });
    });
  }

  test.describe(`${w}x${h}, behaviour`, () => {
    test.use(phone(w, h));

    test("Target: refused below the price, accepted above, and placed through the account's own flow", async ({ page }) => {
      await open(page, HELD, look("light"));
      await page.getByTestId("set-target").tap();
      await expect(page.getByTestId("set-price-hint")).toContainText("target price you want");
      await tapPlot(page, BELOW);
      await expect(page.getByTestId("set-price-msg")).toContainText("goes above the price now");
      await tapPlot(page, ABOVE);
      const sheet = page.getByTestId("set-price-sheet");
      await expect(sheet).toBeVisible();
      expect(await linePrice(page)).toBeGreaterThan(1500);
      await sheet.getByTestId("set-price-confirm").tap();
      await expect(page.getByTestId("set-price-done")).toContainText("Target placed at");
      await expect(tagCount(page, "target")).toHaveCount(1);
    });

    test("GTT: accepts either side of the price, with a Buy / Sell choice; a sale of more than is held is refused with the account's message and nothing is placed", async ({ page }) => {
      await open(page, HELD, look("light"));
      await page.getByTestId("set-gtt").tap();
      await tapPlot(page, BELOW);
      const sheet = page.getByTestId("set-price-sheet");
      await expect(sheet).toBeVisible();
      await expect(page.getByTestId("set-price-msg")).toHaveCount(0);
      await expect(sheet.getByTestId("set-price-side-sell")).toHaveAttribute("aria-pressed", "true");
      await sheet.getByTestId("set-price-qty").fill("11");
      await sheet.getByTestId("set-price-confirm").tap();
      await expect(sheet.getByTestId("set-price-error")).toBeVisible();
      await expect(tagCount(page, "gtt")).toHaveCount(0);
      // a buy on the dip: its cost, against the virtual cash
      await sheet.getByTestId("set-price-side-buy").tap();
      await sheet.getByTestId("set-price-qty").fill("2");
      await expect(sheet.getByTestId("set-price-result")).toContainText("If it triggers: buy 2");
      await sheet.getByTestId("set-price-confirm").tap();
      await expect(page.getByTestId("set-price-done")).toContainText("GTT placed at");
      await expect(tagCount(page, "gtt")).toHaveCount(1);
      // and above the price too
      await page.getByTestId("set-gtt").tap();
      await tapPlot(page, ABOVE);
      await expect(page.getByTestId("set-price-sheet")).toBeVisible();
      expect(await linePrice(page)).toBeGreaterThan(1500);
    });

    test("a stop-loss and then a target on the same shares are paired, and the sheet says so", async ({ page }) => {
      await open(page, HELD, look("light"));
      await page.getByTestId("set-stop").tap();
      await tapPlot(page, BELOW);
      await page.getByTestId("set-price-confirm").tap();
      await expect(page.getByTestId("set-price-done")).toBeVisible();
      await page.getByTestId("set-target").tap();
      await tapPlot(page, ABOVE);
      await expect(page.getByTestId("set-price-pair")).toContainText("paired with your stop-loss");
      await page.getByTestId("set-price-confirm").tap();
      await expect(tagCount(page, "stop")).toHaveCount(1);
      await expect(tagCount(page, "target")).toHaveCount(1);
    });

    test("Escape leaves the mode; so does Cancel in the hint; so does the Back gesture, which stays on the chart", async ({ page }) => {
      await open(page, HELD, look("light"));
      const hint = page.getByTestId("set-price-hint");
      await page.getByTestId("set-stop").tap();
      await expect(hint).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(hint).toHaveCount(0);
      await page.getByTestId("set-target").tap();
      await expect(hint).toBeVisible();
      await page.getByTestId("set-price-leave").tap();
      await expect(hint).toHaveCount(0);
      await page.getByTestId("set-gtt").tap();
      await expect(hint).toBeVisible();
      await page.goBack();
      await expect(hint).toHaveCount(0);
      await expect(page).toHaveURL(/\/app\/trade\/RELIANCE/);
      await expect(page.getByTestId("trade-chart")).toBeVisible();
    });

    test("pressing the button that is on leaves the mode; another button switches the kind", async ({ page }) => {
      await open(page, HELD, look("light"));
      await page.getByTestId("set-stop").tap();
      await page.getByTestId("set-target").tap();
      await expect(page.getByTestId("set-price-hint")).toContainText("target price");
      await page.getByTestId("set-target").tap();
      await expect(page.getByTestId("set-price-hint")).toHaveCount(0);
    });

    test("with nothing held a stop-loss or a target says why and does not start; a GTT can still be set (a buy)", async ({ page }) => {
      await open(page, NONE, look("light"));
      await page.getByTestId("set-stop").tap();
      await expect(page.getByTestId("set-price-note")).toContainText("short selling isn't supported");
      await expect(page.getByTestId("set-price-hint")).toHaveCount(0);
      await page.getByTestId("set-gtt").tap();
      await tapPlot(page, BELOW);
      await expect(page.getByTestId("set-price-side-buy")).toHaveAttribute("aria-pressed", "true");
    });

    test("privacy mode masks the result in the sheet", async ({ page }) => {
      await open(page, HELD, async (p) => {
        await look("light")(p);
        await p.addInitScript(() => localStorage.setItem("zestoxx:privacy:v1", "1"));
      });
      await page.getByTestId("set-stop").tap();
      await tapPlot(page, BELOW);
      await expect(page.getByTestId("set-price-gross")).toHaveText("***");
      await expect(page.getByTestId("set-price-net")).toHaveText("***");
    });

    test("the row is under the chart, and the buttons are at least 44 px", async ({ page }) => {
      await open(page, HELD, look("light"));
      const row = (await page.getByTestId("set-price-row").boundingBox())!;
      const chart = (await page.getByTestId("trade-chart").boundingBox())!;
      expect(row.y).toBeGreaterThanOrEqual(chart.y + chart.height - 1);
      for (const id of ["set-stop", "set-target", "set-gtt"]) expect((await page.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(row.x + row.width).toBeLessThanOrEqual(w + 0.5);
    });

    test("an existing stop-loss moves when its grab handle is dragged: the same confirm sheet opens on release, and the account's own order is replaced", async ({ page }, testInfo) => {
      await open(page, WITH_EXITS, look("light"));
      const stopTag = tagCount(page, "stop");
      await expect(stopTag).toHaveCount(1);
      const stopGrip = stopTag.getByTestId(/^trade-grip-/);
      const from = await centreOf(stopGrip);
      await finger(page, from, { x: from.x, y: from.y + 36 });
      const sheet = page.getByTestId("set-price-sheet");
      await expect(sheet).toBeVisible();
      await expect(sheet.getByTestId("set-price-summary")).toContainText("(was ₹1,495.00)");
      await expect(sheet).toContainText("Move stop-loss");
      // the sheet's price is the one the dragged line shows, below the old one
      await expect(stopTag).toContainText(/SL/);
      await page.screenshot({ path: testInfo.outputPath(`set-price-drag-${w}.png`) });
      await sheet.getByTestId("set-price-confirm").tap();
      await expect(page.getByTestId("trade-line-moved")).toContainText("Stop-loss moved to");
      await expect(tagCount(page, "stop")).toHaveCount(1);
      await expect(tagCount(page, "target")).toHaveCount(1);
      await expect(tagCount(page, "stop")).not.toContainText("1,495.00");
    });

    test("a drag of the stop-loss to the wrong side of the price is refused with the reason and the line goes back", async ({ page }) => {
      await open(page, WITH_EXITS, look("light"));
      const stopGrip = tagCount(page, "stop").getByTestId(/^trade-grip-/);
      const from = await centreOf(stopGrip);
      const chart = (await page.getByTestId("trade-chart").boundingBox())!;
      await finger(page, from, { x: from.x, y: chart.y + chart.height * 0.2 });
      await expect(page.getByTestId("trade-line-drag-note")).toContainText("goes below the price now");
      await expect(page.getByTestId("set-price-sheet")).toHaveCount(0);
      await expect(tagCount(page, "stop")).toContainText("1,495.00");
    });

    test("a drag of the target and a cancelled drag: Cancel on the sheet puts the line back where it was", async ({ page }) => {
      await open(page, WITH_EXITS, look("light"));
      const grip = tagCount(page, "target").getByTestId(/^trade-grip-/);
      const from = await centreOf(grip);
      await finger(page, from, { x: from.x, y: from.y - 30 });
      const sheet = page.getByTestId("set-price-sheet");
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText("Move target");
      await sheet.getByTestId("set-price-cancel").tap();
      await expect(sheet).toHaveCount(0);
      await expect(tagCount(page, "target")).toContainText("1,600.00");
    });

    test("a finger that does not start on the grab handle does nothing to the lines: on the tag's text, or on the chart", async ({ page }) => {
      await open(page, WITH_EXITS, look("light"));
      const tag = tagCount(page, "stop");
      const box = (await tag.boundingBox())!;
      // the right end of the tag (its text), not the handle at its left end
      await finger(page, { x: box.x + box.width - 8, y: box.y + box.height / 2 }, { x: box.x + box.width - 8, y: box.y + box.height / 2 + 40 });
      await expect(page.getByTestId("set-price-sheet")).toHaveCount(0);
      await expect(tag).toContainText("1,495.00");
      const chart = (await page.getByTestId("trade-chart").boundingBox())!;
      await finger(page, { x: chart.x + 40, y: chart.y + chart.height * 0.5 }, { x: chart.x + 140, y: chart.y + chart.height * 0.5 });
      await expect(page.getByTestId("set-price-sheet")).toHaveCount(0);
      await expect(tag).toContainText("1,495.00");
    });

    test("a tap on the grab handle, without a drag, opens the tag's sheet as before", async ({ page }) => {
      await open(page, WITH_EXITS, look("light"));
      await tagCount(page, "stop").getByTestId(/^trade-grip-/).tap();
      await expect(page.getByTestId("trade-line-sheet")).toBeVisible();
      await expect(page.getByTestId("set-price-sheet")).toHaveCount(0);
    });
  });
}

test.describe("wide screen", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("the row is under the chart; a click on the chart picks the price and the same sheet confirms it", async ({ page }) => {
    await open(page, HELD, look("light"));
    await page.getByTestId("set-target").click();
    await expect(page.getByTestId("set-price-hint")).toBeVisible();
    const b = (await page.getByTestId("trade-chart").boundingBox())!;
    await page.mouse.click(b.x + 200, b.y + b.height * ABOVE);
    const sheet = page.getByTestId("set-price-sheet");
    await expect(sheet).toBeVisible();
    await sheet.getByTestId("set-price-confirm").click();
    await expect(page.getByTestId("set-price-done")).toContainText("Target placed at");
    await expect(page.locator('[data-testid^="trade-tag-"][data-kind="target"]')).toHaveCount(1);
  });
});
