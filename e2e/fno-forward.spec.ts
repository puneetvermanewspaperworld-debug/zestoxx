import { test, expect, type Page } from "@playwright/test";
import { bsm } from "../lib/fno/pricing";
import { gotoHydrated, hydrated } from "./hydrate";

/**
 * What the options say about their own forward, on the analyzer page. Nifty 25,698.90 on Friday 4 Dec 2026, during the session; the 8 Dec options
 * priced so their parity forward is 53.9 points above the index (the Costs fields' carry would give 15), the 29 Dec options at the futures' 7.5%
 * carry, and a chain whose parity forwards disagree with one another.
 */
const SPOT = 25698.9;
const NOW = "2026-12-04T15:25:00+05:30";
const R = 0.065;

function snapshot(expiry: string, carryPoints: number, dte: number, disagree = false) {
  const T = dte / 365;
  const qChain = R - Math.log((SPOT + carryPoints) / SPOT) / T;
  const leg = (type: "CE" | "PE", k: number) => {
    const p = bsm(type, SPOT, k, T, 0.17, R, qChain).price + (disagree && type === "CE" && k === 25700 ? 20 : 0);
    return { ltp: p, bid: p - 0.4, ask: p + 0.4, oi: 1000, iv: 13, delta: null, gamma: null, theta: null, vega: null, lastTrade: "2026-12-04T15:24:50+05:30" };
  };
  const chain = [];
  for (let k = 25200; k <= 26200; k += 50) chain.push({ strike: k, ce: leg("CE", k), pe: leg("PE", k) });
  return { asOf: NOW, feedAsOf: NOW, source: "live", underlying: "NIFTY", expiry, expiries: [expiry], spot: SPOT, chainSpot: SPOT, vix: 11.5, vixPrevClose: 11.8, vixPercentile: 10, atmIv: 12, lot: 65, step: 50, pcr: 1, chain, indexPE: null };
}
// days from 15:25 on Friday 4 Dec to 15:30 IST on the expiry date
const days = (expiry: string) => (Date.parse(`${expiry}T15:30:00+05:30`) - Date.parse(NOW)) / 86_400_000;

async function open(page: Page, snap: unknown) {
  await page.route("**/api/fno/snapshot**", (r) => r.fulfill({ json: snap }));
  await page.clock.install({ time: new Date("2026-12-04T15:25:00+05:30") });
  await gotoHydrated(page, "/app/fno");
  await page.waitForSelector('[data-testid="priced-at"]', { timeout: 30_000 });
  await hydrated(page.getByTestId("app-content"));
  const x = page.getByTestId("guest-notice-dismiss");
  if (await x.isVisible()) await x.dispatchEvent("click");
  await page.getByRole("button", { name: "Bull call spread", exact: true }).click();
  await page.waitForTimeout(700);
  // on a phone the market fields (and the note under them) are behind one line that says what they hold: open it
  const inputs = page.getByTestId("fno-inputs-toggle");
  if ((await inputs.isVisible()) && (await inputs.getAttribute("aria-expanded")) === "false") await inputs.click();
}

for (const [name, vp, mobile] of [["a wide screen", { width: 1280, height: 900 }, false], ["a phone", { width: 390, height: 844 }, true]] as const) {
  test.describe(name, () => {
    test.use({ viewport: vp, isMobile: mobile, hasTouch: mobile });

    test("options that agree with each other but sit 54 points above the index: a note with the two numbers, and no warning", async ({ page }) => {
      await open(page, snapshot("2026-12-08", 53.9, days("2026-12-08")));
      const note = page.getByTestId("fwd-note");
      await expect(note).toBeVisible();
      await expect(note).toContainText("The options imply a forward 54 points above the index; carry at the assumed rate would be 15 points.");
      await expect(note).not.toContainText(/stale|misalign|wrong/i);
      await expect(page.getByText("option prices may not match the index level")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test("options whose forward the carry band can explain (about 7.5% over 25 days): no note, no warning", async ({ page }) => {
      await open(page, snapshot("2026-12-29", 131.9, days("2026-12-29")));
      await expect(page.getByTestId("fwd-note")).toHaveCount(0);
      await expect(page.getByText("option prices may not match the index level")).toHaveCount(0);
    });
  });
}

test.describe("a wide screen", () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  test("parity forwards that disagree with one another: a warning in the strike comparison, and no note", async ({ page }) => {
    await open(page, snapshot("2026-12-08", 53.9, days("2026-12-08"), true));
    await expect(page.getByTestId("fwd-note")).toHaveCount(0);
    const cmp = page.locator('[aria-label="Strike comparison"]');
    await expect(cmp).toContainText("Check these volatilities");
    await expect(cmp).toContainText("option prices may not match the index level");
    await expect(cmp).toContainText("parity forwards near the money span");
  });
});
