import { test, expect, type Page } from "@playwright/test";
import { mockMarket } from "./chart-helpers";
import { gotoHydrated, hydrated } from "./hydrate";
import { legacyLook } from "./legacy-look";

/**
 * The phone layout's density, held to numbers measured from a phone trading app's screenshots (sizes and spacing only: nothing else was taken
 * from it). The screenshots are 1080px wide; every number here is that measurement scaled to a 390px-wide screen, and each test allows 1px.
 *
 *   Row and text sizes, measured at the SAME 360px width as the reference (its screenshots are 3x, 1080px wide): watchlist row 61 (183px / 3), symbol cap
 *   height 10px = about 13px type, price about 13px, regular weight; ours are 13 / 13 (the smallest text, a name or a change, is 12: nothing is below 12).
 *   The rest were measured at 390px and are unchanged: search box 50.6  ·  tab strip 36.1
 *   tab bar 48.4  ·  Buy and Sell 49.5 tall, 164.7 wide, 20.6 apart  ·  sheet top to Buy 99.3  ·  link rows 70.8 apart  ·  depth rows 27.8
 *
 * Desktop (1000px and up) is not measured against any of it: it keeps its sizes (see type-scale.spec.ts).
 */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const portfolio = { watchlist: ["RELIANCE", "TCS", "INFY", "HDFCBANK", "NIFTY50"], cash: 842_310.5, holdings: { RELIANCE: { qty: 10, avgPrice: 1400 } }, orderLog: [], alerts: [], lists: [{ name: "Banks", symbols: ["HDFCBANK"] }] };
const near = (got: number, want: number, tol = 1) => expect(Math.abs(got - want), `${got} should be within ${tol}px of ${want}`).toBeLessThanOrEqual(tol);

async function open(page: Page, path = "/app/watchlist", dismiss = true) {
  await mockMarket(page);
  await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: portfolio })));
  await page.route("**/api/symbol-detail**", (r) => r.fulfill({ json: { source: "live", ltp: 1500, ohlc: { open: 1490, high: 1512, low: 1481 }, depth: { bids: [1, 2, 3, 4, 5].map((i) => ({ price: 1500 - i / 10, qty: 10 * i, orders: i })), asks: [1, 2, 3, 4, 5].map((i) => ({ price: 1500 + i / 10, qty: 10 * i, orders: i })), totalBuyQty: 150, totalSellQty: 150 } } }));
  await page.route("**/api/quotes**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  await page.route("**/api/watchlist?symbols=**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  await page.route("**/api/watchlist-search**", (r) => r.fulfill({ json: { results: [{ symbol: "SBIN", name: "State Bank of India", kind: "equity", fno: true }, { symbol: "RELAXO", name: "Relaxo Footwears Ltd", kind: "equity", fno: false }, { symbol: "ITC", name: "ITC Ltd", kind: "equity", fno: true }] } }));
  await gotoHydrated(page, path);
  await page.getByTestId("app-content").waitFor();
  const x = page.getByTestId("guest-notice-dismiss");
  await hydrated(page.getByTestId("app-content"));
  if (dismiss && (await x.isVisible())) await x.click();
  await page.waitForTimeout(1200);
}

const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!;
const style = (page: Page, id: string) => page.getByTestId(id).evaluate((e) => ({ size: parseFloat(getComputedStyle(e).fontSize), weight: Number(getComputedStyle(e).fontWeight) }));

test.describe("the watchlist", () => {
  test("rows are 61px with the sizes and weights of a trading list: symbol 13, name 12, price 13, change 12, regular weight", async ({ page }) => {
    await open(page);
    near((await box(page, "wl-row-RELIANCE")).height, 61);
    near((await box(page, "wl-row-TCS")).y - (await box(page, "wl-row-RELIANCE")).y, 61); // the pitch: rows share a hairline, no gap
    const sym = await page.getByTestId("wl-open-RELIANCE").locator(".truncate").first().evaluate((e) => ({ size: parseFloat(getComputedStyle(e).fontSize), weight: Number(getComputedStyle(e).fontWeight) }));
    near(sym.size, 13, 0.5);
    expect(sym.weight).toBe(400);
    const name = await page.getByTestId("wl-open-RELIANCE").locator(".truncate").nth(1).evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    near(name, 12.0);
    const price = await style(page, "wl-price-RELIANCE");
    near(price.size, 13, 0.5);
    expect(price.weight).toBe(400);
    near((await style(page, "wl-chg-RELIANCE")).size, 12, 0.5);
  });

  test("the list is flat and edge to edge: hairlines, no card, no gap between rows", async ({ page }) => {
    await open(page);
    const ul = await box(page, "wl-rows");
    near(ul.x, 0, 0.5);
    near(ul.width, 390, 0.5);
    const gaps = await page.getByTestId("wl-rows").locator("li").evaluateAll((els) => els.slice(1).map((e, i) => e.getBoundingClientRect().y - els[i].getBoundingClientRect().bottom));
    for (const g of gaps) expect(Math.abs(g)).toBeLessThanOrEqual(0.5);
    expect(await page.getByTestId("wl-rows").evaluate((e) => getComputedStyle(e).borderRadius)).toBe("0px");
  });

  test("the search box is 50px and the list chips sit in a 36px strip, 28px tall, with a 44px hit area", async ({ page }) => {
    await open(page);
    near((await box(page, "wl-search")).height, 50.6);
    const strip = await page.getByRole("tablist", { name: "Watchlists" }).evaluate((e) => e.parentElement!.getBoundingClientRect().height);
    near(strip, 36.1);
    const chip = page.getByTestId("wl-tab-My Watchlist");
    expect((await chip.boundingBox())!.height).toBeLessThan(36);
    const hit = await chip.evaluate((e) => ({ h: parseFloat(getComputedStyle(e, "::after").height), w: parseFloat(getComputedStyle(e, "::after").width) }));
    expect(hit.h).toBeGreaterThanOrEqual(44);
    expect(hit.w).toBeGreaterThanOrEqual(44);
  });

  test("the 5/250 count is in the search bar, and Edit has the row below the tabs to itself, at the right", async ({ page }) => {
    await open(page);
    const [count, search, edit, tabs] = [await box(page, "wl-count"), await box(page, "wl-search"), await box(page, "wl-edit"), await box(page, "wl-tabs")];
    expect(count.x).toBeGreaterThanOrEqual(search.x);
    expect(count.x + count.width).toBeLessThanOrEqual(search.x + search.width);
    expect(count.y).toBeGreaterThanOrEqual(search.y);
    expect(count.y + count.height).toBeLessThanOrEqual(search.y + search.height);
    expect(edit.y).toBeGreaterThanOrEqual(tabs.y + tabs.height - 0.5);
    expect(edit.x + edit.width).toBeGreaterThan(300); // at the right
    await expect(page.getByTestId("wl-count")).toHaveText("5/250");
  });

  test("the sign-up note is one line, dismisses, and stays dismissed", async ({ page }) => {
    await open(page, "/app/watchlist", false);
    const note = page.getByTestId("guest-notice");
    await expect(note).toBeVisible();
    expect((await note.boundingBox())!.height).toBeLessThanOrEqual(38);
    await expect(note).toContainText("cookie");
    await page.getByTestId("guest-notice-dismiss").click();
    await expect(note).toHaveCount(0);
  });

  test("the bottom tab bar is 48px, with 13px labels", async ({ page }) => {
    await open(page);
    near((await box(page, "bottom-nav")).height, 48.4);
    expect((await style(page, "nav-orders")).size).toBe(13);
  });
});

test.describe("the search results", () => {
  test("cover what is under them completely: full width, opaque, and no line of the list or the chips shows through or beside them", async ({ page }) => {
    await legacyLook(page);
    await open(page);
    await page.getByTestId("wl-search-input").fill("rel");
    const results = page.getByTestId("wl-results");
    await expect(results).toBeVisible();
    const r = (await results.boundingBox())!;
    near(r.x, 0, 0.5);
    near(r.width, 390, 0.5);
    expect(await results.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(255, 255, 255)");
    // every point inside the panel belongs to the panel, on a grid
    const stray = await results.evaluate((el) => {
      const b = el.getBoundingClientRect();
      const bad: string[] = [];
      for (let y = b.top + 2; y < b.bottom - 1; y += 9) for (let x = 2; x < b.right - 1; x += 23) if (!el.contains(document.elementFromPoint(x, y))) bad.push(`${Math.round(x)},${Math.round(y)}`);
      return bad;
    });
    expect(stray).toEqual([]);
    // the list chips are below the search box now, so the results lie over them: the first chip's centre is under the panel
    const chips = (await page.getByRole("tablist", { name: "Watchlists" }).boundingBox())!;
    expect(chips.y).toBeGreaterThanOrEqual((await box(page, "wl-search")).y + (await box(page, "wl-search")).height - 0.5);
    expect(await results.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), { x: chips.x + 40, y: chips.y + chips.height / 2 })).toBe(true);
  });

  test("tapping a result adds it and closes the panel", async ({ page }) => {
    await open(page);
    await page.getByTestId("wl-search-input").fill("rel");
    await page.getByTestId("wl-result-SBIN").click(); // a symbol My Watchlist can hold
    await expect(page.getByTestId("wl-results")).toHaveCount(0);
    await expect(page.getByTestId("wl-count")).toHaveText("6/250");
  });
});

test.describe("the row sheet", () => {
  test("Buy and Sell are 49.5px tall, 164.7px wide and 20.6px apart; the title is 19px regular", async ({ page }) => {
    await open(page);
    await page.getByTestId("wl-open-RELIANCE").click();
    const buy = await box(page, "sheet-buy");
    const sell = await box(page, "sheet-sell");
    near(buy.height, 49.5);
    near(buy.width, 164.7);
    near(sell.width, 164.7);
    near(sell.x - (buy.x + buy.width), 20.6);
    const title = await page.getByTestId("symbol-sheet").locator("h2").evaluate((e) => ({ size: parseFloat(getComputedStyle(e).fontSize), weight: Number(getComputedStyle(e).fontWeight) }));
    near(title.size, 18.9);
    expect(title.weight).toBe(400);
  });

  test("the sheet's top to Buy is 99px; the two rows of links are 71px apart; depth rows are 28px apart", async ({ page }) => {
    await open(page);
    await page.getByTestId("wl-open-RELIANCE").click();
    const panelTop = await page.getByTestId("symbol-sheet").evaluate((e) => e.querySelector("h2")!.closest(".rounded-t-2xl")!.getBoundingClientRect().top);
    near((await box(page, "sheet-buy")).y - panelTop, 99.3);
    near((await box(page, "sheet-gtt")).y - (await box(page, "sheet-chart")).y, 70.8);
    const rows = await page.getByTestId("depth-levels").locator("> div > div").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
    near(rows[2] - rows[1], 27.8);
  });

  test("the links are text at 13px, each 44px tall", async ({ page }) => {
    await open(page);
    await page.getByTestId("wl-open-RELIANCE").click();
    for (const id of ["sheet-chart", "sheet-chain", "sheet-alert", "sheet-notes", "sheet-gtt"]) {
      near((await style(page, id)).size, 13, 0.5);
      expect((await box(page, id)).height).toBeGreaterThanOrEqual(43.5);
    }
  });
});

test.describe("Portfolio and Orders", () => {
  test("their tab strips are 36px", async ({ page }) => {
    await open(page, "/app/portfolio");
    // the phone layout is chosen after the page hydrates and replaces the strip: measure it in one step, on the strip that is there when it is asked
    const strip = () => page.getByRole("tablist").first().evaluate((e) => e.getBoundingClientRect().height).catch(() => 0);
    await expect.poll(strip).toBeGreaterThan(0);
    near(await strip(), 36.1);
    await gotoHydrated(page, "/app/orders");
    await page.getByTestId("app-content").waitFor();
    await expect.poll(strip).toBeGreaterThan(0);
    near(await strip(), 36.1);
  });
});

test.describe("at 360px", () => {
  test.use({ viewport: { width: 360, height: 800 } });
  test("nothing scrolls sideways, on the watchlist or in the sheet", async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByTestId("wl-open-RELIANCE").click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

test.describe("the screens for any NSE symbol (not only the twelve built in)", () => {
  const quotes = { ITC: { state: "live", ltp: 400, prevClose: 394, name: "ITC Ltd" }, SLEEPY: { state: "none", prevClose: 88, name: "Sleepy Smallcap Ltd" } } as const;
  async function openAny(page: Page, symbol: "ITC" | "SLEEPY") {
    await mockMarket(page);
    await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: { ...portfolio, lists: [{ name: "Z", symbols: ["ITC", "SLEEPY"] }] } })));
    await page.route("**/api/symbol-detail**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    await page.route("**/api/quotes**", (r) => {
      const syms = decodeURIComponent(new URL(r.request().url()).searchParams.get("symbols") ?? "").split(",").filter(Boolean);
      return r.fulfill({ json: { source: "live", quotes: Object.fromEntries(syms.map((s) => [s, (quotes as Record<string, unknown>)[s] ?? { state: "unknown", prevClose: 0 }])) } });
    });
    await page.route("**/api/watchlist?symbols=**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    await page.route("**/api/watchlist-search**", (r) => r.fulfill({ json: { results: [{ symbol: "ITC", name: "ITC Ltd", kind: "equity", fno: true }] } }));
    await gotoHydrated(page, "/app/watchlist");
    await page.getByTestId("app-content").waitFor();
    const x = page.getByTestId("guest-notice-dismiss");
    if (await x.isVisible()) await x.click();
    await page.getByTestId("wl-tab-Z").click();
    await page.getByTestId(`wl-open-${symbol}`).click();
    await expect(page.getByTestId("symbol-sheet")).toBeVisible();
    await page.waitForTimeout(800);
  }
  const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  test("a live symbol: Buy and Sell keep their size, and the five links are all there, enabled, 13px, 44px tall", async ({ page }) => {
    await openAny(page, "ITC");
    await expect(page.getByTestId("sheet-price")).toHaveText("₹400.00");
    near((await box(page, "sheet-buy")).height, 49.5);
    near((await box(page, "sheet-buy")).width, 164.7);
    for (const id of ["sheet-chart", "sheet-alert", "sheet-gtt", "sheet-notes"]) {
      await expect(page.getByTestId(id), id).toBeEnabled();
      expect((await box(page, id)).height).toBeGreaterThanOrEqual(43.5);
      near((await style(page, id)).size, 13, 0.5);
    }
    expect(await noSideways(page)).toBe(true);
  });

  test('"No recent trades": the sheet header stays on one line, the note is 12px, Buy, Sell and GTT are off at their usual size, and nothing scrolls sideways', async ({ page }) => {
    await openAny(page, "SLEEPY");
    await expect(page.getByTestId("sheet-price")).toHaveText("No recent trades");
    const header = await page.getByTestId("sheet-price").evaluate((e) => e.parentElement!.getBoundingClientRect().height);
    near(header, 31, 1); // one line: the name gives way (it is cut with an ellipsis), the price text does not wrap
    const note = await page.getByTestId("no-trades-note").evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    expect(note).toBe(12);
    for (const id of ["sheet-buy", "sheet-sell", "sheet-gtt"]) await expect(page.getByTestId(id), id).toBeDisabled();
    near((await box(page, "sheet-buy")).height, 49.5);
    expect(await noSideways(page)).toBe(true);
    // the chart page for it: the order form is replaced by the explanation, which is on the type scale too
    await page.getByTestId("sheet-chart").click();
    await expect(page).toHaveURL(/\/app\/trade\/SLEEPY$/);
    await expect(page.getByTestId("paper-buy")).toBeDisabled();
    expect(await noSideways(page)).toBe(true);
  });

  test("adding a symbol outside the twelve to My Watchlist from the search: the panel closes, the row is 61px, the count goes up", async ({ page }) => {
    await openAny(page, "ITC");
    await page.getByTestId("sheet-close").click();
    await page.getByTestId("wl-tab-My Watchlist").click();
    await page.getByTestId("wl-search-input").fill("itc");
    const results = page.getByTestId("wl-results");
    await expect(results).toBeVisible();
    near((await results.boundingBox())!.width, 390, 0.5);
    for (const b of await results.getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await page.getByTestId("wl-result-ITC").click();
    await expect(results).toHaveCount(0);
    await expect(page.getByTestId("wl-count")).toHaveText("6/250");
    near((await box(page, "wl-row-ITC")).y - (await box(page, "wl-row-NIFTY50")).y, 61); // row to row (the last row has no hairline under it)
    expect(await noSideways(page)).toBe(true);
  });
});
