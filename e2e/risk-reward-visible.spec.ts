import { test, expect, type Page } from "@playwright/test";
import { bsm } from "../lib/fno/pricing";
import { account, openApp, phone } from "./action-helpers";
import { withTheme } from "./theme-helpers";

/**
 * "Risk and reward" in the F&O analyzer is its own section right under the result (the "In plain words" block that ends with the result sentence), open on a
 * phone, not inside a closed fold. It shows for any trade that has one entry price (the net premium per unit, or the futures price), also with the entry box
 * empty (the chain's price is then the entry), and says "no single entry price" only when the legs really cannot be read as one position.
 * At 360 and 390 px, in the light, dark and colour-blind looks. Screenshots go to test-results/ only.
 */
const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;
const look = (l: (typeof LOOKS)[number]) => async (p: Page): Promise<void> => {
  await withTheme(p, l === "dark" ? { mode: "dark" } : l === "colour-blind" ? { mode: "light", colourBlind: true } : { mode: "light" });
};
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth);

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

async function openAnalyzer(page: Page, l: (typeof LOOKS)[number], preset: string) {
  await openApp(page, "/app/fno", account(), async (p) => {
    await look(l)(p);
    await p.route("**/api/watchlist-search**", (r) => r.fulfill({ json: { results: [{ symbol: "NIFTY50", name: "Nifty 50 Index", kind: "index", fno: true }], more: false } }));
    await p.route("**/api/fno/snapshot**", (r) => r.fulfill({ json: snapshot() }));
  });
  await page.waitForSelector('[data-testid="priced-at"]', { timeout: 30_000 });
  await page.getByRole("button", { name: preset, exact: true }).click();
}

const entryOfSection = async (page: Page) => Number(/Entry price ([\d.]+) per unit/.exec(await page.getByTestId("rr-body").innerText())![1]);
const entryBoxes = (page: Page) => page.locator('label:has-text("Entry price") + input');

/** the section is open, whole, under the result sentence and above the Greeks fold; no fold has to be opened */
async function expectVisibleUnderResult(page: Page, w: number) {
  const rr = page.getByTestId("risk-reward");
  await rr.scrollIntoViewIfNeeded();
  await expect(rr).toBeVisible();
  await expect(rr.getByRole("heading", { name: "Risk and reward" })).toBeVisible();
  // the premium fold (when the trade has options) stays closed: the section is not inside it
  if (await page.locator('button[data-fold="Premium and limits"]').count()) await expect(page.locator('button[data-fold="Premium and limits"]')).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("risk-reward").locator("xpath=ancestor::*[@aria-label=\"Premium and limits\"]")).toHaveCount(0);
  for (const id of ["rr-stop", "rr-target", "rr-ratio-1:1", "rr-ratio-1:2", "rr-ratio-1:3", "rr-ratio-custom"]) await expect(page.getByTestId(id)).toBeVisible();
  // directly under the plain-words section (which ends with the result sentence), above the Greeks fold
  const words = await page.getByRole("region", { name: "In plain words" }).boundingBox();
  const sec = (await rr.boundingBox())!;
  const greeks = (await page.locator('button[data-fold="Greeks"]').boundingBox())!;
  expect(sec.y).toBeGreaterThanOrEqual(words!.y + words!.height - 1);
  expect(sec.y + sec.height).toBeLessThanOrEqual(greeks.y + 1);
  expect(sec.y - (words!.y + words!.height), "nothing sits between the result sentence and the section").toBeLessThan(40);
  expect(sec.x).toBeGreaterThanOrEqual(0);
  expect(sec.x + sec.width).toBeLessThanOrEqual(w + 0.5);
  expect(await noSideways(page)).toBe(true);
}

/** a stop-loss and a 1:2 ratio give the target; max loss, max profit, reward to risk and the break-even follow */
async function expectOutputs(page: Page, entry: number, qty: number, side: "long" | "short") {
  const stop = Math.round(entry * (side === "long" ? 0.8 : 1.2) * 100) / 100;
  await page.getByTestId("rr-ratio-1:2").click();
  await page.getByTestId("rr-stop").fill(String(stop));
  const target = Math.round((entry + (side === "long" ? 1 : -1) * 2 * Math.abs(entry - stop)) * 100) / 100;
  // the section works from the entry to full precision; the page shows it to two decimals
  await expect.poll(async () => Math.abs(Number(await page.getByTestId("rr-target").inputValue()) - target)).toBeLessThan(0.03);
  const money = async (id: string) => Number((await page.getByTestId(id).innerText()).replace(/[^\d.]/g, ""));
  expect(Math.abs((await money("rr-max-loss")) - Math.abs(entry - stop) * qty)).toBeLessThan(1);
  expect(Math.abs((await money("rr-max-profit")) - Math.abs(target - entry) * qty)).toBeLessThan(1);
  await expect(page.getByTestId("rr-ratio")).toHaveText(/^1 : 2(\.0\d?)?$/);
  expect(Math.abs((await money("rr-breakeven")) - entry)).toBeLessThan(0.01);
}

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`risk and reward: ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("a long call with the entry box empty: the section is there, open, under the result sentence, with the chain's price as the entry", async ({ page }, testInfo) => {
        await openAnalyzer(page, l, "Long call");
        await expect(entryBoxes(page).first()).toHaveValue("");
        await expect(entryBoxes(page).first()).toHaveAttribute("placeholder", /^Chain \d/);
        await expectVisibleUnderResult(page, w);
        const chain = Number(/Chain ([\d.]+)/.exec((await entryBoxes(page).first().getAttribute("placeholder"))!)![1]);
        expect(Math.abs((await entryOfSection(page)) - chain)).toBeLessThan(0.01);
        await expect(page.getByTestId("risk-reward")).toContainText("you pay the premium");
        await expectOutputs(page, chain, 65, "long");
        await page.getByTestId("risk-reward").scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`rr-long-call-${l}-${w}.png`) });
        expect(await noSideways(page)).toBe(true);
      });

      test("a typed entry price becomes the entry", async ({ page }) => {
        await openAnalyzer(page, l, "Long call");
        await entryBoxes(page).first().fill("120");
        await expectVisibleUnderResult(page, w);
        expect(await entryOfSection(page)).toBe(120);
        await expectOutputs(page, 120, 65, "long");
      });

      test("a long put", async ({ page }, testInfo) => {
        await openAnalyzer(page, l, "Long put");
        await expectVisibleUnderResult(page, w);
        const chain = Number(/Chain ([\d.]+)/.exec((await entryBoxes(page).first().getAttribute("placeholder"))!)![1]);
        expect(Math.abs((await entryOfSection(page)) - chain)).toBeLessThan(0.01);
        await expectOutputs(page, chain, 65, "long");
        await page.getByTestId("risk-reward").scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`rr-long-put-${l}-${w}.png`) });
      });

      test("a straddle with the same lots on both legs is one position (the package's price); with different lots there is no single entry price, and it says so", async ({ page }, testInfo) => {
        await openAnalyzer(page, l, "Long straddle");
        await expectVisibleUnderResult(page, w);
        const both = (await entryBoxes(page).evaluateAll((els) => els.map((e) => (e as HTMLInputElement).placeholder))).map((p) => Number(/([\d.]+)$/.exec(p)![1]));
        expect(both).toHaveLength(2);
        expect(Math.abs((await entryOfSection(page)) - (both[0] + both[1]))).toBeLessThan(0.02);
        // one leg to two lots: the legs have different quantities
        await page.locator('label:has-text("Lots") + input').nth(1).fill("2");
        await expect(page.getByTestId("rr-none")).toBeVisible();
        await expect(page.getByTestId("rr-none")).toContainText("no single entry price");
        await expect(page.getByTestId("rr-none")).toContainText("different quantities");
        await expect(page.getByTestId("rr-stop")).toHaveCount(0);
        await page.getByTestId("risk-reward").scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`rr-straddle-none-${l}-${w}.png`) });
        expect(await noSideways(page)).toBe(true);
      });

      test("a short straddle (a credit) is a short position: the stop-loss goes above the entry", async ({ page }) => {
        await openAnalyzer(page, l, "Short straddle");
        await expectVisibleUnderResult(page, w);
        await expect(page.getByTestId("risk-reward")).toContainText("you receive the premium");
        const entry = await entryOfSection(page);
        await expectOutputs(page, entry, 65, "short");
      });

      test("futures: a long and a short future have the futures price as the entry", async ({ page }, testInfo) => {
        await openAnalyzer(page, l, "Long future");
        await expectVisibleUnderResult(page, w);
        await expect(page.getByTestId("risk-reward")).toContainText("you buy at it");
        const entry = await entryOfSection(page);
        expect(entry).toBeGreaterThan(20000);
        await expectOutputs(page, entry, 65, "long");
        await expect(page.getByTestId("risk-reward")).toContainText("Break-even (entry price)");
        await page.getByTestId("risk-reward").scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`rr-long-future-${l}-${w}.png`) });
        await page.getByRole("button", { name: "Short future", exact: true }).click();
        await expect(page.getByTestId("risk-reward")).toContainText("you sell at it");
        await expectOutputs(page, await entryOfSection(page), 65, "short");
      });
    });
  }
}
