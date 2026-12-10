import { expect, test, type Page } from "@playwright/test";
import { account, openApp, phone } from "./action-helpers";
import { candlesFor, dailyScenario, dayMs, mk, weekdaysUpTo, type Row } from "./technicals-fixtures";
import { withTheme } from "./theme-helpers";

/**
 * Technicals fixes: the daily candle after the close, the price tags on the chart, and the desktop sidebar link.
 * The clock is the app's own fake one (mockMarket starts it at 13:50 IST on 11 Nov 2026, a trading day).
 */
const DAY = "2026-11-11";
const IST = (hhmm: string) => new Date(`${DAY}T${hhmm}:00+05:30`);
const dailyRequests = (seen: string[]) => seen.filter((s) => s.includes("interval=1D")).length;

test.describe("the daily candle after the close", () => {
  test.use(phone(390, 844));

  test("the session's own bar is asked for once when it is due, never sooner and never again", async ({ page }) => {
    const seen: string[] = [];
    let official = false; // what the feed answers: the history only, then the history with the day's own bar
    const base = dailyScenario("2026-11-10"); // ends yesterday
    const today: Row = mk(dayMs(DAY), 1018, 1033.5, 2500, 1041, 1017);
    await openApp(page, "/app/technicals/RELIANCE", account(), async (p) => {
      await candlesFor(p, (_s, interval) => (interval === "1D" && official ? [...base, today] : base), seen);
    });
    // 13:50, the market open: the page says today's bar has not arrived (it never has one during the session)
    await expect(page.getByTestId("tech-freshness")).toHaveAttribute("data-state", "delayed");
    expect(dailyRequests(seen)).toBe(1);

    // 15:36: the market is shut and the bar is not due yet: "Last session", and the page says the day's bar is not in; no request
    await page.clock.setSystemTime(IST("15:36"));
    await page.clock.runFor(16_000);
    const f = page.getByTestId("tech-freshness");
    await expect(f).toHaveAttribute("data-state", "last-session");
    await expect(f).toContainText("Last session.");
    await expect(f).toContainText("The bar for 11 Nov 2026 is not in yet.");
    expect(dailyRequests(seen)).toBe(1);
    await expect(page.getByTestId("tech-chart")).toHaveAttribute("data-bars", "261");

    // 15:46: due. The feed now has it. One request, the bar is added, and the words no longer say it is missing
    official = true;
    await page.clock.setSystemTime(IST("15:46"));
    await page.clock.runFor(16_000);
    await expect(page.getByTestId("tech-chart")).toHaveAttribute("data-bars", "262");
    await expect(f).toHaveAttribute("data-state", "last-session");
    await expect(f).toContainText("Last session.");
    await expect(f).toContainText("up to 11 Nov 2026");
    await expect(f).not.toContainText("not in yet");
    expect(dailyRequests(seen)).toBe(2);

    // and no more, however long the page stays open
    for (let i = 0; i < 6; i++) await page.clock.runFor(60_000);
    await page.waitForTimeout(300);
    expect(dailyRequests(seen)).toBe(2);
  });

  test("a page opened after the close gets the bar in its first request and asks for nothing more", async ({ page }) => {
    const seen: string[] = [];
    const base = dailyScenario("2026-11-10");
    const today: Row = mk(dayMs(DAY), 1018, 1033.5, 2500, 1041, 1017);
    await openApp(page, "/app/technicals/RELIANCE", account(), async (p) => {
      await p.clock.setSystemTime(IST("16:10"));
      await candlesFor(p, () => [...base, today], seen);
    });
    await expect(page.getByTestId("tech-chart")).toHaveAttribute("data-bars", "262");
    await expect(page.getByTestId("tech-freshness")).toContainText("up to 11 Nov 2026");
    await page.clock.runFor(120_000);
    expect(dailyRequests(seen)).toBe(1);
  });
});

/** two levels a rupee apart: yesterday's range 1,010 to 990 closing at 1,000 puts R1 at 1,010 (= the 20-bar high) and S1 at 990 (= the 20-bar low) */
function crowded(): Row[] {
  return weekdaysUpTo(DAY, 261).map((d, i) => {
    const t = dayMs(d);
    if (i === 259) return mk(t, 1000, 1000, 1000, 1010, 990);
    if (i === 260) return mk(t, 1000, 1002, 500);
    return mk(t, 1000, i % 2 ? 1001 : 999, 1000);
  });
}
async function crowdedChart(page: Page) {
  await openApp(page, "/app/technicals/RELIANCE", account(), (p) => candlesFor(p, crowded));
  await page.getByTestId("tech-chart").waitFor();
  for (const c of ["pivots", "range"]) await page.getByTestId(`chart-chip-${c}`).click();
  await expect(page.getByTestId("tech-chart")).toHaveAttribute("data-drawn", "averages,pivots,range");
}

for (const [w, h] of [[360, 780], [390, 844]] as const) {
  for (const [mode, colourBlind] of [["light", false], ["dark", false], ["dark", true]] as const) {
    test.describe(`chart tags at ${w}, ${mode}${colourBlind ? ", colour-blind" : ""}`, () => {
      test.use(phone(w, h));
      test("two levels a rupee apart share one tag; the lines are all still drawn; no number shows through", async ({ page }) => {
        await withTheme(page, { mode, colourBlind });
        await crowdedChart(page);
        const tags = (await page.getByTestId("tech-chart").getAttribute("data-tags")) ?? "";
        // the pair on top of each other is one tag, the pair at the bottom too, and P stands alone; nothing is named twice
        await expect.poll(async () => (await page.getByTestId("tech-chart").getAttribute("data-tags")) ?? "").toMatch(/R1 · 20-bar high/);
        const now = (await page.getByTestId("tech-chart").getAttribute("data-tags")) ?? tags;
        expect(now).toContain("S1 · 20-bar low");
        expect(now.split(",")).toContain("P");
        for (const name of ["R1", "20-bar high", "S1", "20-bar low"]) expect(now.split(",").filter((x) => x.split(" · ").includes(name)), name).toHaveLength(1);
        // every line is still in the chart's own description
        const summary = await page.getByTestId("tech-chart-summary").innerText();
        for (const frag of ["20-bar range drawn: high 1,010.00, low 990.00", "R1 1,010.00", "S1 990.00", "P 1,000.00"]) expect(summary, frag).toContain(frag);
        await expect(page.getByTestId("tech-chart")).toHaveAttribute("data-theme", mode);
        await expect(page.getByTestId("tech-chart")).toHaveAttribute("data-colour-blind", colourBlind ? "true" : "false");
      });
    });
  }
}

test.describe("the desktop sidebar", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("Technicals sits with the other tools, with the candlestick icon, and is marked when it is the page", async ({ page }) => {
    await openApp(page, "/app/technicals/RELIANCE", account(), (p) => candlesFor(p, () => dailyScenario(DAY)));
    const link = page.getByTestId("side-nav-technicals");
    await expect(link).toBeVisible();
    await expect(link).toHaveText("Technicals");
    await expect(link).toHaveAttribute("href", "/app/technicals");
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(link.locator("svg")).toHaveClass(/candlestick/);
    // among the tools: after Movers and F&O Analyzer, before Options
    const order = await page.locator('[data-testid^="side-nav-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")?.replace("side-nav-", "")));
    expect(order.indexOf("technicals")).toBeGreaterThan(order.indexOf("fno"));
    expect(order.indexOf("technicals")).toBeLessThan(order.indexOf("options"));
    // the other items are not marked as the page
    await expect(page.getByTestId("side-nav-options")).not.toHaveAttribute("aria-current", "page");
    // and it goes to the Technicals home
    await link.click();
    await expect(page).toHaveURL(/\/app\/technicals$/);
    await expect(page.getByTestId("side-nav-technicals")).toHaveAttribute("aria-current", "page");
  });

  test("another page does not mark it", async ({ page }) => {
    await openApp(page, "/app/watchlist", account());
    await expect(page.getByTestId("side-nav-technicals")).toBeVisible();
    await expect(page.getByTestId("side-nav-technicals")).not.toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("side-nav-watchlist")).toHaveAttribute("aria-current", "page");
  });
});

test.describe("the phone layout is unchanged", () => {
  test.use(phone(390, 844));
  test("no sidebar on a phone, and the bottom bar has its five tabs", async ({ page }) => {
    await openApp(page, "/app/watchlist", account());
    await expect(page.getByTestId("side-nav-technicals")).toBeHidden();
    await expect(page.getByTestId("bottom-nav").getByRole("link")).toHaveCount(5);
  });
});
