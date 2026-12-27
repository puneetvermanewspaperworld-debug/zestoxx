import { test, expect, type Page } from "@playwright/test";
import { account, lastPut, openApp, openMore, phone, screen } from "./action-helpers";
import { openTrade } from "./chart-helpers";
import { gotoHydrated } from "./hydrate";

/**
 * A trailing stop-loss on shares: the order ticket (Trail by an amount or a percentage, where it starts), the live check while the app is open (it rises with the price, never falls,
 * sells when the price falls to it, a gap up lifts it and a gap down sells at the open), its pair keeps working, it survives a reload, Orders shows that it trails and where it is now,
 * Edit GTT changes the trail through the replace flow, and the chart tag says "trailing". Worked example: 10 RELIANCE bought at 1,400, trading at 1,500; trail by ₹5.
 */
test.use(phone());

const held = { RELIANCE: { qty: 10, avgPrice: 1400 } };
const justBefore = Date.parse("2026-11-11T13:49:45+05:30");
const trail = { by: "rupees", amount: 5, tick: 0.05, high: 1500, at: justBefore };
const stop = (o: Record<string, unknown> = {}) => ({ symbol: "RELIANCE", side: "sell", qty: 10, limitPrice: 1495, time: "10:00:00 am", orderType: "GTT", placedDate: "2026-11-11", trigger: "below", placedAtMs: justBefore, trail, ...o });
const target = (o: Record<string, unknown> = {}) => ({ symbol: "RELIANCE", side: "sell", qty: 10, limitPrice: 1600, time: "10:00:00 am", orderType: "GTT", placedDate: "2026-11-11", trigger: "above", placedAtMs: justBefore, ...o });

type Saved = Record<string, unknown> & { qty?: number; trigger?: string; pairId?: string; limitPrice?: number; trail?: { by: string; amount: number; tick: number; high: number; at: number }; stopLimit?: number };
const savedOrders = (puts: Record<string, unknown>[]) => (lastPut(puts)?.openOrders ?? []) as Saved[];
const savedLog = (puts: Record<string, unknown>[]) => ((lastPut(puts) as unknown as { orderLog?: Record<string, unknown>[] })?.orderLog ?? []) as { status?: string; price: number; qty: number; reason?: string }[];
const tickSize = async (page: Page): Promise<void> => { await page.route("**/api/tick-size*", (r) => r.fulfill({ json: { tick: 0.05 } })); };

const tick = async (page: Page) => {
  await page.clock.runFor(30_000);
  await page.clock.runFor(5_000);
  await page.waitForTimeout(400);
};
async function setPrice(page: Page, px: { RELIANCE: number }, v: number) {
  px.RELIANCE = v;
  await tick(page);
}
async function sellTicket(page: Page) {
  if (!(await page.getByTestId("symbol-sheet").isVisible())) await page.getByTestId("wl-open-RELIANCE").click();
  await page.getByTestId("sheet-sell").click();
  await expect(screen(page)).toBeVisible();
  await openMore(page);
  const sw = page.getByTestId("switch-stoploss");
  if ((await sw.getAttribute("aria-checked")) !== "true") await sw.click();
}
const trailSwitch = (page: Page) => page.getByTestId("switch-trail");

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`the order ticket at ${w}x${h}`, () => {
    test.use(phone(w, h));

    test("a stop-loss has a Trail switch: Trail by an amount shows where it starts; the trigger and the limit give way to it", async ({ page }) => {
      await openApp(page, "/app/watchlist", account({ holdings: held }), tickSize);
      await sellTicket(page);
      await expect(page.getByTestId("order-trigger")).toBeVisible();
      await trailSwitch(page).click();
      await expect(page.getByTestId("order-trigger")).toHaveCount(0);
      await expect(page.getByTestId("order-stop-limit")).toHaveCount(0);
      await expect(page.getByTestId("order-trail")).toBeVisible();
      expect(await page.getByTestId("order-trail").evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
      expect((await page.getByTestId("order-trail").boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
      await page.getByTestId("order-trail").fill("5");
      await expect(page.getByTestId("order-trail-start")).toContainText("Starts at ₹1,495.00");
      await expect(page.getByTestId("order-away")).toHaveText("0.33% below the price now");
      await expect(page.getByTestId("trail-note")).toContainText("only while Zestoxx is open");
      await page.getByTestId("trail-percent").click();
      await page.getByTestId("order-trail").fill("2");
      await expect(page.getByTestId("order-trail-start")).toContainText("Starts at ₹1,470.00");
      // no sideways scroll
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });

    test("placing it saves the trail (amount, tick, the price now as the highest) and the level it starts at; the result says it trails", async ({ page }) => {
      const { puts } = await openApp(page, "/app/watchlist", account({ holdings: held }), tickSize);
      await sellTicket(page);
      await trailSwitch(page).click();
      await page.getByTestId("order-qty").fill("10");
      await page.getByTestId("order-trail").fill("5");
      await page.getByTestId("action-submit").click();
      await expect(page.getByTestId("result-status")).toHaveText("Stop-loss placed");
      const line = await page.getByTestId("result-line").first().innerText();
      expect(line).toContain("Trailing stop-loss");
      expect(line).toContain("starts at ₹1,495.00");
      expect(line).toContain("trails ₹5.00 below the highest price seen");
      expect(line).toContain("never moves down");
      await expect.poll(() => savedOrders(puts).length, { timeout: 15_000 }).toBe(1);
      const o = savedOrders(puts)[0];
      expect(o).toMatchObject({ trigger: "below", qty: 10, limitPrice: 1495 });
      expect(o.trail).toMatchObject({ by: "rupees", amount: 5, tick: 0.05, high: 1500 });
      expect(o.stopLimit).toBeUndefined();
    });

    test("a trail with a target is a pair; a trail that is not usable is refused with the reason", async ({ page }) => {
      const { puts } = await openApp(page, "/app/watchlist", account({ holdings: held }), tickSize);
      await sellTicket(page);
      await trailSwitch(page).click();
      await page.getByTestId("order-qty").fill("10");
      await page.getByTestId("action-submit").click();
      await expect(page.getByTestId("order-error")).toContainText("Enter how many rupees to trail by");
      await page.getByTestId("order-trail").fill("5000");
      await page.getByTestId("action-submit").click();
      await expect(page.getByTestId("order-error")).toContainText("at or below 0");
      await page.getByTestId("trail-percent").click();
      await page.getByTestId("order-trail").fill("100");
      await page.getByTestId("action-submit").click();
      await expect(page.getByTestId("order-error")).toContainText("100%");
      await page.getByTestId("order-trail").fill("0.01");
      await page.getByTestId("action-submit").click();
      await expect(page.getByTestId("order-error")).toContainText("too close");
      await page.getByTestId("order-trail").fill("2");
      await page.getByTestId("switch-target").click();
      await page.getByTestId("order-pair").fill("1600");
      await page.getByTestId("action-submit").click();
      await expect(page.getByTestId("result-status")).toHaveText("Stop-loss placed");
      await expect.poll(() => savedOrders(puts).length, { timeout: 15_000 }).toBe(2);
      const [a, b] = savedOrders(puts);
      expect(a.pairId).toBeTruthy();
      expect(a.pairId).toBe(b.pairId);
      const s = [a, b].find((x) => x.trigger === "below")!;
      expect(s).toMatchObject({ limitPrice: 1470 });
      expect(s.trail).toMatchObject({ by: "percent", amount: 2, high: 1500 });
      expect([a, b].find((x) => x.trigger === "above")).toMatchObject({ limitPrice: 1600 });
    });
  });
}

test.describe("while the app is open", () => {
  test("a new high raises the stop-loss; a fall leaves it where it is; it sells when the price falls to it, and the pair's target is cancelled", async ({ page }) => {
    const { puts, px } = await openApp(page, "/app/watchlist", account({ holdings: held, openOrders: [stop({ pairId: "p1" }), target({ pairId: "p1" })] }), tickSize);
    await setPrice(page, px, 1520);
    await expect.poll(() => savedOrders(puts).find((o) => o.trigger === "below")?.limitPrice, { timeout: 15_000 }).toBe(1515);
    expect(savedOrders(puts).find((o) => o.trigger === "below")!.trail).toMatchObject({ high: 1520, amount: 5 });
    // a price that is under the high but above the stop: nothing changes
    await setPrice(page, px, 1516);
    expect(savedOrders(puts).find((o) => o.trigger === "below")).toMatchObject({ limitPrice: 1515 });
    expect(savedOrders(puts).find((o) => o.trigger === "below")!.trail).toMatchObject({ high: 1520 });
    // the target is still working next to it
    expect(savedOrders(puts).find((o) => o.trigger === "above")).toMatchObject({ limitPrice: 1600, pairId: "p1" });
    // the price falls to the stop: it sells there, and the target is cancelled with the reason
    await setPrice(page, px, 1515);
    await expect.poll(() => savedOrders(puts).length, { timeout: 15_000 }).toBe(0);
    expect(savedLog(puts).find((o) => o.status === "filled")).toMatchObject({ qty: 10, price: 1515 });
    expect(savedLog(puts).find((o) => o.status === "cancelled")?.reason).toContain("the other order of its pair");
  });

  test("a gap up lifts the stop-loss in one step", async ({ page }) => {
    const { puts, px } = await openApp(page, "/app/watchlist", account({ holdings: held, openOrders: [stop()] }), tickSize);
    await setPrice(page, px, 1560);
    await expect.poll(() => savedOrders(puts)[0]?.limitPrice, { timeout: 15_000 }).toBe(1555);
    expect(savedOrders(puts)[0].trail).toMatchObject({ high: 1560 });
  });

  test("a gap down through the stop-loss sells at the price it opens at, and the stop was never lowered", async ({ page }) => {
    const { puts, px } = await openApp(page, "/app/watchlist", account({ holdings: held, openOrders: [stop()] }), tickSize);
    await setPrice(page, px, 1470);
    await expect.poll(() => savedOrders(puts).length, { timeout: 15_000 }).toBe(0);
    expect(savedLog(puts).find((o) => o.status === "filled")).toMatchObject({ qty: 10, price: 1470 });
  });

  test("the stop-loss rounds down to the tick (5 paise), and a percent trail follows the highest price", async ({ page }) => {
    const { puts, px } = await openApp(page, "/app/watchlist", account({ holdings: held, openOrders: [stop({ limitPrice: 1470, trail: { ...trail, by: "percent", amount: 2 } })] }), tickSize);
    await setPrice(page, px, 1507.37); // 1507.37 less 2% (30.1474) = 1477.2226 -> 1477.20
    await expect.poll(() => savedOrders(puts)[0]?.limitPrice, { timeout: 15_000 }).toBe(1477.2);
  });

  test("it survives a reload: Orders shows that it trails, the stop now and the highest price seen", async ({ page }) => {
    const { puts, px } = await openApp(page, "/app/watchlist", account({ holdings: held, openOrders: [stop()] }), tickSize);
    await setPrice(page, px, 1520);
    await expect.poll(() => savedOrders(puts)[0]?.limitPrice, { timeout: 15_000 }).toBe(1515);
    const saved = lastPut(puts) as unknown as Record<string, unknown>;
    await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: saved })));
    await gotoHydrated(page, "/app/orders?tab=gtt");
    await page.getByTestId("app-content").waitFor();
    const card = page.locator('[data-testid^="open-order-"]').first();
    await expect(card).toBeVisible();
    await expect(card).toContainText("Stop-loss · trailing");
    await expect(page.locator('[data-testid^="open-trail-"]').first()).toHaveText("Trails by ₹5.00 · stop now ₹1,515.00 · highest price seen ₹1,520.00");
    await expect(card).toContainText("Trigger at or below ₹1,515.00");
  });
});

test.describe("Orders: Edit GTT changes the trail through the replace flow", () => {
  test("it keeps the pair and the highest price seen, and the new level follows from the new trail", async ({ page }) => {
    const { puts } = await openApp(page, "/app/orders?tab=gtt", account({ holdings: held, openOrders: [stop({ pairId: "p1" }), target({ pairId: "p1" })] }), tickSize);
    await page.locator('[data-testid^="edit-order-"]').first().click();
    await expect(page.getByTestId("gtt-trail")).toHaveValue("5");
    await expect(page.getByTestId("gtt-trail-now")).toContainText("highest price seen ₹1,500.00");
    await expect(page.getByTestId("gtt-trigger")).toHaveCount(0);
    await page.getByTestId("gtt-trail").fill("3");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-status")).toContainText("GTT saved");
    await expect.poll(() => savedOrders(puts).find((o) => o.trigger === "below")?.trail?.amount, { timeout: 15_000 }).toBe(3);
    expect(savedOrders(puts).length).toBe(2);
    const s = savedOrders(puts).find((o) => o.trigger === "below")!;
    expect(s).toMatchObject({ limitPrice: 1497, pairId: "p1" });
    expect(s.trail).toMatchObject({ amount: 3, high: 1500 });
    expect(savedOrders(puts).find((o) => o.trigger === "above")).toMatchObject({ pairId: "p1", limitPrice: 1600 });
  });
});

test.describe("the chart", () => {
  for (const [w, h] of [[360, 800], [390, 844]] as const) {
    test(`the stop-loss line's tag says it trails, inside the chart and left of the price axis at ${w}x${h}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      const portfolio = account({ holdings: held, openOrders: [stop(), stop({ id: 0, limitPrice: 1400, trail: undefined })] });
      await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: portfolio })));
      await openTrade(page, "RELIANCE");
      await page.getByTestId("trade-lines").waitFor({ timeout: 15_000 });
      const tags = page.locator('[data-testid^="trade-tag-"]');
      await expect.poll(async () => tags.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
      const texts = await tags.allTextContents();
      expect(texts.map((t) => t.trim())).toContain("SL 1,495.00 · trailing");
      expect(texts.some((t) => t.trim().endsWith("SL 1,400.00"))).toBe(true);
      const chart = (await page.getByTestId("trade-chart").boundingBox())!;
      const axis = Number(await page.getByTestId("trade-chart").getAttribute("data-axis-width"));
      const box = (await tags.filter({ hasText: "trailing" }).first().boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(chart.x);
      expect(box.x + box.width).toBeLessThanOrEqual(chart.x + chart.width - axis + 0.5);
    });
  }

  test("tapping the tag says how it trails, and Modify opens the trail to change", async ({ page }) => {
    const portfolio = account({ holdings: held, openOrders: [stop()] });
    await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: portfolio })));
    await tickSize(page);
    await openTrade(page, "RELIANCE");
    await page.getByTestId("trade-lines").waitFor({ timeout: 15_000 });
    const tag = page.locator('[data-testid^="trade-tag-"]').filter({ hasText: "trailing" }).first();
    await expect(tag).toBeVisible({ timeout: 15_000 });
    await tag.click();
    await expect(page.getByTestId("trade-line-trail")).toContainText("Trails by ₹5.00");
    await expect(page.getByTestId("trade-line-trail")).toContainText("never moves down");
    await page.getByTestId("trade-line-modify").click();
    await expect(page.getByTestId("gtt-trail")).toHaveValue("5");
  });
});
