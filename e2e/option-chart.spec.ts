import { test, expect, type Page } from "@playwright/test";
import { simulateChain, type OptionChain } from "../lib/options";
import { account, openApp, phone } from "./action-helpers";
import { CONTRACT_NO_LONG } from "../lib/chart/intervals";

/**
 * "View chart" on a strike of the phone's option chain opens the full chart the Trade page has for a share (candles, intervals, Studies, the phone bars), fed with the
 * contract's own candles by its instrument key. The header (name, Paper trade badge, premium and change) and the Buy button stay; the small line chart is only the fallback
 * for a contract with no candles, with a plain message. The candle feed is mocked here; nothing is made up in the app.
 */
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

/** 5-minute bars of 11 Nov 2026 (09:15 IST on), as /api/candles sends them: [epoch ms, o, h, l, c, volume, open interest] */
const bars = (stepMin: number, n = 50) =>
  Array.from({ length: n }, (_, i) => {
    const t = Date.UTC(2026, 10, 11, 3, 45 + i * stepMin); // 09:15 IST = 03:45 UTC
    const c = 16 + Math.sin(i / 5) * 2 + i * 0.03;
    return [t, c - 0.2, c + 0.6, c - 0.7, c, 1000 + i * 10, 400_000 + i * 120];
  });

const themeInit = (look: "light" | "dark" | "colour-blind") => (p: Page) =>
  p.addInitScript((l) => localStorage.setItem("zestoxx:theme:v1", JSON.stringify(l === "dark" ? { mode: "dark" } : l === "colour-blind" ? { mode: "light", cb: true } : { mode: "light" })), look);

async function open(page: Page, look: "light" | "dark" | "colour-blind", candles: "live" | "none") {
  const asked: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname === "/api/candles" || u.pathname === "/api/option-candles") asked.push(`${u.pathname}?${u.searchParams.toString()}`);
  });
  await openApp(page, "/app/options", account(), async (p) => {
    await themeInit(look)(p);
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: chain() }));
    await p.route("**/api/option-quote**", (r) => r.fulfill({ json: liveQuote }));
    await p.route("**/api/option-candles**", (r) =>
      r.fulfill({ json: { source: "live", candles: Array.from({ length: 30 }, (_, i) => ({ t: `2026-11-11T${String(9 + Math.floor(i / 12)).padStart(2, "0")}:${String((i % 12) * 5).padStart(2, "0")}:00+05:30`, o: 16 + i * 0.05, h: 16.5 + i * 0.05, l: 15.8 + i * 0.05, c: 16.2 + i * 0.07, v: 1000 })) } })
    );
    await p.route("**/api/candles**", (r) => {
      if (candles === "none") return r.fulfill({ json: { source: "unavailable", reason: "no candles" } });
      const q = new URL(r.request().url()).searchParams;
      const step = { "5m": 5, "15m": 15, "1D": 1 }[q.get("interval") ?? "5m"] ?? 5;
      return r.fulfill({ json: { source: "live", symbol: q.get("symbol"), interval: q.get("interval"), range: q.get("range"), bars: bars(step) } });
    });
  });
  await page.getByTestId("chain-spot-row").waitFor();
  await page.getByTestId("chain-ce-1500").click();
  await page.getByTestId("contract-chart").click();
  await expect(page.getByTestId("action-screen")).toHaveAttribute("aria-label", "Chart RELIANCE 12 NOV 1500 CE");
  return asked;
}

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`${w}x${h}`, () => {
    test.use(phone(w, h));

    for (const look of ["light", "dark", "colour-blind"] as const) {
      test(`${look}: a strike opens the full chart with its candles; the header and Buy stay; the interval and Studies work; Back returns to the chain`, async ({ page }, testInfo) => {
        const asked = await open(page, look, "live");
        // the header, as the Trade chart's: contract name, premium and change (the buttons below say Paper buy and Paper sell)
        await expect(page.getByTestId("action-symbol")).toHaveText("RELIANCE 12 NOV 1500 CE");
        await expect(page.getByTestId("strip-price")).toHaveText("₹18.35");
        await expect(page.getByTestId("strip-change")).toHaveText("+2.10");
        await expect(page.getByTestId("strip-pct")).toHaveText("+12.92%");
        // the full chart: the Trade page's own (candles on a canvas, the phone bars), not the small line
        const full = page.getByTestId("contract-chart-full");
        await expect(full).toBeVisible();
        await expect(full.getByTestId("chart-with-tools")).toHaveAttribute("data-phone", "portrait");
        await expect(full.locator("canvas").first()).toBeVisible();
        await expect(page.getByTestId("chart-controls")).toBeVisible();
        await expect(page.getByText("5-min closes")).toHaveCount(0); // the small line chart is not drawn
        // the candles asked for are the contract's, by its key, today's session in 5-minute candles
        await expect.poll(() => asked.some((a) => a.startsWith("/api/candles?") && a.includes(`symbol=${encodeURIComponent(KEY)}`) && a.includes("interval=5m") && a.includes("range=1D"))).toBe(true);
        expect(asked.some((a) => a.startsWith("/api/option-candles"))).toBe(false); // the small chart's feed is not used
        expect(asked.some((a) => a.includes("symbol=RELIANCE"))).toBe(false);
        await page.screenshot({ path: testInfo.outputPath(`option-chart-${look}-${w}.png`) });

        // switch the interval: 15 minutes
        await page.getByTestId("ibar-15m").click();
        await expect(page.getByTestId("ibar-15m")).toHaveAttribute("aria-checked", "true");
        await expect.poll(() => asked.some((a) => a.includes(`symbol=${encodeURIComponent(KEY)}`) && a.includes("interval=15m"))).toBe(true);
        // weekly and monthly are not offered for a contract, with the reason
        await page.getByTestId("interval-button").click();
        await expect(page.getByText(CONTRACT_NO_LONG)).toHaveCount(2);
        await page.getByTestId("interval-sheet").getByTestId("sheet-close").click();
        // only the short ranges
        await page.getByTestId("date-range-button").click();
        for (const r of ["1D", "5D", "1M", "3M"]) await expect(page.getByTestId(`range-${r}`)).toBeVisible();
        for (const r of ["6M", "1Y", "5Y", "All"]) await expect(page.getByTestId(`range-${r}`)).toHaveCount(0);
        await page.getByTestId("range-sheet").getByTestId("sheet-close").click();

        // Studies: open interest is real for a contract and can be added
        await page.getByTestId("studies-button").click();
        await expect(page.getByTestId("add-oi")).toBeEnabled();
        await page.getByTestId("add-oi").click();
        await page.getByTestId("studies-sheet").getByTestId("sheet-close").click();
        await expect(page.getByTestId("studies-button")).toHaveAttribute("aria-label", /Studies: 4 on the chart/);
        // the view picked here is not saved over the one chosen for shares
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("zestoxx:chart-settings:v1") ?? "{}"));
        expect(saved.interval ?? null).toBeNull();
        expect(saved.range ?? null).toBeNull();

        // Buy: reachable, and nothing covers it
        const buy = page.getByTestId("contract-chart-buy");
        await expect(buy).toBeVisible();
        await expect(buy).toHaveText("Paper buy");
        await expect(buy).toHaveAttribute("aria-label", "Paper buy RELIANCE 12 NOV 1500 CE");
        const box = (await buy.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.y + box.height).toBeLessThanOrEqual(h + 0.5);
        expect(await buy.evaluate((e) => { const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!top && e.contains(top); })).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

        // Back: to the contract's sheet, and then to the chain
        await page.getByTestId("action-back").click();
        await expect(page.getByTestId("contract-sheet")).toBeVisible();
        await page.getByTestId("contract-sheet").getByTestId("sheet-close").click();
        await expect(page.getByTestId("chain-spot-row")).toBeVisible();
      });
    }

    test("Buy opens the option order screen for that strike, and Back returns to the chart", async ({ page }) => {
      await open(page, "light", "live");
      await page.getByTestId("contract-chart-buy").click();
      await expect(page).toHaveURL(/act=option&u=RELIANCE&x=2026-11-12&k=1500&t=CE&side=buy/);
      await page.getByTestId("action-back").click();
      await expect(page.getByTestId("contract-chart-full")).toBeVisible();
    });

    test("a contract with no candles: the small chart with a plain message, and Buy still works", async ({ page }) => {
      await open(page, "dark", "none");
      await expect(page.getByTestId("contract-chart-fallback")).toBeVisible();
      await expect(page.getByTestId("contract-chart-nocandles")).toContainText("No candles are available for this contract");
      await expect(page.getByTestId("contract-chart-plot").locator("svg")).toBeVisible(); // today's closes as a line
      await expect(page.getByTestId("contract-chart-full")).toHaveCount(0);
      await expect(page.getByTestId("contract-chart-buy")).toBeVisible();
    });
  });
}
