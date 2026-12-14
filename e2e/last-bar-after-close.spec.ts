import { expect, test } from "@playwright/test";
import { account, openApp, phone } from "./action-helpers";
import { mockMarket } from "./chart-helpers";
import { gotoHydrated } from "./hydrate";
import { intradayScenario, candlesFor, type Row } from "./technicals-fixtures";

/**
 * The last 5-minute bar after the close (the 15:25 to 15:30 one). A page that read its candles in the last minute of trading holds that bar partly built, and with
 * the market shut it stopped asking again: the bar stayed as it was, though Technicals counted it as closed. Once it is complete (two minutes after the close, as
 * the daily bar is due fifteen) the candles are read once more and the bar is the whole one, in Technicals and on the chart.
 * The clock is the app's own fake one; the feed is mocked: the first answer holds the last bar as it was at 15:29:30, the later one as it finished.
 */
const DAY = "2026-11-11";
const IST = (t: string) => new Date(`${DAY}T${t.length === 5 ? `${t}:00` : t}+05:30`);
const PARTIAL = 1004;
const FINISHED = 1009;
const five = (seen: string[]) => seen.filter((s) => s.includes("interval=5m")).length;

/** 5-minute rows from 09:15 to the 15:25 bar; the last one is as the feed has it at the moment */
const rows = (finished: boolean): Row[] => {
  const all = intradayScenario(300, 1, DAY, 15 * 60 + 30);
  const last = all[all.length - 1];
  all[all.length - 1] = finished ? [last[0], 1003, 1010, 1002, FINISHED, 900] : [last[0], 1003, 1005, 1002.5, PARTIAL, 120];
  return all;
};

test.describe("the last 5-minute bar after the close", () => {
  test.use(phone(390, 844));

  test("Technicals: read once more when the bar is complete, and not before, and not again", async ({ page }) => {
    const seen: string[] = [];
    let finished = false;
    await openApp(page, "/app/technicals/RELIANCE", account(), async (p) => {
      await p.clock.setSystemTime(IST("15:29:30"));
      await candlesFor(p, (_s, interval) => (interval === "5m" ? rows(finished) : []), seen);
    });
    await page.getByTestId("tech-frames").getByRole("button", { name: "5m", exact: true }).click();
    const chart = page.getByTestId("tech-chart");
    await expect(chart).toHaveAttribute("data-last-close", String(PARTIAL));
    expect(five(seen)).toBe(1);

    // 15:31: the market is shut, the bar is not complete yet: no request, and the page does not say "live"
    await page.clock.setSystemTime(IST("15:31:00"));
    await page.clock.runFor(16_000);
    await expect(page.getByTestId("tech-freshness")).toHaveAttribute("data-state", "last-session");
    expect(five(seen)).toBe(1);
    await expect(chart).toHaveAttribute("data-last-close", String(PARTIAL));

    // 15:33: complete. The feed has it whole: one request, and the bar on the chart is the whole one
    finished = true;
    await page.clock.setSystemTime(IST("15:33:00"));
    await page.clock.runFor(16_000);
    await expect(chart).toHaveAttribute("data-last-close", String(FINISHED));
    await expect(page.getByTestId("tech-freshness")).toContainText("up to 15:30 on 11 Nov 2026");
    expect(five(seen)).toBe(2);

    // and no more, however long the page stays open
    for (let i = 0; i < 6; i++) await page.clock.runFor(60_000);
    await page.waitForTimeout(300);
    expect(five(seen)).toBe(2);
  });

  test("Technicals: a page opened after the close gets the whole bar in its first request", async ({ page }) => {
    const seen: string[] = [];
    await openApp(page, "/app/technicals/RELIANCE", account(), async (p) => {
      await p.clock.setSystemTime(IST("16:10"));
      await candlesFor(p, (_s, interval) => (interval === "5m" ? rows(true) : []), seen);
    });
    await page.getByTestId("tech-frames").getByRole("button", { name: "5m", exact: true }).click();
    await expect(page.getByTestId("tech-chart")).toHaveAttribute("data-last-close", String(FINISHED));
    await page.clock.runFor(120_000);
    expect(five(seen)).toBe(1);
  });

  test("the Trade chart: the candles are read again once the bar is complete, and the chart shows the whole bar", async ({ page }) => {
    const seen: string[] = [];
    let finished = false;
    await mockMarket(page, { seen });
    await page.route("**/api/candles**", (r) => {
      const u = new URL(r.request().url());
      if (u.searchParams.get("interval") !== "5m") return r.fallback();
      seen.push(u.search);
      return r.fulfill({ json: { source: "live", symbol: "RELIANCE", bars: rows(finished) } });
    });
    await page.clock.setSystemTime(IST("15:29:30"));
    await gotoHydrated(page, "/app/trade/RELIANCE");
    const chart = page.getByTestId("trade-chart");
    await chart.waitFor({ timeout: 30_000 });
    await page.getByTestId("interval-button").click();
    await page.getByTestId("interval-5m").click();
    const lastClose = async () => JSON.parse((await chart.getAttribute("data-series")) ?? "{}").lastClose;
    await expect.poll(lastClose, { timeout: 15_000 }).not.toBeNull();
    const before = five(seen);
    expect(before).toBeGreaterThanOrEqual(1);

    // 15:31, not complete: the candles are not read again (the market being shut stops the minute refresh)
    await page.clock.setSystemTime(IST("15:31:00"));
    await page.clock.runFor(61_000);
    expect(five(seen)).toBe(before);

    // 15:33, complete: read once more, and the last bar is the whole one
    finished = true;
    await page.clock.setSystemTime(IST("15:33:00"));
    await page.clock.runFor(61_000);
    await expect.poll(lastClose, { timeout: 15_000 }).toBe(FINISHED);
    expect(five(seen)).toBe(before + 1);
    for (let i = 0; i < 4; i++) await page.clock.runFor(61_000);
    await page.waitForTimeout(300);
    expect(five(seen)).toBe(before + 1);
  });
});

