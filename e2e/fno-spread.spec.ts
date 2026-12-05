import { test, expect, type Page } from "@playwright/test";
import { bsm } from "../lib/fno/pricing";
import { hydrated } from "./hydrate";

/**
 * The F&O analyzer on a bull call spread (buy a lower strike call, sell a higher strike call): what it costs (each leg, the net debit), what it can
 * make and lose, the break-even, and that the page says it is a what-if tool and the sold leg cannot be paper traded.
 * Worked example, Nifty, lot 65: buy the 25,250 call at ₹210 and sell the 25,450 call at ₹120. Net debit (210 - 120) x 65 = ₹5,850; maximum profit
 * 200 x 65 - 5,850 = ₹7,150; maximum loss ₹5,850; break-even 25,250 + 90 = 25,340.
 */
function snapshot() {
  const spot = 25255.05;
  const now = "2026-11-11T13:50:12+05:30";
  const T = 5.9 / 365;
  const leg = (type: "CE" | "PE", k: number) => {
    const p = bsm(type, spot, k, T, 0.16, 0.065, 0.013).price;
    return { ltp: p, bid: p - 0.5, ask: p + 0.5, oi: 1000, iv: 16, delta: null, gamma: null, theta: null, vega: null, lastTrade: now };
  };
  const chain = [];
  for (let k = 24500; k <= 26000; k += 50) chain.push({ strike: k, ce: leg("CE", k), pe: leg("PE", k) });
  return { asOf: now, feedAsOf: now, source: "live", underlying: "NIFTY", expiry: "2026-11-17", expiries: ["2026-11-17", "2026-11-24", "2026-12-29"], spot, vix: 16, vixPrevClose: 15.5, vixPercentile: 50, atmIv: 16, lot: 65, step: 50, pcr: 1, chain, indexPE: null };
}

async function open(page: Page) {
  await page.route("**/api/fno/snapshot**", (r) => r.fulfill({ json: snapshot() }));
  await page.clock.install({ time: new Date("2026-11-11T13:50:00+05:30") });
  await page.goto("/app/fno", { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="priced-at"]', { timeout: 30_000 });
  await hydrated(page.getByTestId("app-content"));
  const x = page.getByTestId("guest-notice-dismiss");
  if (await x.isVisible()) await x.dispatchEvent("click");
  await page.getByRole("button", { name: "Bull call spread", exact: true }).click();
  await page.waitForTimeout(700);
}
const prices = (page: Page) => page.locator('label:has-text("Entry price") + input');
const money = (s: string) => Number(s.replace(/[^\d.]/g, ""));

for (const [name, vp, mobile] of [["a wide screen", { width: 1280, height: 900 }, false], ["a phone", { width: 390, height: 844 }, true]] as const) {
  test.describe(name, () => {
    test.use({ viewport: vp, isMobile: mobile, hasTouch: mobile });

    test("it says it is a what-if tool and the sold leg cannot be paper traded", async ({ page }) => {
      await open(page);
      const note = page.getByTestId("fno-whatif");
      await expect(note).toBeVisible();
      await expect(note).toContainText("what-if tool");
      await expect(note).toContainText("nothing here is traded");
      await expect(note).toContainText("sold leg of a spread cannot be paper traded");
    });

    test("worked example: net debit 5,850, maximum profit 7,150, maximum loss 5,850, break-even 25,340, and each leg's cost", async ({ page }) => {
      await open(page);
      if (mobile) await page.locator('[data-fold="Premium and limits"]').click();
      await expect(page.getByTestId("premium-card")).toBeVisible();
      // the typed prices: the broker's
      await expect(prices(page)).toHaveCount(2);
      await prices(page).nth(0).fill("210");
      await prices(page).nth(1).fill("120");
      const legs = page.locator('[data-testid^="premium-leg-"]:not([data-testid^="premium-leg-amount-"])');
      await expect(legs).toHaveCount(2);
      await expect(legs.nth(0)).toContainText("Buy 1 lot (65) of 25250 CE");
      await expect(legs.nth(0)).toContainText("at ₹210.00 (your price) · you pay");
      await expect(legs.nth(1)).toContainText("Sell 1 lot (65) of 25450 CE");
      await expect(legs.nth(1)).toContainText("at ₹120.00 (your price) · you receive");
      await expect(page.locator('[data-testid^="premium-leg-amount-"]').nth(0)).toHaveText("−₹13,650");
      await expect(page.locator('[data-testid^="premium-leg-amount-"]').nth(1)).toHaveText("+₹7,800");
      await expect(page.getByTestId("premium-net")).toHaveText("₹5,850");
      await expect(page.getByTestId("premium-card")).toContainText("Net debit");
      await expect(page.getByTestId("premium-card")).toContainText("paid ₹13,650 less received ₹7,800");
      await expect(page.getByTestId("premium-max-profit")).toHaveText("₹7,150");
      await expect(page.getByTestId("premium-max-loss")).toHaveText("₹5,850");
      await expect(page.getByTestId("premium-breakeven")).toHaveText("25,340");
    });

    test("on the chain's own prices the figures agree with each other: net = paid - received, loss = net, profit = width x lot - net", async ({ page }) => {
      await open(page);
      if (mobile) await page.locator('[data-fold="Premium and limits"]').click();
      const amounts = await page.locator('[data-testid^="premium-leg-amount-"]').allInnerTexts();
      const [paid, received] = [money(amounts[0]), money(amounts[1])];
      const net = money(await page.getByTestId("premium-net").innerText());
      // each leg is rounded to the rupee on screen, so allow that
      expect(Math.abs(net - (paid - received))).toBeLessThanOrEqual(1);
      expect(money(await page.getByTestId("premium-max-loss").innerText())).toBe(net);
      expect(Math.abs(money(await page.getByTestId("premium-max-profit").innerText()) - (200 * 65 - net))).toBeLessThanOrEqual(1);
    });
  });
}
