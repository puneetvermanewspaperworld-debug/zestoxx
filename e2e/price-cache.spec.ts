import { test, expect, type Page } from "@playwright/test";
import { STARTER_WATCHLIST } from "../lib/watchlists";
import { account, openApp, openSheet, phone } from "./action-helpers";

/**
 * Real prices, faster: the Watchlist asks for them every 3 s while the market is open and the tab is visible, once a minute when the market is shut, and
 * not at all while the tab is hidden; and a price the feed read more than 10 s ago says when. The server is mocked and the clock is moved by hand.
 */
const OPEN = new Date("2026-11-11T13:50:00+05:30"); // a Wednesday, 13:50 IST
const SHUT = new Date("2026-11-15T13:50:00+05:30"); // a Sunday (not the 8th: that Sunday had the Diwali Muhurat session)
const STARTER = [...STARTER_WATCHLIST];

const feed = (at?: number) => ({
  NIFTY50: { price: 25250, prevClose: 25200, at },
  BANKNIFTY: { price: 56000, prevClose: 55800, at },
  SENSEX: { price: 82000, prevClose: 81500, at },
  "IDX INDIA VIX": { price: 13.42, prevClose: 13.72, at },
});

/** open the Watchlist with the exchange feed answering; `asks` counts the requests for it */
async function open(page: Page, time: Date, at?: () => number | undefined) {
  await page.clock.install({ time });
  const counter = { n: 0 };
  await openApp(page, "/app/watchlist", account({ watchlist: STARTER }), async (p) => {
    await p.route("**/api/market-data?asset=equity", (r) => {
      counter.n++;
      return r.fulfill({ json: feed(at?.()) });
    });
  });
  // (openApp's own market mock sets a clock of its own: this test's time is set after it, and a timer it already set has fired a few seconds on)
  await page.clock.setSystemTime(time);
  return counter;
}

/** run the app's clock `seconds` seconds, a step at a time, letting each answer come back before the next timer is set */
async function run(page: Page, seconds: number) {
  for (let s = 0; s < seconds; s++) {
    await page.clock.runFor(1_000);
    if (s % 3 === 2) await page.waitForTimeout(120);
  }
  await page.waitForTimeout(150);
}

const hide = (page: Page, hidden: boolean) =>
  page.evaluate((h) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (h ? "hidden" : "visible") });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);

for (const [w, h] of [[360, 780], [390, 844]] as const) {
  test.describe(`${w}x${h}`, () => {
    test.use(phone(w, h));

    test("with the market open the exchange prices are asked for every 3 s", async ({ page }) => {
      const c = await open(page, OPEN);
      const before = c.n;
      await run(page, 30);
      const asks = c.n - before;
      expect(asks, `${asks} requests in 30 s`).toBeGreaterThanOrEqual(9);
      expect(asks).toBeLessThanOrEqual(11);
    });

    test("with the market shut they are asked for about once a minute", async ({ page }) => {
      const c = await open(page, SHUT);
      await run(page, 6);
      const before = c.n;
      await run(page, 50);
      expect(c.n - before, "no more than one request in 50 s").toBeLessThanOrEqual(1);
    });

    test("nothing is asked while the tab is hidden, and the prices are asked for at once when it is back", async ({ page }) => {
      const c = await open(page, OPEN);
      await hide(page, true);
      await page.waitForTimeout(300);
      const before = c.n;
      await run(page, 30);
      expect(c.n, "no request while hidden").toBe(before);
      await run(page, 3); // the app's own gap between two asks has long passed
      await hide(page, false);
      await page.waitForTimeout(400);
      expect(c.n, "asked at once on return").toBeGreaterThan(before);
    });

    test("a price read within the last 10 s shows no time", async ({ page }) => {
      const fresh = await open(page, OPEN, () => OPEN.getTime() - 3_000);
      expect(fresh.n).toBeGreaterThan(0);
      await expect(page.getByTestId("wl-price-NIFTY50")).toHaveText("₹25,250.00");
      await expect(page.getByTestId("wl-chg-NIFTY50")).toHaveText(/^[+-]?[\d,]+\.\d\d \(\+0\.20%\)$/);
      await expect(page.getByTestId("wl-price-NIFTY50")).not.toHaveAttribute("data-stale", "");
      await openSheet(page, "NIFTY50");
      await expect(page.getByTestId("quote-asof")).toHaveCount(0);
    });

    test("a price older than 10 s says when it was read", async ({ page }) => {
      await open(page, OPEN, () => OPEN.getTime() - 120_000); // 13:48:00 IST
      await expect(page.getByTestId("wl-price-NIFTY50")).toHaveText("₹25,250.00");
      await expect(page.getByTestId("wl-price-NIFTY50")).toHaveAttribute("data-stale", "");
      await expect(page.getByTestId("wl-chg-NIFTY50")).toHaveText("as of 13:48:00");
      await openSheet(page, "NIFTY50");
      await expect(page.getByTestId("quote-asof")).toHaveText("as of 13:48:00");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test("until a real price arrives the row shows '--', never a made-up number", async ({ page }) => {
      await page.clock.install({ time: OPEN });
      await openApp(page, "/app/watchlist", account({ watchlist: STARTER }), async (p) => {
        await p.route("**/api/market-data?asset=equity", (r) => r.fulfill({ json: {} }));
      });
      await expect(page.getByTestId("wl-price-NIFTY50")).toHaveText("--");
      await expect(page.getByTestId("wl-chg-NIFTY50")).toHaveText("--");
    });
  });
}
