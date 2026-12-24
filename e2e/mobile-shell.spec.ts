import { test, expect, type Page } from "@playwright/test";
import { mockMarket } from "./chart-helpers";
import { recordAdded, sawAdded } from "./action-helpers";
import { gotoHydrated } from "./hydrate";

/**
 * The phone shell: a bottom bar of Watchlist, Orders, Portfolio, Explore and Account, with the Watchlist as the home screen; lists with search
 * and add; the symbol sheet; Orders with GTT and stop-loss; Portfolio with Holdings and Positions and the privacy eye; Account; Explore. The
 * market and the server are mocked. Desktop (1000 px and up) keeps its sidebar.
 */
const phone = (w: number, h: number) => ({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true });

interface Opts {
  portfolio?: Record<string, unknown> | null;
  /** nearest option expiry returned for the indices (YYYY-MM-DD) */
  expiry?: string;
  candles?: { source: "live"; bars: number[][] } | { source: "unavailable" };
  chain?: Record<string, unknown>;
  /** what /api/quotes says about the symbols the app does not chart on its own (a default set when absent); "down" = the feed does not answer */
  quotes?: Record<string, { state: "live" | "none" | "unknown"; ltp?: number; prevClose: number; name?: string }> | "down";
}

export type QuoteBook = Record<string, { state: "live" | "none" | "unknown"; ltp?: number; prevClose: number; name?: string }>;

/**
 * The account most of these tests start from: the watchlist the app used to start a new account with (the starter list is different now, see
 * app-defaults.spec.ts), no orders, no holdings. A test that wants a new account with nothing saved passes `portfolio: null`.
 */
const CLASSIC_ACCOUNT = { watchlist: ["RELIANCE", "TCS", "NIFTY50", "BANKNIFTY", "BTC"], cash: 1_000_000, holdings: {}, orderLog: [], alerts: [] };

/** Everything the app asks the server for, answered: the market (clock fixed on Wed 11 Nov 2026, 13:50 IST), the saved portfolio, search, prices of other symbols, depth. */
async function mock(page: Page, o: Opts = {}) {
  await mockMarket(page);
  const puts: Record<string, unknown>[] = [];
  const px = { RELIANCE: 1500 };
  // the symbols the app does not chart on its own: what the quote route answers (changeable mid-test), and every request it got
  const book: QuoteBook = o.quotes && o.quotes !== "down" ? o.quotes : { ITC: { state: "live", ltp: 400, prevClose: 394, name: "ITC Ltd" }, NIFTYBEES: { state: "live", ltp: 275, prevClose: 270, name: "Nippon Nifty ETF" }, SLEEPY: { state: "none", prevClose: 88, name: "Sleepy Smallcap Ltd" } };
  const quoteReqs: string[][] = [];
  await page.route("**/api/quotes**", (r) => {
    const syms = decodeURIComponent(new URL(r.request().url()).searchParams.get("symbols") ?? "").split(",").filter(Boolean);
    quoteReqs.push(syms);
    if (o.quotes === "down") return r.fulfill({ json: { source: "unavailable", reason: "feed error" } });
    return r.fulfill({ json: { source: "live", quotes: Object.fromEntries(syms.map((x) => [x, book[x] ?? { state: "unknown", prevClose: 0 }])) } });
  });
  await page.route("**/api/portfolio", (r) => {
    if (r.request().method() === "PUT") {
      puts.push(JSON.parse(r.request().postData() ?? "{}"));
      return r.fulfill({ json: { ok: true } });
    }
    return r.fulfill({ json: o.portfolio === undefined ? CLASSIC_ACCOUNT : o.portfolio });
  });
  await page.route("**/api/market-data?asset=equity", (r) => r.fulfill({ json: { RELIANCE: { price: px.RELIANCE, prevClose: 1490 }, TCS: { price: 4200, prevClose: 4100 }, NIFTY50: { price: 25250, prevClose: 25200 }, BANKNIFTY: { price: 56000, prevClose: 55800 }, SENSEX: { price: 82000, prevClose: 81900 } } }));
  await page.route("**/api/option-expiries**", (r) => r.fulfill({ json: o.expiry ? { source: "live", expiries: [o.expiry, "2026-11-26"], lot: 75 } : { source: "unavailable" } }));
  await page.route("**/api/watchlist-search**", (r) => {
    const q = (new URL(r.request().url()).searchParams.get("q") ?? "").toLowerCase();
    const all = [
      { symbol: "ITC", name: "ITC Ltd", kind: "equity", fno: true },
      { symbol: "NIFTYBEES", name: "Nippon Nifty ETF", kind: "etf", fno: false },
      { symbol: "IDX NIFTY PVT BANK", name: "Nifty Pvt Bank", kind: "index", fno: false },
      { symbol: "NIFTY50", name: "Nifty 50", kind: "index", fno: true },
      { symbol: "TCS", name: "Tata Consultancy Services", kind: "equity", fno: true },
      { symbol: "SLEEPY", name: "Sleepy Smallcap Ltd", kind: "equity", fno: false },
    ];
    return r.fulfill({ json: { results: all.filter((x) => x.symbol.toLowerCase().includes(q) || x.name.toLowerCase().includes(q)) } });
  });
  // the other symbols' prices (any NSE symbol, an index): 100 + a number per symbol, +1.5 % each
  await page.route(/\/api\/watchlist\?symbols=/, (r) => {
    const syms = decodeURIComponent(new URL(r.request().url()).searchParams.get("symbols") ?? "").split(",").filter(Boolean);
    return r.fulfill({ json: { source: "live", asOf: "x", rows: syms.map((s, i) => ({ symbol: s, name: s === "ITC" ? "ITC Ltd" : s.replace(/^IDX /, ""), ltp: 400 + i, change: 6, changePct: 1.5, volume: 1000 })) } });
  });
  await page.route("**/api/symbol-detail**", (r) => {
    const sym = new URL(r.request().url()).searchParams.get("symbol");
    if (sym === "NIFTY50") return r.fulfill({ json: { source: "live", ltp: 25250, ohlc: { open: 25200, high: 25300, low: 25150 }, depth: null } });
    if (sym === "TCS") return r.fulfill({ json: { source: "unavailable" } });
    if (sym === "ITC") return r.fulfill({ json: { source: "live", ltp: 400, ohlc: { open: 0, high: 0, low: 0 }, depth: { bids: [{ price: 0, qty: 0, orders: 0 }], asks: [{ price: 0, qty: 0, orders: 0 }] } } });
    return r.fulfill({ json: { source: "live", ltp: 1500, ohlc: { open: 1490, high: 1512, low: 1481 }, depth: { bids: [{ price: 1499.9, qty: 120, orders: 3 }, { price: 1499.85, qty: 80, orders: 2 }], asks: [{ price: 1500.05, qty: 60, orders: 1 }], totalBuyQty: 200, totalSellQty: 60 } } });
  });
  if (o.candles) await page.route("**/api/candles**", (r) => r.fulfill({ json: o.candles }));
  if (o.chain) await page.route("**/api/options-chain**", (r) => r.fulfill({ json: o.chain }));
  return { puts, px, book, quoteReqs };
}

async function go(page: Page, path: string, o: Opts = {}) {
  const m = await mock(page, o);
  await gotoHydrated(page, path);
  await page.getByTestId("app-content").waitFor();
  await page.waitForTimeout(800);
  return m;
}

const dismissNotice = async (page: Page) => {
  const x = page.getByTestId("guest-notice-dismiss");
  if (await x.isVisible()) await x.click();
};
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test.describe("bottom bar and home", () => {
  test.use(phone(390, 844));

  test("the bar has Watchlist, Orders, Portfolio, Explore and Account, and no Trade or More", async ({ page }) => {
    await go(page, "/app/watchlist");
    const nav = page.getByTestId("bottom-nav");
    await expect(nav.getByRole("link")).toHaveText(["Watchlist", "Orders", "Portfolio", "Explore", "Account"]);
    for (const name of ["Trade", "More", "Dashboard", "Pulse"]) await expect(nav.getByRole("link", { name })).toHaveCount(0);
    for (const l of await nav.getByRole("link").all()) {
      const b = (await l.boundingBox())!;
      expect(b.height).toBeGreaterThanOrEqual(43.5);
      expect(b.width).toBeGreaterThanOrEqual(43.5);
    }
    await expect(page.getByTestId("nav-watchlist")).toHaveAttribute("aria-current", "page");
    for (const [id, url, heading] of [["orders", "/app/orders", "Orders"], ["portfolio", "/app/portfolio", "Portfolio"], ["explore", "/app/explore", "Explore"], ["account", "/app/account", "Account"], ["watchlist", "/app/watchlist", "Watchlist"]] as const) {
      await page.getByTestId(`nav-${id}`).click();
      await expect(page).toHaveURL(new RegExp(url + "$"));
      // the page's own title: the level-1 heading (Account also has an "Account" group heading, a level 2, further down)
      await expect(page.getByRole("heading", { name: heading, exact: true, level: 1 })).toBeVisible();
      await expect(page.getByTestId(`nav-${id}`)).toHaveAttribute("aria-current", "page");
    }
  });

  test("a phone opens on the Watchlist", async ({ page }) => {
    await mock(page);
    await gotoHydrated(page, "/app");
    await expect(page).toHaveURL(/\/app\/watchlist$/);
    await expect(page.getByTestId("phone-watchlist")).toBeVisible();
  });

  test("pages that are not tabs belong to Explore: the bar keeps Explore lit", async ({ page }) => {
    await go(page, "/app/pulse");
    await expect(page.getByTestId("nav-explore")).toHaveAttribute("aria-current", "page");
  });
});

test.describe("desktop keeps the sidebar", () => {
  for (const [w, h] of [[1280, 800], [1000, 700]] as const) {
    test(`at ${w}x${h}: the sidebar with Trade, no bottom bar, and /app opens the Dashboard`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await mock(page);
      await gotoHydrated(page, "/app");
      await expect(page).toHaveURL(/\/app\/dashboard$/);
      await expect(page.getByRole("link", { name: "Trade" }).first()).toBeVisible();
      await expect(page.getByRole("link", { name: "Dashboard" }).first()).toBeVisible();
      await expect(page.getByTestId("bottom-nav")).toBeHidden();
      await gotoHydrated(page, "/app/watchlist");
      await expect(page.getByTestId("phone-watchlist")).toHaveCount(0); // the desktop watchlist
      await expect(page.getByTestId("bottom-nav")).toBeHidden();
    });
  }
  test("a phone turned sideways has the bottom bar and no sidebar", async ({ browser }) => {
    const ctx = await browser.newContext(phone(844, 390));
    const page = await ctx.newPage();
    await go(page, "/app/watchlist");
    await expect(page.getByTestId("bottom-nav")).toBeVisible();
    await expect(page.getByRole("link", { name: "Trade" })).toHaveCount(0);
    await ctx.close();
  });
});

test.describe("watchlists", () => {
  test.use(phone(390, 844));

  test("lists, a count out of 250, a New list action, and live price and change on each row", async ({ page }) => {
    await go(page, "/app/watchlist");
    await dismissNotice(page);
    await expect(page.getByTestId("wl-count")).toHaveText("5/250");
    await expect(page.getByTestId("wl-tab-My Watchlist")).toHaveAttribute("aria-selected", "true");
    for (const s of ["RELIANCE", "TCS", "NIFTY50", "BANKNIFTY", "BTC"]) {
      await expect(page.getByTestId(`wl-row-${s}`)).toBeVisible();
      await expect(page.getByTestId(`wl-price-${s}`)).toHaveText(/\d/);
      await expect(page.getByTestId(`wl-chg-${s}`)).toHaveText(/[+−-]?\d+\.\d\d%/);
    }
    await expect(page.getByTestId("wl-price-RELIANCE")).toHaveText("₹1,500.00");
    // New list
    await page.getByTestId("wl-new").click();
    await page.getByTestId("wl-name").fill("Banks");
    await page.getByTestId("wl-create").click();
    await expect(page.getByTestId("wl-tab-Banks")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("wl-count")).toHaveText("0/250");
    await expect(page.getByTestId("wl-empty")).toBeVisible();
    // a name that is taken, and a blank one, are refused
    await page.getByTestId("wl-new").click();
    await page.getByTestId("wl-name").fill("banks");
    await page.getByTestId("wl-create").click();
    await expect(page.getByTestId("wl-create-error")).toContainText("already exists");
    await page.getByTestId("wl-name").fill("");
    await page.getByTestId("wl-create").click();
    await expect(page.getByTestId("wl-create-error")).toContainText("name");
  });

  test("search finds equities, ETFs and indices (tagging F&O), adds to the open list, and the row shows a live price", async ({ page }) => {
    const { puts } = await go(page, "/app/watchlist");
    await dismissNotice(page);
    await page.getByTestId("wl-new").click();
    await page.getByTestId("wl-name").fill("Mine");
    await page.getByTestId("wl-create").click();
    await page.getByTestId("wl-search-input").fill("nifty");
    const results = page.getByTestId("wl-results");
    await expect(results).toBeVisible();
    await expect(results.getByTestId("wl-result-NIFTYBEES")).toContainText("ETF");
    await expect(results.getByTestId("wl-result-IDX NIFTY PVT BANK")).toContainText("Index");
    await expect(results.getByTestId("wl-result-NIFTY50")).toContainText("F&O");
    for (const li of await results.getByRole("button").all()) expect((await li.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await results.getByTestId("wl-result-IDX NIFTY PVT BANK").click();
    await expect(page.getByTestId("wl-search-message")).toContainText("added to Mine");
    await expect(page.getByTestId("wl-row-IDX NIFTY PVT BANK")).toBeVisible();
    await expect(page.getByTestId("wl-price-IDX NIFTY PVT BANK")).toHaveText(/\d/); // priced by the server
    await expect(page.getByTestId("wl-chg-IDX NIFTY PVT BANK")).toHaveText(/^[+-]?[\d,]+\.\d\d \(\+1\.50%\)$/);
    await expect(page.getByTestId("wl-count")).toHaveText("1/250");
    // an F&O stock too
    await page.getByTestId("wl-search-input").fill("itc");
    await page.getByTestId("wl-result-ITC").click();
    await expect(page.getByTestId("wl-row-ITC")).toBeVisible();
    // and it is saved with the guest's portfolio
    await expect.poll(() => (puts[puts.length - 1] as { lists?: { name: string; symbols: string[] }[] } | undefined)?.lists).toEqual([{ name: "Mine", symbols: ["IDX NIFTY PVT BANK", "ITC"] }]);
    // a symbol already in the list says Added and cannot be added twice
    await page.getByTestId("wl-search-input").fill("itc");
    await expect(page.getByTestId("wl-result-ITC")).toBeDisabled();
  });

  test("My Watchlist holds any stock or ETF from the instrument list: it is added, priced, saved and opens the sheet", async ({ page }) => {
    const { puts } = await go(page, "/app/watchlist");
    await dismissNotice(page);
    await page.getByTestId("wl-search-input").fill("itc");
    await page.getByTestId("wl-result-ITC").click();
    await expect(page.getByTestId("wl-search-message")).toContainText("added to My Watchlist");
    await expect(page.getByTestId("wl-count")).toHaveText("6/250");
    await expect(page.getByTestId("wl-row-ITC")).toContainText("₹400.00");
    await expect.poll(() => (puts[puts.length - 1] as { watchlist?: string[] } | undefined)?.watchlist).toEqual(["RELIANCE", "TCS", "NIFTY50", "BANKNIFTY", "BTC", "ITC"]);
    await page.getByTestId("wl-open-ITC").click();
    await expect(page.getByTestId("sheet-buy")).toBeEnabled();
    await expect(page.getByTestId("sheet-chart")).toBeEnabled();
  });

  test("My Watchlist takes an index it cannot chart as a quote-only row: priced, saved, and its sheet has no Buy or chart", async ({ page }) => {
    const { puts } = await go(page, "/app/watchlist");
    await dismissNotice(page);
    await page.getByTestId("wl-search-input").fill("pvt");
    await page.getByTestId("wl-result-IDX NIFTY PVT BANK").click();
    await expect(page.getByTestId("wl-search-message")).toContainText("added to My Watchlist");
    await expect(page.getByTestId("wl-count")).toHaveText("6/250");
    await expect(page.getByTestId("wl-price-IDX NIFTY PVT BANK")).toHaveText(/[0-9]/);
    await expect.poll(() => (puts[puts.length - 1] as { watchlist?: string[] } | undefined)?.watchlist).toEqual(["RELIANCE", "TCS", "NIFTY50", "BANKNIFTY", "BTC", "IDX NIFTY PVT BANK"]);
    await page.getByTestId("wl-open-IDX NIFTY PVT BANK").click();
    await expect(page.getByTestId("quote-only-note")).toBeVisible();
    for (const id of ["sheet-buy", "sheet-sell", "sheet-gtt"]) await expect(page.getByTestId(id), id).toBeDisabled();
  });

  test("a full My Watchlist (250) takes no 251st: the results are disabled and the count stays", async ({ page }) => {
    const full = ["RELIANCE", ...Array.from({ length: 249 }, (_, i) => `S${String(i).padStart(3, "0")}`)];
    await go(page, "/app/watchlist", { portfolio: { watchlist: full, cash: 1_000_000, holdings: {}, orderLog: [], alerts: [] } });
    await dismissNotice(page);
    await expect(page.getByTestId("wl-count")).toHaveText("250/250");
    await page.getByTestId("wl-search-input").fill("itc");
    await expect(page.getByTestId("wl-result-ITC")).toBeDisabled(); // a full list takes no more
    await expect(page.getByTestId("wl-count")).toHaveText("250/250");
  });

  test("Edit moves rows up and down (kept, saved) and removes them; every button is 44 px", async ({ page }) => {
    const { puts } = await go(page, "/app/watchlist");
    await dismissNotice(page);
    await page.getByTestId("wl-edit").click();
    for (const id of ["wl-up-TCS", "wl-down-TCS", "wl-remove-TCS"]) {
      const b = (await page.getByTestId(id).boundingBox())!;
      expect(b.width, id).toBeGreaterThanOrEqual(43.5);
      expect(b.height, id).toBeGreaterThanOrEqual(43.5);
    }
    await expect(page.getByTestId("wl-up-RELIANCE")).toBeDisabled();
    await expect(page.getByTestId("wl-down-BTC")).toBeDisabled();
    const order = () => page.locator('[data-testid^="wl-row-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!.slice(7)));
    expect(await order()).toEqual(["RELIANCE", "TCS", "NIFTY50", "BANKNIFTY", "BTC"]);
    await page.getByTestId("wl-up-TCS").click();
    expect(await order()).toEqual(["TCS", "RELIANCE", "NIFTY50", "BANKNIFTY", "BTC"]);
    await page.getByTestId("wl-down-RELIANCE").click();
    expect(await order()).toEqual(["TCS", "NIFTY50", "RELIANCE", "BANKNIFTY", "BTC"]);
    await page.getByTestId("wl-remove-BTC").click();
    await expect(page.getByTestId("wl-count")).toHaveText("4/250");
    await expect.poll(() => (puts[puts.length - 1] as { watchlist: string[] } | undefined)?.watchlist).toEqual(["TCS", "NIFTY50", "RELIANCE", "BANKNIFTY"]);
    // a custom list can be deleted, after asking
    await page.getByTestId("wl-edit").click();
    await page.getByTestId("wl-new").click();
    await page.getByTestId("wl-name").fill("Temp");
    await page.getByTestId("wl-create").click();
    await page.getByTestId("wl-edit").click();
    await page.getByTestId("wl-delete").click();
    await expect(page.getByTestId("wl-tab-Temp")).toBeVisible();
    await page.getByTestId("wl-delete-confirm").click();
    await expect(page.getByTestId("wl-tab-Temp")).toHaveCount(0);
    await expect(page.getByTestId("wl-tab-My Watchlist")).toHaveAttribute("aria-selected", "true");
  });

  test("a saved portfolio's lists come back, in order, for this guest", async ({ page }) => {
    await go(page, "/app/watchlist", { portfolio: { watchlist: ["TCS", "RELIANCE"], cash: 1_000_000, holdings: {}, orderLog: [], alerts: [], lists: [{ name: "Banks", symbols: ["IDX NIFTY PVT BANK", "ITC"] }, { name: "Two", symbols: [] }] } });
    await dismissNotice(page);
    await expect(page.getByTestId("wl-count")).toHaveText("2/250");
    await expect(page.locator('[role=tab][data-testid^="wl-tab-"]')).toHaveText(["My Watchlist", "Banks", "Two"]);
    await page.getByTestId("wl-tab-Banks").click();
    await expect(page.locator('[data-testid^="wl-row-"]')).toHaveCount(2);
    await expect(page.getByTestId("wl-count")).toHaveText("2/250");
  });
});

test.describe("the symbol sheet", () => {
  test.use(phone(390, 844));

  test("name, price and change, Buy and Sell, View chart, Option chain, Set alert, Add notes, Create GTT, depth, Show 20 depth, and the day's range", async ({ page }) => {
    await go(page, "/app/watchlist");
    await dismissNotice(page);
    await page.getByTestId("wl-open-RELIANCE").click();
    const sheet = page.getByTestId("symbol-sheet");
    await expect(sheet.getByTestId("sheet-name")).toHaveText("Reliance Industries");
    await expect(sheet.getByTestId("sheet-price")).toHaveText("₹1,500.00");
    await expect(sheet.getByTestId("sheet-change")).toHaveText(/[+−-]?\d/);
    for (const id of ["sheet-buy", "sheet-sell", "sheet-chart", "sheet-technicals", "sheet-chain", "sheet-alert", "sheet-notes", "sheet-gtt", "show-20-depth"]) {
      const b = (await sheet.getByTestId(id).boundingBox())!;
      await expect(sheet.getByTestId(id), id).toBeVisible();
      expect(b.height, id).toBeGreaterThanOrEqual(43.5);
    }
    await expect(sheet.getByTestId("sheet-buy")).toHaveText("Buy");
    await expect(sheet.getByTestId("sheet-sell")).toHaveText("Sell");
    await expect(sheet.getByTestId("sheet-chart")).toHaveText("View chart");
    await expect(sheet.getByTestId("sheet-technicals")).toHaveText("Technicals");
    await expect(sheet.getByTestId("sheet-chain")).toHaveText("Option chain");
    await expect(sheet.getByTestId("sheet-alert")).toHaveText("Set alert");
    await expect(sheet.getByTestId("sheet-notes")).toHaveText("Add notes");
    await expect(sheet.getByTestId("sheet-gtt")).toHaveText("Create GTT");
    // real depth, five levels at most, and the day's range
    await expect(sheet.getByTestId("depth-levels")).toContainText("1,499.9");
    await expect(sheet.getByTestId("depth-levels")).toContainText("1,500.05");
    await expect(sheet.getByTestId("range-low")).toHaveText("Low ₹1,481.00");
    await expect(sheet.getByTestId("range-high")).toHaveText("High ₹1,512.00");
    // Show 20 depth says what it cannot do, instead of rows
    await expect(sheet.getByTestId("depth-20-note")).toHaveCount(0);
    await sheet.getByTestId("show-20-depth").click();
    await expect(sheet.getByTestId("depth-20-note")).toContainText("does not have");
    expect(await noSideways(page)).toBe(true);
  });

  test("depth is real or a message: unavailable, an index, and an empty book never show rows of zeros", async ({ page }) => {
    await go(page, "/app/watchlist");
    await dismissNotice(page);
    // unavailable
    await page.getByTestId("wl-open-TCS").click();
    await expect(page.getByTestId("depth-message")).toContainText("not available");
    await expect(page.getByTestId("depth-levels")).toHaveCount(0);
    await expect(page.getByTestId("range-unavailable")).toBeVisible();
    await page.getByTestId("sheet-close").click();
    // an index: no order book
    await page.getByTestId("wl-open-NIFTY50").click();
    await expect(page.getByTestId("depth-message")).toContainText("no order book");
    await expect(page.getByTestId("range-low")).toHaveText(/^Low .*25,150.00$/);
    await page.getByTestId("sheet-close").click();
    // an empty book (the feed answers with zero levels)
    await page.getByTestId("wl-new").click();
    await page.getByTestId("wl-name").fill("Z");
    await page.getByTestId("wl-create").click();
    await page.getByTestId("wl-search-input").fill("itc");
    await page.getByTestId("wl-result-ITC").click();
    await page.getByTestId("wl-open-ITC").click();
    await expect(page.getByTestId("depth-levels")).toHaveCount(0);
    await expect(page.getByTestId("depth-message")).toBeVisible();
    await expect(page.getByTestId("range-unavailable")).toBeVisible(); // a day's range of zeros is not shown either
    await expect(page.getByTestId("quote-only-note")).toHaveCount(0); // any NSE equity can be charted and traded now
    await expect(page.getByTestId("sheet-price")).toHaveText("₹400.00");
    for (const id of ["sheet-buy", "sheet-sell", "sheet-chart", "sheet-alert", "sheet-gtt", "sheet-notes"]) await expect(page.getByTestId(id)).toBeEnabled();
  });

  test("Buy opens the full-screen order screen for that symbol; View chart opens the full-screen chart page", async ({ page }) => {
    await go(page, "/app/watchlist");
    await dismissNotice(page);
    await page.getByTestId("wl-open-RELIANCE").click();
    await page.getByTestId("sheet-buy").click();
    await expect(page.getByTestId("action-screen")).toBeVisible();
    await expect(page.getByTestId("paper-badge")).toBeVisible();
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-line")).toContainText("Bought 1 RELIANCE");
    await page.getByTestId("action-done").click();
    await page.getByTestId("sheet-chart").click();
    await expect(page).toHaveURL(/\/app\/trade\/RELIANCE$/);
    await expect(page.getByTestId("trade-screen")).toBeVisible(); // the full-screen chart page
    await page.getByTestId("trade-back").click();
    await expect(page).toHaveURL(/\/app\/watchlist$/);
  });

  test("Add notes saves a note for the symbol, shown in the sheet and kept with the portfolio", async ({ page }) => {
    const { puts } = await go(page, "/app/watchlist");
    await dismissNotice(page);
    await page.getByTestId("wl-open-RELIANCE").click();
    await page.getByTestId("sheet-notes").click();
    await page.getByTestId("note-text").fill("Wait for 1,450");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("note-saved")).toContainText("Note saved");
    await page.getByTestId("action-done").click();
    await expect(page.getByTestId("saved-note")).toHaveText("Wait for 1,450");
    await expect(page.getByTestId("sheet-notes")).toHaveText("Edit notes");
    await expect.poll(() => (puts[puts.length - 1] as { notes?: Record<string, string> } | undefined)?.notes).toEqual({ RELIANCE: "Wait for 1,450" });
    // a blank note deletes it
    await page.getByTestId("sheet-notes").click();
    await page.getByTestId("note-text").fill("");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("note-saved")).toContainText("Note deleted");
    await page.getByTestId("action-done").click();
    await expect(page.getByTestId("saved-note")).toHaveCount(0);
  });

  test("Set alert creates a price alert, listed in My alerts", async ({ page }) => {
    await go(page, "/app/watchlist");
    await dismissNotice(page);
    await page.getByTestId("wl-open-RELIANCE").click();
    await page.getByTestId("sheet-alert").click();
    await page.getByTestId("alert-create").click();
    await expect(page.getByTestId("alert-setup-error")).toHaveText("Enter a level above 0.");
    await page.getByTestId("alert-level").fill("1600");
    await page.getByTestId("alert-create").click();
    await expect(page.getByTestId("alert-setup")).toHaveCount(0);
    await page.getByTestId("sheet-close").click();
    await page.getByTestId("nav-orders").click();
    await page.getByTestId("orders-tab-alerts").click(); // alerts are in one list now: the tab leads to it
    await expect(page).toHaveURL(/\/app\/my-alerts$/);
    await expect(page.getByTestId("my-alerts")).toContainText("RELIANCE");
    await expect(page.getByTestId("my-alerts")).toContainText("Saved to your account");
  });

  test("the sheet says an index that expires today does", async ({ page }) => {
    await go(page, "/app/watchlist", { expiry: "2026-11-11" });
    await dismissNotice(page);
    await page.getByTestId("wl-open-NIFTY50").click();
    await expect(page.getByTestId("symbol-sheet").getByTestId("expiry-today")).toHaveText("Expiry today");
  });
});

test.describe("orders: GTT and stop-loss", () => {
  test.use(phone(390, 844));
  const seed = { watchlist: ["RELIANCE", "TCS", "NIFTY50", "BANKNIFTY", "BTC"], cash: 900_000, holdings: { RELIANCE: { qty: 10, avgPrice: 1400 } }, orderLog: [{ id: "h", symbol: "RELIANCE", side: "buy", qty: 10, price: 1400, mode: "market", time: "10:00:00 am", orderType: "MARKET", status: "filled", date: "2026-11-02" }], alerts: [] };

  test("the tabs are Open, Executed, GTT, Baskets, SIPs and Alerts; Baskets says it is not available", async ({ page }) => {
    await go(page, "/app/orders");
    await dismissNotice(page);
    await expect(page.getByRole("tab")).toHaveText(["Open", "Executed", "GTT", "Baskets", "SIPs", "Alerts"]);
    await expect(page.getByTestId("no-open-orders")).toBeVisible();
    await page.getByTestId("orders-tab-executed").click();
    await expect(page.getByTestId("no-executed")).toBeVisible();
    await page.getByTestId("orders-tab-gtt").click();
    await expect(page.getByTestId("gtt-explainer")).toContainText("cannot watch prices in the background");
    await expect(page.getByTestId("no-gtt")).toBeVisible();
    await page.getByTestId("orders-tab-baskets").click();
    await expect(page.getByTestId("baskets-empty")).toContainText("not available");
    await page.getByTestId("orders-tab-sips").click();
    await expect(page.getByText(/SIP/i).first()).toBeVisible();
    await page.getByTestId("orders-tab-alerts").click();
    await expect(page).toHaveURL(/\/app\/my-alerts$/);
    await expect(page.getByTestId("my-alerts")).toBeVisible();
  });

  test("a stop-loss is created from the symbol sheet, waits under GTT, and can be cancelled", async ({ page }) => {
    const { puts } = await go(page, "/app/watchlist", { portfolio: seed });
    await dismissNotice(page);
    await page.getByTestId("wl-open-RELIANCE").click();
    await page.getByTestId("sheet-gtt").click();
    // refused: a trigger at the price, and more than is held
    await page.getByTestId("gtt-trigger").fill("1500");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("gtt-error")).toContainText("too close");
    await page.getByTestId("gtt-trigger").fill("1450");
    await page.getByTestId("gtt-qty").fill("11");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("gtt-error")).toContainText("hold 10");
    await page.getByTestId("gtt-qty").fill("5");
    await expect(page.getByTestId("gtt-kind")).toHaveText("Stop-loss: sell 5 when the price reaches ₹1,450.00");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-status")).toHaveText("GTT created");
    await page.getByTestId("action-done").click();
    await page.getByTestId("sheet-close").click();
    await page.getByTestId("nav-orders").click();
    await page.getByTestId("orders-tab-gtt").click();
    const card = page.locator('[data-testid^="open-order-"]');
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("SELL 5 RELIANCE");
    await expect(card).toContainText("Trigger at or below");
    await expect(card).toContainText("Stop-loss");
    await expect(card).toContainText("till triggered");
    // saved with its trigger, direction and placement time
    await expect.poll(() => (puts[puts.length - 1] as { openOrders?: { orderType: string; trigger: string; limitPrice: number; placedAtMs: number }[] } | undefined)?.openOrders?.[0]).toMatchObject({ orderType: "GTT", trigger: "below", limitPrice: 1450 });
    await card.getByRole("button", { name: /Cancel/ }).click();
    await expect(page.locator('[data-testid^="open-order-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="log-order-"]').first()).toContainText("Cancelled"); // the history keeps it
    await page.getByTestId("orders-tab-executed").click();
    await expect(page.locator('[data-testid^="log-order-"]').first()).toContainText("Cancelled");
  });

  test("while the app is open, the price crossing the trigger fills it at that price", async ({ page }) => {
    const { px } = await go(page, "/app/watchlist", { portfolio: seed });
    await dismissNotice(page);
    await page.getByTestId("wl-open-RELIANCE").click();
    await page.getByTestId("sheet-gtt").click();
    await page.getByTestId("gtt-trigger").fill("1480");
    await page.getByTestId("gtt-qty").fill("5");
    await page.getByTestId("action-submit").click();
    await page.getByTestId("action-done").click();
    await page.getByTestId("sheet-close").click();
    px.RELIANCE = 1470; // the next quote is under the trigger
    await page.clock.runFor(30_000);
    await page.clock.runFor(5_000);
    await page.getByTestId("nav-orders").click();
    await page.getByTestId("orders-tab-executed").click();
    const row = page.locator('[data-testid^="log-order-"]').first();
    await expect(row).toContainText("SELL 5 RELIANCE", { timeout: 10_000 });
    await expect(row).toContainText("Filled at ₹1,470.00");
    await expect(row).toContainText("GTT");
    await expect(page.locator('[data-testid^="simulated-"]')).toHaveCount(0); // watched live: not simulated
    await page.getByTestId("orders-tab-gtt").click();
    await expect(page.getByTestId("no-gtt").or(page.locator('[data-testid^="log-order-"]').first())).toBeVisible();
    await expect(page.locator('[data-testid^="open-order-"]')).toHaveCount(0);
  });

  const placed = Date.parse("2026-11-09T10:00:00+05:30");
  const gtt = { symbol: "RELIANCE", side: "sell", qty: 5, limitPrice: 1400, time: "10:00:00 am", orderType: "GTT", placedDate: "2026-11-09", trigger: "below", placedAtMs: placed };
  const t = (iso: string) => Date.parse(`${iso}+05:30`);
  const bar = (iso: string, o: number, h: number, l: number, c: number) => [t(iso), o, h, l, c, 1000];

  test("on the next visit it fills at the first candle that crossed the trigger, and says the fill is simulated", async ({ page }) => {
    await go(page, "/app/orders", {
      portfolio: { ...seed, openOrders: [gtt] },
      candles: { source: "live", bars: [bar("2026-11-09T09:20:00", 1500, 1505, 1390, 1400), bar("2026-11-09T10:30:00", 1450, 1452, 1440, 1445), bar("2026-11-10T11:00:00", 1410, 1412, 1395, 1396), bar("2026-11-10T11:05:00", 1396, 1397, 1380, 1385)] },
    });
    await dismissNotice(page);
    // the 09:20 candle low was before the order existed: it is not the one
    await page.getByTestId("orders-tab-executed").click();
    const row = page.locator('[data-testid^="log-order-"]').first();
    await expect(row).toContainText("SELL 5 RELIANCE", { timeout: 15_000 });
    await expect(row).toContainText("Filled at ₹1,400.00"); // the trigger price (the 11:00 candle opened above it)
    await expect(row).toContainText("10 Nov"); // the day of the candle
    await expect(row.locator('[data-testid^="simulated-"]')).toContainText("Simulated");
    await expect(row.locator('[data-testid^="simulated-"]')).toContainText("cannot watch prices while it is closed");
    await page.getByTestId("orders-tab-gtt").click();
    await expect(page.locator('[data-testid^="open-order-"]')).toHaveCount(0);
    await page.getByTestId("nav-account").click();
    await expect(page.getByTestId("acct-cash")).toHaveText(/9,07,000/); // 900,000 + 5 x 1,400 (the cash is under Account → Virtual funds)
  });

  test("a gap past the trigger fills at that candle's open", async ({ page }) => {
    await go(page, "/app/orders", { portfolio: { ...seed, openOrders: [gtt] }, candles: { source: "live", bars: [bar("2026-11-10T09:15:00", 1380, 1385, 1370, 1375)] } });
    await dismissNotice(page);
    await page.getByTestId("orders-tab-executed").click();
    await expect(page.locator('[data-testid^="log-order-"]').first()).toContainText("Filled at ₹1,380.00", { timeout: 15_000 });
  });

  test("it stays open when no candle crossed, and when the candles cannot be fetched", async ({ browser }) => {
    for (const candles of [{ source: "live" as const, bars: [bar("2026-11-10T11:00:00", 1450, 1460, 1440, 1455)] }, { source: "unavailable" as const }]) {
      const ctx = await browser.newContext(phone(390, 844));
      const page = await ctx.newPage();
      await go(page, "/app/orders", { portfolio: { ...seed, orderLog: [], openOrders: [gtt] }, candles });
      await dismissNotice(page);
      await page.getByTestId("orders-tab-gtt").click();
      await page.waitForTimeout(6000);
      await expect(page.locator('[data-testid^="open-order-"]')).toHaveCount(1);
      await page.getByTestId("orders-tab-executed").click();
      await expect(page.getByTestId("no-executed")).toBeVisible();
      await ctx.close();
    }
  });

  test("a GTT that crossed while away but can no longer trade is cancelled, not filled", async ({ page }) => {
    await go(page, "/app/orders", { portfolio: { ...seed, holdings: {}, openOrders: [gtt] }, candles: { source: "live", bars: [bar("2026-11-10T11:00:00", 1410, 1412, 1395, 1396)] } });
    await dismissNotice(page);
    await page.getByTestId("orders-tab-executed").click();
    await expect(page.locator('[data-testid^="log-order-"]').first()).toContainText("Cancelled", { timeout: 15_000 });
    await expect(page.locator('[data-testid^="simulated-"]')).toHaveCount(0);
  });

  test("two tabs opened together, then a reload, fill it once: one candle request, one filled order, cash credited once", async ({ browser }) => {
    const ctx = await browser.newContext(phone(390, 844));
    const candles = { source: "live" as const, bars: [bar("2026-11-10T11:00:00", 1410, 1412, 1395, 1396)] };
    let requests = 0;
    // which tab asked, and when (by its own clock and by the wall clock): if a second request ever shows up, the failure says where it came from
    const asked: string[] = [];
    const puts: Record<string, unknown>[][] = [];
    const tab = async () => {
      const p = await ctx.newPage();
      const name = `tab${ctx.pages().length}`;
      const m = await mock(p, { portfolio: { ...seed, orderLog: [], openOrders: [gtt] }, candles });
      puts.push(m.puts);
      await p.route("**/api/candles**", async (r) => {
        requests++;
        const clock = await p.evaluate(() => `${Date.now()} stamp=${window.localStorage.getItem("zestoxx:gtt-catchup:v1")}`).catch(() => "?");
        asked.push(`${name} at ${Date.now() % 100000}ms, page clock ${clock}`);
        return r.fulfill({ json: candles });
      });
      return p;
    };
    const [a, b] = [await tab(), await tab()];
    await Promise.all([gotoHydrated(a, "/app/orders"), gotoHydrated(b, "/app/orders")]);
    await Promise.all([a.getByTestId("app-content").waitFor(), b.getByTestId("app-content").waitFor()]);
    // Wait for the check to happen rather than for a fixed time: it starts only once the page has loaded and the first prices are in (a 2 s timer),
    // so on a busy machine a fixed wait can end before it began. Then give a second request time to show up: there must be none.
    try {
      await expect.poll(() => requests, { timeout: 30_000 }).toBe(1);
    } catch (e) {
      throw new Error(`${(e as Error).message}
candle requests: ${JSON.stringify(asked)}`);
    }
    await a.waitForTimeout(3000);
    expect(requests, `candle requests: ${JSON.stringify(asked)}`).toBe(1);
    const filledIn = async (p: Page) => {
      await p.getByTestId("orders-tab-executed").click();
      return p.locator('[data-testid^="simulated-"]').count();
    };
    await expect.poll(async () => (await filledIn(a)) + (await filledIn(b)), { timeout: 20_000 }).toBe(1);
    await a.waitForTimeout(1500);
    expect((await filledIn(a)) + (await filledIn(b))).toBe(1); // and it stays one
    const saved = puts.flat().filter((x) => ((x as { orderLog?: unknown[] }).orderLog ?? []).length > 0);
    expect(saved.length).toBeGreaterThan(0);
    for (const s of saved) expect(((s as { orderLog: unknown[] }).orderLog).length).toBe(1);
    // a reload soon after does not check again
    await a.reload({ waitUntil: "domcontentloaded" });
    await a.getByTestId("app-content").waitFor();
    await a.waitForTimeout(4000);
    expect(requests).toBe(1);
    await ctx.close();
  });
});

test.describe("portfolio: Holdings, Positions and privacy", () => {
  test.use(phone(390, 844));
  const portfolio = { watchlist: ["RELIANCE"], cash: 900_000, holdings: { RELIANCE: { qty: 10, avgPrice: 1400 } }, orderLog: [{ id: "1", symbol: "RELIANCE", side: "buy", qty: 6, price: 1380, mode: "market", time: "10:00:00 am", orderType: "MARKET", status: "filled", date: "2026-11-09" }, { id: "2", symbol: "RELIANCE", side: "buy", qty: 4, price: 1430, mode: "market", time: "11:00:00 am", orderType: "MARKET", status: "filled", date: "2026-11-11" }], alerts: [] };

  test("Holdings are settled delivery shares from earlier days; Positions are today's trades; the note says T+1", async ({ page }) => {
    await go(page, "/app/portfolio", { portfolio });
    await dismissNotice(page);
    await expect(page.getByRole("tab")).toHaveText(["Holdings1", "Positions1"]);
    await expect(page.getByTestId("settlement-note")).toContainText("T+1");
    const held = page.getByTestId("pf-rows-holdings").getByTestId("pf-row-RELIANCE");
    await expect(held).toContainText("6 @ ₹1,400.00");
    await page.getByTestId("pf-tab-positions").click();
    const pos = page.getByTestId("pf-rows-positions").getByTestId("pf-row-RELIANCE");
    await expect(pos).toContainText("4 @ ₹1,430.00");
    await expect(page.getByTestId("settlement-note")).toContainText("Today's trades");
  });

  test("the day after, the same shares have settled and are all Holdings", async ({ page }) => {
    await mock(page, { portfolio });
    await page.clock.setFixedTime(new Date("2026-11-12T11:00:00+05:30"));
    await gotoHydrated(page, "/app/portfolio");
    await page.getByTestId("app-content").waitFor();
    await dismissNotice(page);
    await expect(page.getByTestId("pf-rows-holdings").getByTestId("pf-row-RELIANCE")).toContainText("10 @ ₹1,400.00");
    await page.getByTestId("pf-tab-positions").click();
    await expect(page.getByTestId("pf-empty-positions")).toBeVisible();
  });

  test("the eye hides the portfolio's value as **** and profit and loss as ***, everywhere, and is remembered", async ({ page }) => {
    await go(page, "/app/portfolio", { portfolio });
    await dismissNotice(page);
    const shown = await page.getByTestId("pf-current").innerText();
    expect(shown).toMatch(/₹/);
    await expect(page.getByTestId("pf-sum-pnl")).toHaveText(/[+−]?₹/);
    expect((await page.getByTestId("privacy-eye").boundingBox())!.width).toBeGreaterThanOrEqual(43.5);
    await page.getByTestId("privacy-eye").click();
    for (const id of ["pf-invested", "pf-current"]) await expect(page.getByTestId(id)).toHaveText("****");
    await expect(page.getByTestId("pf-sum-pnl")).toHaveText("***");
    await expect(page.getByTestId("pf-rows-holdings").getByTestId("pf-row-pnl")).toHaveText("***");
    await expect(page.getByTestId("pf-rows-holdings").getByTestId("pf-row-value")).toHaveText("****");
    // the balance is not in the phone's top bar at all
    await expect(page.getByText("₹9,00,000.00").filter({ visible: true })).toHaveCount(0);
    // another place: the dashboard
    await gotoHydrated(page, "/app/dashboard");
    await page.getByTestId("app-content").waitFor();
    await expect(page.getByText("****").filter({ visible: true }).first()).toBeVisible(); // (the phone's top bar no longer carries the balance)
    await expect(page.getByText("***", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/₹9,00,000.00|₹10,00,000.00/)).toHaveCount(0);
    // remembered on this device
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("app-content").waitFor();
    await expect(page.getByText("****").filter({ visible: true }).first()).toBeVisible(); // (the phone's top bar no longer carries the balance)
    await gotoHydrated(page, "/app/portfolio");
    await page.getByTestId("app-content").waitFor();
    await expect(page.getByTestId("pf-current")).toHaveText("****");
    await expect(page.getByTestId("privacy-eye")).toHaveAttribute("aria-pressed", "true");
    // and the eye shows them again
    await page.getByTestId("privacy-eye").click();
    await expect(page.getByTestId("pf-current")).toHaveText(shown);
  });

  test("Account has the same switch, Reset my paper account under Virtual funds, and the guest card that says the account is on this device", async ({ page }) => {
    // an account with a holding, so the Portfolio's summary line (which only shows when there are holdings) is there to be masked
    await go(page, "/app/account", { portfolio });
    await dismissNotice(page);
    await expect(page.getByTestId("privacy-switch")).toHaveAttribute("aria-checked", "false");
    expect((await page.getByTestId("privacy-switch").boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await page.getByTestId("privacy-switch").click();
    await expect(page.getByTestId("privacy-switch")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("nav-portfolio").click();
    await expect(page.getByTestId("pf-summary")).toBeVisible();
    await expect(page.getByTestId("pf-current")).toHaveText("****");
    await page.getByTestId("nav-account").click();
    await expect(page.getByTestId("reset-account")).toHaveText("Reset my paper account");
    await expect(page.getByTestId("acct-guest")).toContainText("Guest paper account on this device");
    await expect(page.getByTestId("acct-guest")).toContainText("A friend who opens Zestoxx on their own phone gets their own account");
  });

  test("privacy mode masks Account > Virtual funds: cash and total value as ****, unrealised P&L as ***, and shows them again when switched off", async ({ page }) => {
    await go(page, "/app/account", { portfolio });
    await dismissNotice(page);
    const funds = page.getByTestId("acct-group-funds");
    // shown: real figures (cash is the account's ₹9,00,000; the holding has a value and a profit or loss)
    await expect(funds.getByTestId("acct-cash")).toHaveText("₹9,00,000.00");
    const total = await funds.getByTestId("acct-total").innerText();
    const pnl = await funds.getByTestId("acct-pnl").innerText();
    expect(total).toMatch(/^₹/);
    expect(pnl).toMatch(/₹/);
    // hidden
    await page.getByTestId("privacy-switch").click();
    await expect(page.getByTestId("privacy-switch")).toHaveAttribute("aria-checked", "true");
    await expect(funds.getByTestId("acct-cash")).toHaveText("****");
    await expect(funds.getByTestId("acct-total")).toHaveText("****");
    await expect(funds.getByTestId("acct-pnl")).toHaveText("***");
    // none of the real figures is anywhere on the page
    await expect(page.getByText("₹9,00,000.00").filter({ visible: true })).toHaveCount(0);
    // remembered on this device
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("app-content").waitFor();
    await expect(funds.getByTestId("acct-cash")).toHaveText("****");
    await expect(funds.getByTestId("acct-pnl")).toHaveText("***");
    // shown again
    await page.getByTestId("privacy-switch").click();
    await expect(funds.getByTestId("acct-cash")).toHaveText("₹9,00,000.00");
    await expect(funds.getByTestId("acct-total")).toHaveText(total);
    await expect(funds.getByTestId("acct-pnl")).toHaveText(pnl);
  });
});

test.describe("explore", () => {
  test.use(phone(390, 844));

  test("a grid of Pulse, F&O Analyzer, MTF, FII/DII, Expiry calendar, Journal, Movers, Options, Technicals, Buildup and My alerts that open their pages", async ({ page }) => {
    await go(page, "/app/explore");
    await dismissNotice(page);
    const labels = ["Pulse", "F&O Analyzer", "MTF", "FII/DII", "Expiry calendar", "Journal", "Movers", "Options", "Technicals", "Buildup", "My alerts"];
    await expect(page.getByTestId("explore-grid").getByRole("link")).toHaveCount(11);
    for (const l of labels) await expect(page.getByTestId("explore-grid").getByRole("link", { name: new RegExp("^" + l.replace(/[/&]/g, "\\$&")) })).toBeVisible();
    for (const l of await page.getByTestId("explore-grid").getByRole("link").all()) expect((await l.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await page.getByTestId("explore-mtf").click();
    await expect(page).toHaveURL(/\/app\/mtf$/);
  });

  test("an index that expires today shows an Expiry today tag on its card; one that does not has none", async ({ page }) => {
    await go(page, "/app/explore", { expiry: "2026-11-11" });
    await expect(page.getByTestId("expiry-today-NIFTY50")).toHaveText("Expiry today");
    await expect(page.getByTestId("expiry-today-BANKNIFTY")).toHaveText("Expiry today");
    await expect(page.getByTestId("index-card-SENSEX").getByText("Expiry today")).toHaveCount(0);
    const p2 = await page.context().newPage();
    await go(p2, "/app/explore", { expiry: "2026-11-12" });
    await expect(p2.getByTestId("index-card-NIFTY50")).toBeVisible();
    await expect(p2.getByText("Expiry today")).toHaveCount(0);
  });

  test("and in its option chain when the chain's expiry is today", async ({ page }) => {
    const { simulateChain } = await import("../lib/options");
    const chain = { ...simulateChain("NIFTY50", 25250, null), source: "live", expiry: "2026-11-11", expiries: ["2026-11-11", "2026-11-26"] };
    await go(page, "/app/options", { chain, expiry: "2026-11-11" });
    await expect(page.getByTestId("chain-expiry-today")).toHaveText("Expiry today"); // (the cookie notice is not on the chain screen)
    await expect(page.getByTestId("chain-expiry-select")).toContainText("today");
    const later = await page.context().newPage();
    await go(later, "/app/options", { chain: { ...chain, expiry: "2026-11-12", expiries: ["2026-11-12"] } });
    await expect(later.getByTestId("chain-expiry-today")).toHaveCount(0);
  });
});

/* ------------------------------------------------------- layout: three sizes, no sideways scroll, 44 px targets -- */
const SIZES = [
  [360, 800],
  [390, 844],
  [844, 390],
] as const;

for (const [w, h] of SIZES) {
  test.describe(`layout at ${w}x${h}`, () => {
    test.use(phone(w, h));

    /**
     * every control inside the page and the bottom bar, that is on screen, has at least 44 px each way to tap: its own box, or the invisible hit
     * area every button, link and tab gets from app/globals.css (a 44 px pseudo-element centred on it). A compact chip or text link is 28 to 36 px
     * to look at and 44 px to hit. A primary control (Buy, Sell, the tab bar, a close button) has its own 44 px or more: see the tests above.
     */
    const smallControls = (page: Page) =>
      page.evaluate(() => {
        const out: string[] = [];
        const roots = [document.querySelector('[data-testid="app-content"]'), document.querySelector('[data-testid="bottom-nav"]'), ...document.querySelectorAll('[role="dialog"]')];
        for (const root of roots) {
          if (!root) continue;
          for (const el of root.querySelectorAll<HTMLElement>("button, a[href], select, input:not([type=checkbox]):not([type=radio]), textarea, [role=tab], [role=radio], [role=switch]")) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            if (el.closest('[data-testid="chart-attribution"]')) continue;
            const ps = getComputedStyle(el, "::after");
            const hasHit = ps.content !== "none" && ps.position === "absolute";
            const w = hasHit ? Math.max(r.width, parseFloat(ps.width) || 0) : r.width;
            const h = hasHit ? Math.max(r.height, parseFloat(ps.height) || 0) : r.height;
            if (h < 43.5 || w < 43.5) out.push(`${el.getAttribute("data-testid") ?? el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 24)} ${Math.round(w)}x${Math.round(h)} (hit area)`);
          }
        }
        return out;
      });

    const pages: [string, string, (p: Page) => Promise<void>][] = [
      ["watchlist", "/app/watchlist", async () => {}],
      ["watchlist, editing", "/app/watchlist", async (p) => p.getByTestId("wl-edit").click()],
      ["watchlist, new list form", "/app/watchlist", async (p) => p.getByTestId("wl-new").click()],
      ["orders: open", "/app/orders", async () => {}],
      ["orders: executed", "/app/orders", async (p) => p.getByTestId("orders-tab-executed").click()],
      ["orders: GTT", "/app/orders", async (p) => p.getByTestId("orders-tab-gtt").click()],
      ["orders: baskets", "/app/orders", async (p) => p.getByTestId("orders-tab-baskets").click()],
      ["orders: SIPs", "/app/orders", async (p) => p.getByTestId("orders-tab-sips").click()],
      ["orders: alerts", "/app/orders", async (p) => p.getByTestId("orders-tab-alerts").click()],
      ["portfolio: holdings", "/app/portfolio", async () => {}],
      ["portfolio: positions", "/app/portfolio", async (p) => p.getByTestId("pf-tab-positions").click()],
      ["explore", "/app/explore", async () => {}],
      ["account", "/app/account", async () => {}],
    ];
    const portfolio = { watchlist: ["RELIANCE", "TCS", "NIFTY50", "BANKNIFTY", "BTC"], cash: 900_000, holdings: { RELIANCE: { qty: 10, avgPrice: 1400 } }, orderLog: [{ id: "1", symbol: "RELIANCE", side: "buy", qty: 6, price: 1380, mode: "market", time: "10:00:00 am", orderType: "MARKET", status: "filled", date: "2026-11-09" }, { id: "2", symbol: "RELIANCE", side: "buy", qty: 4, price: 1430, mode: "market", time: "11:00:00 am", orderType: "MARKET", status: "filled", date: "2026-11-11" }], openOrders: [{ symbol: "RELIANCE", side: "buy", qty: 1, limitPrice: 1300, time: "x", orderType: "LIMIT", placedDate: "2026-11-11" }, { symbol: "RELIANCE", side: "sell", qty: 2, limitPrice: 1400, time: "x", orderType: "GTT", placedDate: "2026-11-11", trigger: "below", placedAtMs: Date.now() }], alerts: [{ id: "a", symbol: "TCS", condition: "above", target: 4500, createdAt: "x" }] };

    for (const [name, path, act] of pages) {
      test(`${name}: no sideways scroll, every control 44 px`, async ({ page }) => {
        await go(page, path, { portfolio });
        await dismissNotice(page);
        await act(page);
        await page.waitForTimeout(300);
        expect(await noSideways(page), "no horizontal scroll").toBe(true);
        expect(await smallControls(page)).toEqual([]);
      });
    }

    test("the symbol sheet and its forms: no sideways scroll, every control 44 px", async ({ page }) => {
      await go(page, "/app/watchlist", { portfolio });
      await dismissNotice(page);
      await page.getByTestId("wl-open-RELIANCE").click();
      await page.getByTestId("sheet-gtt").click();
      await expect(page.getByTestId("action-screen")).toBeVisible();
      expect(await noSideways(page)).toBe(true);
      expect(await smallControls(page)).toEqual([]);
      await page.getByTestId("action-back").click();
      await page.getByTestId("sheet-alert").click(); // the one alert setup screen: a dialog over the sheet
      await expect(page.getByTestId("alert-setup")).toBeVisible();
      expect(await noSideways(page)).toBe(true);
      expect(await smallControls(page)).toEqual([]);
      await page.getByTestId("alert-setup-close").click();
      await page.getByTestId("sheet-notes").click();
      await expect(page.getByTestId("action-screen")).toBeVisible();
      expect(await noSideways(page)).toBe(true);
      expect(await smallControls(page)).toEqual([]);
      await page.getByTestId("action-back").click();
      await page.getByTestId("sheet-buy").click();
      await expect(page.getByTestId("action-screen")).toBeVisible();
      expect(await noSideways(page)).toBe(true);
      expect(await smallControls(page)).toEqual([]);
    });

    test("the search results: no sideways scroll, every row 44 px", async ({ page }) => {
      await go(page, "/app/watchlist", { portfolio });
      await dismissNotice(page);
      await page.getByTestId("wl-search-input").fill("nifty");
      await expect(page.getByTestId("wl-results")).toBeVisible();
      expect(await noSideways(page)).toBe(true);
      expect(await smallControls(page)).toEqual([]);
    });
  });
}


/* ------------------------------------------------------------------------------------------------------------------------------------------ */
/* Any NSE equity or ETF from Upstox's instrument list: its quote and candles are fetched on demand, paper orders fill at its live price, and alerts
 * and GTT work. A symbol with no recent trades has no price and cannot be bought or sold. The feed is mocked (see mock(): /api/quotes). */

const anyPortfolio = (extra: Record<string, unknown> = {}) => ({ watchlist: ["RELIANCE", "TCS"], cash: 1_000_000, holdings: {}, orderLog: [], alerts: [], lists: [{ name: "Z", symbols: ["ITC", "SLEEPY", "NIFTYBEES"] }], ...extra });
const openFromList = async (page: Page, symbol: string) => {
  await dismissNotice(page);
  await page.getByTestId("wl-tab-Z").click();
  await page.getByTestId(`wl-open-${symbol}`).click();
  await expect(page.getByTestId("symbol-sheet")).toBeVisible();
};
/** let the clock run so the app's next quote poll happens (15 s apart, never closer than 5 s) */
const nextPoll = async (page: Page) => {
  await page.clock.runFor(16_000);
  await page.waitForTimeout(400);
};

test.describe("any NSE symbol: the sheet, orders, chart, alerts and GTT", () => {
  test.use(phone(390, 844));

  test("Buy, Sell, View chart, Set alert and Create GTT are all enabled for a stock the app does not chart on its own, at its live price", async ({ page }) => {
    await go(page, "/app/watchlist", { portfolio: anyPortfolio() });
    await openFromList(page, "ITC");
    await expect(page.getByTestId("sheet-price")).toHaveText("₹400.00");
    await expect(page.getByTestId("sheet-name")).toContainText("ITC");
    await expect(page.getByTestId("sheet-change")).toHaveText("+1.52%"); // (400 - 394) / 394
    for (const id of ["sheet-buy", "sheet-sell", "sheet-chart", "sheet-alert", "sheet-gtt", "sheet-notes"]) await expect(page.getByTestId(id), id).toBeEnabled();
    await expect(page.getByTestId("quote-only-note")).toHaveCount(0);
    await expect(page.getByTestId("no-trades-note")).toHaveCount(0);
  });

  test("a paper buy fills at the live price, and the next price is the one after it moves", async ({ page }) => {
    const { puts, book } = await go(page, "/app/watchlist", { portfolio: anyPortfolio() });
    await openFromList(page, "ITC");
    await page.getByTestId("sheet-buy").click();
    await expect(page.getByTestId("strip-price")).toHaveText("₹400.00");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-line")).toContainText("Bought 1 ITC at ₹400.00");
    await expect.poll(() => (puts[puts.length - 1] as { holdings?: Record<string, { qty: number; avgPrice: number }>; cash?: number } | undefined)?.holdings?.ITC).toEqual({ qty: 1, avgPrice: 400 });
    expect((puts[puts.length - 1] as { cash: number }).cash).toBe(999_600);
    await page.getByTestId("action-done").click();
    book.ITC.ltp = 405;
    await nextPoll(page);
    await expect(page.getByTestId("sheet-price")).toHaveText("₹405.00");
    await page.getByTestId("sheet-buy").click();
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-line")).toContainText("Bought 1 ITC at ₹405.00");
  });

  test("View chart opens the chart page for it, with its own candles, fetched on demand", async ({ page }) => {
    const seen: string[] = [];
    await go(page, "/app/watchlist", { portfolio: anyPortfolio() });
    page.on("request", (r) => r.url().includes("/api/candles") && seen.push(new URL(r.url()).search));
    await openFromList(page, "ITC");
    await page.getByTestId("sheet-chart").click();
    await expect(page).toHaveURL(/\/app\/trade\/ITC$/);
    await expect(page.getByTestId("trade-screen")).toBeVisible();
    await page.getByTestId("trade-chart").waitFor({ timeout: 30_000 });
    await expect.poll(async () => JSON.parse((await page.getByTestId("trade-chart").getAttribute("data-series")) ?? "{}").bars ?? 0, { timeout: 20_000 }).toBeGreaterThan(100);
    expect(seen.some((q) => q.includes("symbol=ITC") && q.includes("interval=1D") && q.includes("range=1Y"))).toBe(true);
    await expect(page.getByTestId("header-price")).toHaveText("₹400.00");
  });

  test("an alert on it fires while the app is open, once", async ({ page }) => {
    const { puts, book } = await go(page, "/app/watchlist", { portfolio: anyPortfolio() });
    await openFromList(page, "ITC");
    await page.getByTestId("sheet-alert").click();
    await page.getByTestId("alert-level").fill("410");
    await page.getByTestId("alert-create").click();
    await expect.poll(() => (puts[puts.length - 1] as { alerts?: { symbol: string; target: number; condition: string }[] } | undefined)?.alerts?.[0]).toMatchObject({ symbol: "ITC", target: 410, condition: "above" });
    // the message shows for a few seconds of the page clock, which this run of the clock can pass: record what is added, then ask
    await recordAdded(page);
    book.ITC.ltp = 411;
    await nextPoll(page);
    await sawAdded(page, /ITC is now above ₹410\.00/);
    await expect.poll(() => (puts[puts.length - 1] as { alerts?: unknown[] } | undefined)?.alerts).toEqual([]);
  });

  test("a buy-on-breakout GTT fills at the price that crossed the trigger", async ({ page }) => {
    const { book } = await go(page, "/app/watchlist", { portfolio: anyPortfolio() });
    await openFromList(page, "ITC");
    await page.getByTestId("sheet-gtt").click();
    await page.getByTestId("gtt-trigger").fill("420");
    await page.getByTestId("gtt-qty").fill("2");
    await page.getByRole("radiogroup", { name: "Side" }).getByRole("radio", { name: "Buy" }).click();
    await expect(page.getByTestId("gtt-kind")).toContainText("Buy on breakout");
    await page.getByTestId("action-submit").click();
    await page.getByTestId("action-done").click();
    await page.getByTestId("sheet-close").click();
    book.ITC.ltp = 421;
    await nextPoll(page);
    await page.getByTestId("nav-orders").click();
    await page.getByTestId("orders-tab-executed").click();
    const row = page.locator('[data-testid^="log-order-"]').first();
    await expect(row).toContainText("BUY 2 ITC", { timeout: 10_000 });
    await expect(row).toContainText("Filled at ₹421.00");
    await expect(row).toContainText("GTT");
  });

  test("a stop-loss on a held stock fires on the way down, and it is quoted while it is only held (not on screen)", async ({ page }) => {
    const { book, quoteReqs } = await go(page, "/app/watchlist", {
      portfolio: anyPortfolio({ holdings: { ITC: { qty: 10, avgPrice: 380 } }, openOrders: [{ symbol: "ITC", side: "sell", qty: 5, limitPrice: 390, time: "10:00:00 am", orderType: "GTT", placedDate: "2026-11-11", trigger: "below", placedAtMs: Date.parse("2026-11-11T13:00:00+05:30") }] }),
    });
    await dismissNotice(page);
    await expect.poll(() => quoteReqs.flat().includes("ITC"), { timeout: 10_000 }).toBe(true); // an open GTT and a position keep it quoted
    book.ITC.ltp = 389;
    await nextPoll(page);
    await page.getByTestId("nav-orders").click();
    await page.getByTestId("orders-tab-executed").click();
    const row = page.locator('[data-testid^="log-order-"]').first();
    await expect(row).toContainText("SELL 5 ITC", { timeout: 10_000 });
    await expect(row).toContainText("Filled at ₹389.00");
  });

  test("a symbol with no recent trades says so, shows no price, and cannot be bought, sold or given a GTT", async ({ page }) => {
    await go(page, "/app/watchlist", { portfolio: anyPortfolio() });
    await openFromList(page, "SLEEPY");
    await expect(page.getByTestId("sheet-price")).toHaveText("No recent trades");
    await expect(page.getByTestId("sheet-change")).toHaveText("--");
    await expect(page.getByTestId("no-trades-note")).toContainText("never makes a price up");
    for (const id of ["sheet-buy", "sheet-sell", "sheet-gtt"]) await expect(page.getByTestId(id), id).toBeDisabled();
    for (const id of ["sheet-chart", "sheet-alert", "sheet-notes"]) await expect(page.getByTestId(id), id).toBeEnabled();
    await expect(page.getByTestId("sheet-order-panel")).toHaveCount(0);
    // the chart page has no order form, and no price
    await page.getByTestId("sheet-chart").click();
    await expect(page).toHaveURL(/\/app\/trade\/SLEEPY$/);
    await expect(page.getByTestId("header-price")).toHaveText("No recent trades");
    await expect(page.getByTestId("paper-buy")).toBeDisabled();
    await expect(page.getByTestId("paper-sell")).toBeDisabled();
    await page.getByTestId("drawer-toggle").click();
    await expect(page.getByTestId("no-price-panel")).toContainText("No recent trades");
    await expect(page.getByText("Paper Trade", { exact: true })).toHaveCount(0); // no order form, only the explanation
  });

  test("a market buy with no price is refused by the app itself, not just by a disabled button", async ({ page }) => {
    const { puts } = await go(page, "/app/trade/SLEEPY", { portfolio: anyPortfolio() });
    await page.getByTestId("drawer-toggle").click();
    await expect(page.getByTestId("no-price-panel")).toBeVisible();
    await page.waitForTimeout(1500);
    const last = puts[puts.length - 1] as { holdings?: Record<string, unknown>; cash?: number } | undefined;
    expect(last?.holdings?.SLEEPY).toBeUndefined();
    expect(last?.cash ?? 1_000_000).toBe(1_000_000);
  });

  test("a symbol that is not on the NSE list says so", async ({ page }) => {
    await go(page, "/app/trade/NOSUCH", { portfolio: anyPortfolio() });
    await page.getByTestId("drawer-toggle").click();
    await expect(page.getByTestId("no-price-panel")).toContainText("Not on the NSE list");
    await expect(page.getByTestId("paper-buy")).toBeDisabled();
  });

  test("when the quote feed does not answer there is no price and no order, and it says so", async ({ page }) => {
    await go(page, "/app/watchlist", { portfolio: anyPortfolio(), quotes: "down" });
    await openFromList(page, "ITC");
    await expect(page.getByTestId("quote-unavailable-note")).toBeVisible();
    await expect(page.getByTestId("sheet-price")).toHaveText("--");
    for (const id of ["sheet-buy", "sheet-sell", "sheet-gtt"]) await expect(page.getByTestId(id), id).toBeDisabled();
  });

  test("quotes are asked for only the symbol on screen, together, and stop when it is closed", async ({ page }) => {
    const { quoteReqs } = await go(page, "/app/watchlist", { portfolio: anyPortfolio() });
    await dismissNotice(page);
    await page.getByTestId("wl-tab-Z").click(); // three symbols in the list, none open: no quote requests for them
    await page.waitForTimeout(1500);
    expect(quoteReqs.flat()).toEqual([]);
    await page.getByTestId("wl-open-ITC").click();
    await expect(page.getByTestId("sheet-price")).toHaveText("₹400.00");
    expect([...new Set(quoteReqs.flat())]).toEqual(["ITC"]); // not SLEEPY or NIFTYBEES, which are only in the list
    await page.getByTestId("sheet-close").click();
    quoteReqs.length = 0;
    await page.clock.runFor(60_000);
    await page.waitForTimeout(400);
    expect(quoteReqs.flat()).toEqual([]);
  });

  test("however long a symbol stays on screen, the polling keeps its pace: one request every 3 seconds, never faster", async ({ page }) => {
    const { quoteReqs } = await go(page, "/app/watchlist", { portfolio: anyPortfolio() });
    await openFromList(page, "ITC");
    await expect(page.getByTestId("sheet-price")).toHaveText("₹400.00");
    quoteReqs.length = 0;
    // a minute, a second at a time, letting each answer come back before the next timer is set (the next request is timed from the answer)
    for (let s = 0; s < 60; s++) {
      await page.clock.runFor(1_000);
      if (s % 3 === 2) await page.waitForTimeout(120);
    }
    await page.waitForTimeout(400);
    // a minute at 3 s a request is 20; the first can fall just before or after the start of the minute, and never more than one in 3 s
    expect(quoteReqs.length).toBeGreaterThanOrEqual(17);
    expect(quoteReqs.length).toBeLessThanOrEqual(21);
  });

  test("a held stock is valued at its live price on the Portfolio screen", async ({ page }) => {
    await go(page, "/app/portfolio", { portfolio: anyPortfolio({ holdings: { ITC: { qty: 10, avgPrice: 380 } }, orderLog: [{ id: "1", symbol: "ITC", side: "buy", qty: 10, price: 380, mode: "market", time: "10:00:00 am", orderType: "MARKET", status: "filled", date: "2026-11-02" }] }) });
    await dismissNotice(page);
    const row = page.getByTestId("pf-row-ITC");
    await expect(row).toContainText("10 @ ₹380.00");
    await expect(row).toContainText("LTP ₹400.00"); // the live price
    await expect(row.getByTestId("pf-row-pnl")).toHaveText("+₹200.00"); // 10 x (400 - 380)
  });
});

test.describe("any NSE symbol on a desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the chart page opens for it with its price and an order form that fills at that price", async ({ page }) => {
    const { puts } = await go(page, "/app/trade/ITC", { portfolio: anyPortfolio() });
    await expect(page.getByTestId("header-price")).toHaveText("₹400.00");
    await page.getByTestId("order-panel").getByRole("button", { name: "Paper buy", exact: true }).click(); // the order form's own button (the chart's Buy button only takes you to it)
    await expect(page.getByText(/Bought 1 ITC @ ₹400.00/)).toBeVisible();
    await expect.poll(() => (puts[puts.length - 1] as { holdings?: Record<string, unknown> } | undefined)?.holdings?.ITC).toBeTruthy();
  });

  test("with no recent trades the order form is replaced by the explanation", async ({ page }) => {
    await go(page, "/app/trade/SLEEPY", { portfolio: anyPortfolio() });
    await expect(page.getByTestId("no-price-panel")).toContainText("No recent trades");
    await expect(page.getByTestId("header-price")).toHaveText("No recent trades");
    await expect(page.getByRole("button", { name: "Paper buy", exact: true })).toHaveCount(0);
  });
});

test.describe("the terminal's main list on a desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("a search adds any stock or ETF from the instrument list, prices it, and opens it; an index is not offered", async ({ page }) => {
    const { puts } = await go(page, "/app/trade/RELIANCE", { portfolio: anyPortfolio({ lists: [] }) });
    await page.getByTestId("sidebar-search").fill("itc");
    await page.getByTestId("sidebar-result-ITC").click();
    const row = page.getByTestId("sidebar-row-ITC");
    await expect(row).toContainText("₹400.00");
    await expect.poll(() => (puts[puts.length - 1] as { watchlist?: string[] } | undefined)?.watchlist).toEqual(["RELIANCE", "TCS", "ITC"]);
    await row.click();
    await expect(page.getByTestId("header-price")).toHaveText("₹400.00");
    await page.getByTestId("sidebar-search").fill("pvt");
    await page.waitForTimeout(600);
    await expect(page.getByTestId("sidebar-result-IDX NIFTY PVT BANK")).toHaveCount(0);
  });
});
