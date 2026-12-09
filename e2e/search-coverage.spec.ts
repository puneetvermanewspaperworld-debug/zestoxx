import { test, expect, type Page } from "@playwright/test";
import { mockMarket } from "./chart-helpers";
import { gotoHydrated } from "./hydrate";

/**
 * Search "Show more" and the charts of the other indices. The market and the server are mocked (clock fixed on Wed 11 Nov 2026, 13:50 IST).
 */
const PORTFOLIO = { watchlist: ["RELIANCE", "TCS", "NIFTY50"], cash: 1_000_000, holdings: {}, orderLog: [], alerts: [] };

async function baseMocks(page: Page) {
  await mockMarket(page);
  await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: PORTFOLIO })));
  await page.route(/\/api\/watchlist\?symbols=/, (r) => r.fulfill({ json: { source: "live", asOf: "x", rows: [] } }));
}

/** a search service with 40 matches for "testco": 25 at first and `more`, then all 40 when `limit=100` is asked for */
async function searchWith40(page: Page, asked: string[]) {
  await page.route("**/api/watchlist-search**", (r) => {
    const u = new URL(r.request().url());
    asked.push(u.search);
    const limit = Number(u.searchParams.get("limit")) || 25;
    const all = Array.from({ length: 40 }, (_, i) => ({ symbol: `TESTCO${String(i).padStart(2, "0")}`, name: `Testco Number ${i} Ltd`, kind: "equity", fno: false }));
    return r.fulfill({ json: { results: all.slice(0, limit), more: all.length > limit } });
  });
}

test.describe("search shows 25 and a Show more", () => {
  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    test("the Watchlist search lists 25, then 40 after Show more, and the button is gone", async ({ page }) => {
      const asked: string[] = [];
      await baseMocks(page);
      await searchWith40(page, asked);
      await gotoHydrated(page, "/app/watchlist");
      await page.getByTestId("wl-search-input").fill("testco");
      const results = page.getByTestId("wl-results");
      await expect(results.locator("li button[data-testid^='wl-result-']")).toHaveCount(25);
      await expect(page.getByTestId("wl-show-more")).toBeVisible();
      await page.getByTestId("wl-show-more").click();
      await expect(results.locator("li button[data-testid^='wl-result-']")).toHaveCount(40);
      await expect(page.getByTestId("wl-show-more")).toHaveCount(0);
      expect(asked.some((s) => s.includes("limit=100"))).toBe(true);
      // typing again starts from 25 again
      await page.getByTestId("wl-search-input").fill("testco n");
      await expect(results.locator("li button[data-testid^='wl-result-']")).toHaveCount(25);
    });
  });

  test.describe("on a desktop", () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    test("the sidebar search shows 25 and a Show more that brings the rest", async ({ page }) => {
      const asked: string[] = [];
      await baseMocks(page);
      await searchWith40(page, asked);
      await gotoHydrated(page, "/app/trade/RELIANCE");
      await page.getByTestId("sidebar-search").fill("testco");
      const box = page.getByTestId("sidebar-results");
      await expect(box.locator("button[data-testid^='sidebar-result-']")).toHaveCount(25);
      await page.getByTestId("sidebar-show-more").click();
      await expect(box.locator("button[data-testid^='sidebar-result-']")).toHaveCount(40);
      await expect(page.getByTestId("sidebar-show-more")).toHaveCount(0);
    });
  });
});

test.describe("an index that the app does not chart on its own opens a chart", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test("/app/trade/IDX NIFTY IT shows the index, its chart and its price, and no Buy or Sell", async ({ page }) => {
    await baseMocks(page);
    const asked: string[] = [];
    await page.route("**/api/quotes**", (r) => {
      const syms = decodeURIComponent(new URL(r.request().url()).searchParams.get("symbols") ?? "").split(",").filter(Boolean);
      asked.push(...syms);
      return r.fulfill({ json: { source: "live", quotes: Object.fromEntries(syms.map((s) => [s, { state: "live", ltp: 38210.5, prevClose: 38000, name: "Nifty IT" }])) } });
    });
    await gotoHydrated(page, `/app/trade/${encodeURIComponent("IDX NIFTY IT")}`);
    await page.getByTestId("trade-chart").waitFor({ timeout: 30_000 });
    await expect.poll(() => asked.includes("IDX NIFTY IT"), { timeout: 15_000 }).toBe(true);
    await expect(page.getByText("38,210.50").first()).toBeVisible();
    await expect(page.getByTestId("index-note").first()).toContainText("An index is not something you can buy or sell");
    await expect(page.getByRole("button", { name: /^(Buy|Sell)\b/ })).toHaveCount(0);
  });
  test("an index id that is not on the list is a 404, as before", async ({ page }) => {
    await baseMocks(page);
    const res = await page.goto("/app/trade/IDX%20BAD%3BID", { waitUntil: "domcontentloaded" }); // raw goto: a 404 page has no app shell to wait for
    expect(res?.status()).toBe(404);
  });
});
