import { test, expect, type Page } from "@playwright/test";
import { STARTER_WATCHLIST } from "../lib/watchlists";
import { account, openApp, phone } from "./action-helpers";

/**
 * The Watchlist keeps up with the market: while the market is open and the tab is visible its rows take a new price every few seconds without a
 * reload, a tab that was in the background asks again the moment it comes back, and a feed that is failing is not asked at the rate of a healthy one.
 * The market and the server are mocked, and the feed's answer changes with every request (the page's clock is the open market of Wed 11 Nov 2026, 13:50 IST,
 * and is moved by hand).
 */
const STARTER = [...STARTER_WATCHLIST];
const price = (page: Page, s: string) => page.getByTestId(`wl-price-${s}`);

interface Feed {
  /** requests the exchange feed has had */
  equity: number;
  crypto: number;
  /** what the next answers say: Nifty 50 is 25,000 + n, India VIX 14 + n / 100 */
  n: number;
  /** answer with an error instead */
  failing: boolean;
}

async function feed(page: Page): Promise<Feed> {
  const f: Feed = { equity: 0, crypto: 0, n: 0, failing: false };
  await page.route("**/api/market-data?asset=equity", (r) => {
    f.equity++;
    if (f.failing) return r.fulfill({ status: 502, json: {} });
    f.n++;
    return r.fulfill({
      json: {
        NIFTY50: { price: 25000 + f.n, prevClose: 25000 },
        BANKNIFTY: { price: 56000 + f.n, prevClose: 56000 },
        SENSEX: { price: 82000 + f.n, prevClose: 82000 },
        "IDX INDIA VIX": { price: 14 + f.n / 100, prevClose: 14 },
      },
    });
  });
  await page.route("**/api/market-data?asset=crypto", (r) => {
    f.crypto++;
    return r.fulfill({ json: { BTC: { price: 91500 + f.n, prevClose: 91000 } } });
  });
  await page.route("**/api/watchlist?symbols=**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  return f;
}

async function open(page: Page): Promise<Feed> {
  let f!: Feed;
  await openApp(page, "/app/watchlist", account({ watchlist: STARTER }), async (p) => {
    f = await feed(p);
  });
  await expect(price(page, "NIFTY50")).toBeVisible();
  return f;
}

/** hide or show the page the way a phone does when the app goes to the background and comes back */
const setVisibility = (page: Page, state: "hidden" | "visible") =>
  page.evaluate((s) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => s === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);

test.describe("the Watchlist stays live", () => {
  test.use(phone(390, 844));

  test("with the market open and the tab visible, a row takes the feed's next price within a few seconds, with no reload", async ({ page }) => {
    const f = await open(page);
    const first = (await price(page, "NIFTY50").textContent())!;
    const vix = (await price(page, "IDX INDIA VIX").textContent())!;
    const asked = f.equity;
    await page.clock.runFor(10_000); // ten seconds of the market
    await expect.poll(() => f.equity, { message: "the exchange feed was asked again", timeout: 5000 }).toBeGreaterThan(asked);
    await expect(price(page, "NIFTY50")).not.toHaveText(first);
    await expect(price(page, "IDX INDIA VIX")).not.toHaveText(vix);
    await expect(price(page, "BTC")).not.toHaveText("--");
    // and it goes on: another stretch of the session, another price
    const second = (await price(page, "NIFTY50").textContent())!;
    await page.clock.runFor(10_000);
    await expect(price(page, "NIFTY50")).not.toHaveText(second);
  });

  test("a tab that was in the background asks again the moment it is visible, not at the next tick", async ({ page }) => {
    const f = await open(page);
    await setVisibility(page, "hidden");
    await page.clock.runFor(120_000); // two minutes in the background
    const whileHidden = f.equity;
    const stale = (await price(page, "NIFTY50").textContent())!;
    await page.clock.runFor(30_000);
    expect(f.equity - whileHidden, "a hidden tab does not keep asking").toBeLessThanOrEqual(0);
    await setVisibility(page, "visible"); // back in the foreground; the clock is NOT moved
    await expect.poll(() => f.equity, { message: "it asked at once", timeout: 3000 }).toBeGreaterThan(whileHidden);
    await expect(price(page, "NIFTY50")).not.toHaveText(stale);
  });

  test("a row for another NSE symbol (priced by /api/watchlist) is asked again the moment the tab is visible, and not while it is hidden", async ({ page }) => {
    let asked = 0;
    await openApp(page, "/app/watchlist", account({ watchlist: [...STARTER, "ITC"] }), async (p) => {
      await feed(p);
      await p.route("**/api/watchlist?symbols=**", (r) => {
        asked++;
        return r.fulfill({ json: { source: "live", asOf: "x", rows: [{ symbol: "ITC", name: "ITC Ltd", ltp: 400 + asked, change: 6, changePct: 1.5, volume: 1000 }] } });
      });
    });
    await expect(price(page, "ITC")).not.toHaveText("--");
    await setVisibility(page, "hidden");
    await page.clock.runFor(120_000);
    const whileHidden = asked;
    const stale = (await price(page, "ITC").textContent())!;
    await page.clock.runFor(60_000);
    expect(asked - whileHidden, "a hidden tab does not keep asking").toBeLessThanOrEqual(0);
    await setVisibility(page, "visible");
    await expect.poll(() => asked, { message: "it asked at once", timeout: 3000 }).toBeGreaterThan(whileHidden);
    await expect(price(page, "ITC")).not.toHaveText(stale);
  });

  test("a feed that is failing is asked less often, not every few seconds", async ({ page }) => {
    const f = await open(page);
    f.failing = true;
    const before = f.equity;
    await page.clock.runFor(60_000);
    await page.waitForTimeout(300);
    expect(f.equity - before, "requests in a minute of errors").toBeLessThanOrEqual(4);
    f.failing = false;
    await page.clock.runFor(120_000);
    await expect.poll(() => f.equity, { timeout: 5000 }).toBeGreaterThan(before + 1);
    await expect(price(page, "NIFTY50")).not.toHaveText("--");
  });
});
