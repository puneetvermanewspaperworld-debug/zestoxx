import { test, expect, type Page } from "@playwright/test";
import { simulateChain, type OptionChain } from "../lib/options";
import { makeContractId } from "../lib/contract";
import { CONTRACT_CHART_NOTE } from "../lib/chart/contract";
import { SELL_NOT_HELD } from "../lib/sell-shortcut";
import { account, openApp, phone } from "./action-helpers";
import { measureShare } from "./screen-share";

/**
 * An option contract's chart has the same full-screen layout as a share's Trade chart: a header row (back, the contract's name, its premium and change), the chart with its
 * interval row and tools using everything down to the bar, and Paper buy and Paper sell in that bar. What used to be written above and below the chart (what the contract is,
 * when the candles start, how many are held) is behind one small info button, in full. At 360 and 390 px in the light, dark and colour-blind looks: the chart is at least 60%
 * of the screen's height, nothing scrolls sideways or up and down, Buy and Sell are in view with no scrolling, Sell is on only when the contract is held, and a contract that
 * is not in the chain (an expired one) has a plain message and no chart. Screenshots go to test-results/ only.
 */
const look = (l: "light" | "dark" | "colour-blind") => async (p: Page): Promise<void> => {
  await p.addInitScript((x) => localStorage.setItem("zestoxx:theme:v1", JSON.stringify(x === "dark" ? { v: 1, mode: "dark" } : x === "colour-blind" ? { v: 1, mode: "light", cb: true, colourBlind: true } : { v: 1, mode: "light" })), l);
};
const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;
// before this change the chart had a frame of a fixed height inside a scrolling form: 52.4% of the screen at 360x800 and 54.9% at 390x844, with Sell below the fold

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

async function mock(p: Page, l: (typeof LOOKS)[number], c: OptionChain) {
  await look(l)(p);
  await p.route("**/api/options-chain**", (r) => r.fulfill({ json: c }));
  await p.route("**/api/option-quote**", (r) => r.fulfill({ json: liveQuote }));
  await p.route("**/api/candles**", (r) => {
    const q = new URL(r.request().url()).searchParams;
    return r.fulfill({ json: { source: "live", symbol: q.get("symbol"), interval: q.get("interval"), range: q.get("range"), bars: bars() } });
  });
}

async function openContract(page: Page, l: (typeof LOOKS)[number], holding: boolean) {
  const c = chain();
  const id = makeContractId({ underlying: "RELIANCE", expiry: EXPIRIES[0], strike: 1500, type: "CE", key: KEY });
  await openApp(page, "/app/options", account(holding ? { holdings: { [id]: { qty: c.lotSize, avgPrice: 15.5 } } } : {}), (p) => mock(p, l, c));
  await page.getByTestId("chain-spot-row").waitFor();
  await page.getByTestId("chain-ce-1500").click();
  await page.getByTestId("contract-chart").click();
  await expect(page.getByTestId("contract-chart-full").locator("canvas").first()).toBeVisible();
  await page.getByTestId("trade-chart").waitFor();
}

const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!;

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`contract chart full screen ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("it is laid out as the Trade chart is: header, the chart down to the bar, Buy and Sell in view; the chart is at least 60% of the screen; nothing scrolls", async ({ page }, testInfo) => {
        await openContract(page, l, true);
        const header = await box(page, "contract-chart-header");
        const frame = await box(page, "contract-chart-full");
        const bar = await box(page, "contract-chart-trade");
        const m = await measureShare(page);
        console.log(`contract chart share ${w}x${h} ${l}: chart ${m.chart.w}x${m.chart.h} = ${m.share}% of the screen (before: ${h === 800 ? "308x419 = 52.4%" : "338x463 = 54.9%"}); header ${Math.round(header.height)} px, bar ${Math.round(bar.height)} px`);
        expect(m.share, `the chart is ${m.share}% of the screen`).toBeGreaterThanOrEqual(60);
        // the header is the Trade chart's height, at the top; the chart is under it and takes everything to the bar; the bar is at the foot
        expect(Math.round(header.height)).toBe(52);
        expect(Math.round(header.y)).toBe(0);
        expect(Math.abs(frame.y - (header.y + header.height))).toBeLessThanOrEqual(1);
        expect(Math.abs(frame.y + frame.height - bar.y)).toBeLessThanOrEqual(1);
        expect(Math.round(bar.y + bar.height)).toBe(h);
        expect(Math.round(frame.width)).toBe(w); // full width
        // nothing scrolls, either way
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        expect(await page.getByTestId("action-screen").evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
        // the chart's own rows: intervals and tools are inside the chart, as on the Trade chart
        await expect(page.getByTestId("chart-controls")).toBeVisible();
        await expect(page.getByTestId("tools-button")).toBeVisible();
        await expect(page.getByTestId("tool-rail")).toHaveCount(0);
        // Buy and Sell: side by side in the bar, in view with no scrolling, at least 44 px tall, and nothing covers them
        for (const id of ["contract-chart-buy", "contract-chart-sell"]) {
          const b = await box(page, id);
          expect(b.height, id).toBeGreaterThanOrEqual(44);
          expect(b.y + b.height, id).toBeLessThanOrEqual(h + 0.5);
          expect(b.x, id).toBeGreaterThanOrEqual(0);
          expect(b.x + b.width, id).toBeLessThanOrEqual(w + 0.5);
          expect(await page.getByTestId(id).evaluate((e) => { const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!top && e.contains(top); }), id).toBe(true);
        }
        const buy = await box(page, "contract-chart-buy");
        const sell = await box(page, "contract-chart-sell");
        expect(Math.abs(buy.y - sell.y)).toBeLessThanOrEqual(1);
        expect(sell.x).toBeGreaterThan(buy.x + buy.width - 1);
        await expect(page.getByTestId("contract-chart-buy")).toHaveText("Paper buy");
        await expect(page.getByTestId("contract-chart-sell")).toHaveText("Paper sell");
        await expect(page.getByTestId("contract-chart-buy")).toBeEnabled();
        await expect(page.getByTestId("contract-chart-sell")).toBeEnabled(); // held
        // the header: the contract's name, its premium and change (no text above or below the chart)
        await expect(page.getByTestId("action-symbol")).toHaveText("RELIANCE 12 NOV 1500 CE");
        await expect(page.getByTestId("strip-price")).toHaveText("₹18.35");
        await expect(page.getByTestId("contract-chart-kind")).toHaveCount(0);
        await expect(page.getByTestId("contract-chart-note")).toHaveCount(0);
        await expect(page.getByTestId("contract-chart-held")).toHaveCount(0);
        await page.screenshot({ path: testInfo.outputPath(`contract-full-${l}-${w}.png`) });
      });

      test("the info button holds every note that was above and below the chart, in full", async ({ page }, testInfo) => {
        await openContract(page, l, true);
        const info = page.getByTestId("contract-chart-info");
        await expect(info).toHaveAttribute("aria-label", "About this chart");
        const ib = await box(page, "contract-chart-info");
        expect(ib.width).toBeGreaterThanOrEqual(44);
        expect(ib.height).toBeGreaterThanOrEqual(44);
        expect(ib.x + ib.width).toBeLessThanOrEqual(w + 0.5);
        const before = await box(page, "contract-chart-full");
        await info.tap();
        const dialog = page.getByTestId("contract-chart-info-dialog");
        await expect(dialog).toBeVisible();
        await expect(page.getByTestId("contract-chart-kind")).toHaveText(/^Call · expires 12 Nov 2026 · the contract's premium$/);
        await expect(page.getByTestId("contract-chart-note")).toHaveText(CONTRACT_CHART_NOTE);
        await expect(page.getByTestId("contract-chart-note")).toContainText("Candles start the day the contract was listed.");
        await expect(page.getByTestId("contract-chart-held")).toHaveText(/^You hold \d+ of this contract\.$/);
        // it fits the screen, and opening it does not move the chart
        const db = await box(page, "contract-chart-info-dialog");
        expect(db.x + db.width).toBeLessThanOrEqual(w + 0.5);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        const after = await box(page, "contract-chart-full");
        expect(after).toEqual(before);
        await page.screenshot({ path: testInfo.outputPath(`contract-full-info-${l}-${w}.png`) });
        // Escape closes the notes and leaves the chart screen open; the close button does too
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(page.getByTestId("contract-chart-full")).toBeVisible();
        await info.tap();
        await dialog.getByTestId("sheet-close").tap();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByTestId("contract-chart-full")).toBeVisible();
      });

      test("the chart's lines and tools work as on the Trade chart: the average price with its profit or loss, the Lines switch, the drawing tools", async ({ page }) => {
        await openContract(page, l, true);
        await page.getByTestId("trade-lines").waitFor({ timeout: 15_000 });
        await expect(page.getByTestId("trade-tag-avg")).toBeVisible();
        const tag = await box(page, "trade-tag-avg");
        const chart = await box(page, "trade-chart");
        expect(tag.x + tag.width, "the tag is left of the price axis").toBeLessThanOrEqual(chart.x + chart.width + 0.5);
        await page.getByTestId("tools-button").tap();
        await expect(page.getByTestId("tool-rail")).toBeVisible();
        expect(Math.round((await box(page, "trade-chart")).width)).toBe(Math.round(chart.width));
        await page.getByTestId("tool-hline").tap();
        await expect(page.getByTestId("tool-rail")).toHaveCount(0);
        await expect(page.getByTestId("chart-with-tools")).toHaveAttribute("data-tool", "hline");
        // Buy opens the option order screen on a purchase
        await page.getByTestId("contract-chart-buy").tap();
        await expect(page).toHaveURL(/act=option.*side=buy/);
      });

      test("Sell is on only when the contract is held, and the info says why when it is not; Buy is always there", async ({ page }) => {
        await openContract(page, l, false);
        await expect(page.getByTestId("contract-chart-buy")).toBeEnabled();
        await expect(page.getByTestId("contract-chart-sell")).toBeDisabled();
        await expect(page.getByTestId("trade-lines")).toHaveCount(0);
        await page.getByTestId("contract-chart-info").tap();
        await expect(page.getByTestId("contract-chart-held")).toHaveText(SELL_NOT_HELD);
      });
    });
  }

  test.describe(`contract chart not in the chain ${w}x${h}`, () => {
    test.use(phone(w, h));

    test("an expired contract keeps the plain message: no chart, no Buy or Sell, and Back works", async ({ page }) => {
      const c = chain();
      await openApp(page, `/app/options?act=ochart&u=RELIANCE&x=${EXPIRIES[0]}&k=9999&t=CE`, account(), (p) => mock(p, "light", c));
      await expect(page.getByTestId("contract-chart-missing")).toContainText("This contract is not in the option chain right now");
      await expect(page.getByTestId("contract-chart-full")).toHaveCount(0);
      await expect(page.getByTestId("trade-chart")).toHaveCount(0);
      await expect(page.getByTestId("contract-chart-buy")).toHaveCount(0);
      await expect(page.getByTestId("contract-chart-sell")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.getByTestId("action-back").click();
      await expect(page.getByTestId("contract-chart-missing")).toHaveCount(0);
    });
  });
}
