import { expect, test } from "@playwright/test";
import { openApp, openSheet, phone } from "./action-helpers";
import { candlesFor, dailyScenario, intradayScenario, runScenario } from "./technicals-fixtures";

/**
 * Technicals, polished: the sheet's link has an icon of its own; a run of the same event on adjacent days is one row ("and 9 more days") and only the
 * last three months show until "Show older events" is tapped; the pivot levels come from the latest whole day when the market is shut ("for the next
 * session") and from the day before today while it is open. The candle feed is mocked (the fixtures say what is in it).
 */
const OPEN_DAY = "2026-11-11";

for (const [w, h] of [[360, 780], [390, 844]] as const) {
  test.describe(`technicals polish at ${w}`, () => {
    test.use(phone(w, h));

    test("a run of breakouts on adjacent days is one row, and 'and 9 more days' opens the rest", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => runScenario(OPEN_DAY)));
      const rows = page.getByTestId("tech-events").locator('li[data-testid^="event-breakout-breakout-up-"]');
      await expect(rows).toHaveCount(1); // the newest day of the rise (bar 239); the other nine are under it
      await expect(page.getByTestId("event-breakout-breakout-up-239")).toBeVisible();
      const more = page.getByTestId("run-more-breakout-breakout-up-239");
      await expect(more).toHaveText("and 9 more days");
      await more.click();
      await expect(rows).toHaveCount(10);
      await expect(more).toHaveText("Hide the 9 earlier days");
      // each of the nine opens its own explanation: bar 232 closed at 1,030
      await page.getByTestId("event-breakout-breakout-up-232").getByRole("button").first().click();
      await expect(page.getByTestId("event-how-breakout-breakout-up-232")).toContainText("closed at 1,030.00");
      await more.click();
      await expect(rows).toHaveCount(1);
    });

    test("only the last three months show; 'Show older events' adds the rest, and nothing is lost", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => runScenario(OPEN_DAY)));
      await expect(page.getByTestId("tech-events")).toContainText("The last three months are shown");
      await expect(page.getByTestId("event-breakout-breakout-up-150")).toHaveCount(0); // about 10 June: older than 11 August
      const btn = page.getByTestId("events-show-older");
      await expect(btn).toHaveText(/^Show older events \(\d+\)$/);
      await btn.click();
      await expect(btn).toHaveText("Hide older events");
      await expect(page.getByTestId("events-older").getByTestId("event-breakout-breakout-up-150")).toBeVisible();
      await page.getByTestId("event-breakout-breakout-up-150").getByRole("button").first().click();
      await expect(page.getByTestId("event-how-breakout-breakout-up-150")).toContainText("closed at 1,030.00");
      await btn.click();
      await expect(page.getByTestId("event-breakout-breakout-up-150")).toHaveCount(0);
    });

    test("a frame whose candles are all recent has no 'Show older events'", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, (_s, i) => (i === "1D" ? runScenario(OPEN_DAY) : intradayScenario(300, 5, OPEN_DAY, 13 * 60 + 45))));
      await page.getByTestId("tf-5m").click();
      await expect(page.getByTestId("tf-5m")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("tech-bars-note")).toContainText("closed bar");
      await expect(page.getByTestId("events-show-older")).toHaveCount(0);
    });

    test("during the session the levels come from the day before today and say so", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => dailyScenario(OPEN_DAY)));
      await expect(page.getByTestId("pivot-label")).toHaveText("Levels for today's session, from 10 Nov 2026");
      await expect(page.getByTestId("pivot-source")).toContainText("high 1,024.00, low 1,009.00, close 1,018.00");
      await expect(page.getByTestId("pivot-P")).toContainText("1,017.00");
    });

    test("during the session, before today's daily candle has arrived: the levels come from the newest candle (the day before today), not the one before it", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, async (p) => {
        await candlesFor(p, () => dailyScenario("2026-11-16")); // the newest candle is yesterday's: today's (17 Nov) is not in the feed yet
        await p.clock.setSystemTime(new Date("2026-11-17T10:20:00+05:30"));
      });
      await expect(page.getByTestId("pivot-label")).toHaveText("Levels for today's session, from 16 Nov 2026");
      await expect(page.getByTestId("pivot-source")).toContainText("From 16 Nov 2026: high 1,041.00, low 1,017.00, close 1,040.00");
      await expect(page.getByTestId("pivot-method")).toContainText("Method: Classic");
      await expect(page.getByTestId("pivot-gap")).toHaveCount(0);
      // the newest close in the candles is yesterday's: it is not drawn as the price now
      await expect(page.getByTestId("pivot-price")).toHaveCount(0);
      await expect(page.getByTestId("pivot-price-note")).toContainText("Price is not drawn");
    });

    test("market shut at the weekend: the levels come from the latest whole day, for the next session", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, async (p) => {
        await candlesFor(p, () => dailyScenario("2026-11-13"));
        await p.clock.setSystemTime(new Date("2026-11-15T12:00:00+05:30"));
      });
      await expect(page.getByTestId("pivot-label")).toHaveText("Levels for the next session, from 13 Nov 2026");
      await expect(page.getByTestId("pivot-source")).toContainText("high 1,041.00, low 1,017.00, close 1,040.00");
      // P = 3098 / 3, R1 = 2P - low, S1 = 2P - high, R2 = P + 24, S2 = P - 24, R3 = high + 2(P - low), S3 = low - 2(high - P)
      for (const [id, v] of [["P", "1,032.67"], ["R1", "1,048.33"], ["R2", "1,056.67"], ["R3", "1,072.33"], ["S1", "1,024.33"], ["S2", "1,008.67"], ["S3", "1,000.33"]] as const) {
        await expect(page.getByTestId(`pivot-${id}`)).toContainText(v);
      }
    });

    test("before the open the levels are also for the next session, from the day before", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, async (p) => {
        await candlesFor(p, () => dailyScenario("2026-11-10"));
        await p.clock.setSystemTime(new Date("2026-11-11T08:30:00+05:30"));
      });
      await expect(page.getByTestId("tech-freshness")).toHaveAttribute("data-state", "last-session");
      await expect(page.getByTestId("pivot-label")).toHaveText("Levels for the next session, from 10 Nov 2026");
    });

    test("one whole day of candles and the market shut: there are levels from it (with the market open there are none)", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, async (p) => {
        await candlesFor(p, () => dailyScenario("2026-11-13").slice(-1));
        await p.clock.setSystemTime(new Date("2026-11-15T12:00:00+05:30"));
      });
      await expect(page.getByTestId("pivot-label")).toHaveText("Levels for the next session, from 13 Nov 2026");
      await expect(page.getByTestId("pivot-none")).toHaveCount(0);
    });

    test("intraday, market shut: a whole day (to the close) gives next-session levels; a day that stops short does not claim to", async ({ page }) => {
      let whole = true;
      await openApp(page, "/app/technicals/RELIANCE", undefined, async (p) => {
        await candlesFor(p, (_s, i) => (i === "1D" ? dailyScenario("2026-11-13") : intradayScenario(300, 5, "2026-11-13", whole ? 15 * 60 + 30 : 11 * 60)));
        await p.clock.setSystemTime(new Date("2026-11-15T12:00:00+05:30"));
      });
      await page.getByTestId("tf-5m").click();
      await expect(page.getByTestId("pivot-label")).toHaveText("Levels for the next session, from 13 Nov 2026");
      whole = false;
      await page.getByTestId("tech-refresh").click();
      await expect(page.getByTestId("pivot-label")).toHaveText(/^Levels from the day before the latest, 12 Nov 2026$/);
    });

    test("it fits the screen: nothing sideways, every control is 44 px, with a run opened and the older events shown", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => runScenario(OPEN_DAY)));
      await page.getByTestId("run-more-breakout-breakout-up-239").click();
      await page.getByTestId("events-show-older").click();
      await expect(page.getByTestId("events-older")).toBeVisible();
      const over = await page.evaluate(() => {
        const c = document.querySelector('[data-testid="app-content"]')!;
        return { doc: document.documentElement.scrollWidth, win: window.innerWidth, content: c.scrollWidth, contentW: c.clientWidth };
      });
      expect(over.doc).toBeLessThanOrEqual(over.win);
      expect(over.content).toBeLessThanOrEqual(over.contentW);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll('[data-testid="technicals"] button, [data-testid="technicals"] summary')]
          .map((b) => ({ id: b.getAttribute("data-testid") ?? b.textContent?.trim().slice(0, 30), h: b.getBoundingClientRect().height, w: b.getBoundingClientRect().width }))
          .filter((b) => b.h < 43.5 || b.w < 43.5)
      );
      expect(small).toEqual([]);
      // the folded rows and the button sit inside the screen
      for (const id of ["run-more-breakout-breakout-up-239", "events-show-older"]) {
        const box = (await page.getByTestId(id).boundingBox())!;
        expect(box.x, id).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, id).toBeLessThanOrEqual(w);
      }
    });

    test("screenshots for the report", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, async (p) => {
        await candlesFor(p, () => dailyScenario("2026-11-13"));
        await p.clock.setSystemTime(new Date("2026-11-15T12:00:00+05:30"));
      });
      const SHOTS = "test-results/technicals-polish";
      await page.getByTestId("tech-pivots").screenshot({ path: `${SHOTS}/next-session-${w}.png` });
    });

    test("screenshots of the folded events", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => runScenario(OPEN_DAY)));
      const SHOTS = "test-results/technicals-polish";
      await page.getByTestId("run-more-breakout-breakout-up-239").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/folded-${w}.png` });
      await page.getByTestId("events-show-older").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/older-button-${w}.png` });
    });
  });
}

test.describe("the symbol sheet's Technicals link has an icon of its own", () => {
  test.use(phone(390, 844));

  test("Technicals, Option chain and View chart each draw a different icon", async ({ page }) => {
    await openApp(page, "/app/watchlist", undefined, (p) => candlesFor(p, () => dailyScenario(OPEN_DAY)));
    await openSheet(page, "RELIANCE");
    const sheet = page.getByTestId("symbol-sheet");
    const icon = (id: string) => sheet.getByTestId(id).locator("svg").first().evaluate((n) => n.innerHTML);
    const [tech, chain, chart] = [await icon("sheet-technicals"), await icon("sheet-chain"), await icon("sheet-chart")];
    expect(tech).not.toBe(chain);
    expect(tech).not.toBe(chart);
    expect(chain).not.toBe(chart);
    await expect(sheet.getByTestId("sheet-technicals").locator("svg").first()).toBeVisible();
  });
});
