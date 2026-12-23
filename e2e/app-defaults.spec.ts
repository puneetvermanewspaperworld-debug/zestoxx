import { test, expect, type Page } from "@playwright/test";
import { DEFAULT_PREFS, THEME_KEY, serialize } from "../lib/theme/prefs";
import { STARTER_WATCHLIST } from "../lib/watchlists";
import { mockMarket } from "./chart-helpers";
import { account, openApp, phone, type PortfolioBlob } from "./action-helpers";
import { gotoHydrated, hydrated } from "./hydrate";
import { openLook } from "./theme-helpers";

/**
 * What a new visitor gets: the light theme with the chart following it, no running price ticker, the phone opening on the Watchlist, and the
 * starter watchlist (Nifty 50, Bank Nifty, Sensex, BTC, India VIX) with a way back to it. Someone who already chose a look, or has a list of
 * their own, keeps it. The market and the server are mocked; nothing here depends on a live feed.
 */
const STARTER = [...STARTER_WATCHLIST];
const NEW_ACCOUNT = null as unknown as PortfolioBlob; // what the server answers for an account with nothing saved

/** the index and crypto feeds (the VIX rides in the exchange feed with Nifty 50, Bank Nifty and Sensex), and the watchlist route for any other symbol */
async function feeds(page: Page) {
  await page.route("**/api/market-data?asset=equity", (r) =>
    r.fulfill({ json: { RELIANCE: { price: 1500, prevClose: 1490 }, TCS: { price: 4200, prevClose: 4100 }, NIFTY50: { price: 25250, prevClose: 25200 }, BANKNIFTY: { price: 56000, prevClose: 55800 }, SENSEX: { price: 82000, prevClose: 81900 }, "IDX INDIA VIX": { price: 13.42, prevClose: 13.72 } } })
  );
  await page.route(/\/api\/watchlist\?symbols=/, (r) => {
    const syms = decodeURIComponent(new URL(r.request().url()).searchParams.get("symbols") ?? "").split(",").filter(Boolean);
    return r.fulfill({ json: { source: "live", asOf: "x", rows: syms.map((s) => (s === "IDX INDIA VIX" ? { symbol: s, name: "India VIX", ltp: 13.42, change: -0.3, changePct: -2.19, volume: 0 } : { symbol: s, name: s, ltp: 400, change: 6, changePct: 1.5, volume: 1000 })) } });
  });
  await page.route("**/api/watchlist-search**", (r) => r.fulfill({ json: { results: [{ symbol: "ITC", name: "ITC Ltd", kind: "equity", fno: true }] } }));
}

const open = (page: Page, path = "/app/watchlist", portfolio: PortfolioBlob = NEW_ACCOUNT) => openApp(page, path, portfolio, feeds);
const rows = (page: Page) => page.locator('[data-testid^="wl-row-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!.slice(7)));
const html = (page: Page) => page.locator("html");

test.describe("the look, on a phone", () => {
  test.use(phone(390, 844));

  test("with nothing saved the page is light from the first paint: it is never dark, not even for a frame", async ({ page }) => {
    const seen: string[] = [];
    await page.exposeFunction("__seen", (v: string) => seen.push(v));
    await page.addInitScript(() => {
      // record every value data-theme takes on <html>, from the moment the document exists
      new MutationObserver(() => (window as unknown as { __seen: (v: string) => void }).__seen(document.documentElement.getAttribute("data-theme") ?? "none")).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    });
    await open(page, "/app/account");
    await expect(html(page)).toHaveAttribute("data-theme", "light");
    await expect(html(page)).toHaveAttribute("data-chart", "match");
    expect(seen.filter((v) => v !== "light"), "data-theme only ever took the value light").toEqual([]);
    const [r, g, b] = (await page.evaluate(() => getComputedStyle(document.body).backgroundColor.match(/\d+/g)!.slice(0, 3).map(Number))) as number[];
    expect(r + g + b, "a light page").toBeGreaterThan(600);
    expect(await page.evaluate((k) => window.localStorage.getItem(k), THEME_KEY), "nothing is stored until a choice is made").toBeNull();
  });

  test("Account shows Light and Match app chosen, and a choice made there is kept", async ({ page }) => {
    await open(page, "/app/account");
    await openLook(page); // Appearance is a collapsed row on a phone
    await expect(page.getByTestId("mode-light")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("mode-dark")).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("mode-device")).toHaveAttribute("aria-checked", "false");
    await expect(page.getByTestId("chart-pref-match")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("chart-pref-note")).toContainText("Set here");
    await page.getByTestId("mode-dark").click();
    await expect(html(page)).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(html(page)).toHaveAttribute("data-theme", "dark");
    await openLook(page);
    await expect(page.getByTestId("mode-dark")).toHaveAttribute("aria-checked", "true");
  });

  test("a fresh private-tab visitor gets Light (even on a dark device), and a saved Dark choice stays Dark after reload", async ({ browser }) => {
    // a new context is what a private tab is: nothing stored, nothing remembered; the device itself is set to dark, which "Light" must not follow
    const ctx = await browser.newContext({ ...phone(390, 844), colorScheme: "dark", baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3100" });
    try {
      const page = await ctx.newPage();
      await open(page, "/app/account");
      await expect(html(page)).toHaveAttribute("data-theme", "light");
      await openLook(page);
      await expect(page.getByTestId("mode-light")).toHaveAttribute("aria-checked", "true");
      expect(await page.evaluate((k) => window.localStorage.getItem(k), THEME_KEY), "nothing is stored until a choice is made").toBeNull();
      // choosing Dark is kept through a reload, from the first paint: no frame of Light on the way
      await page.getByTestId("mode-dark").click();
      await expect(html(page)).toHaveAttribute("data-theme", "dark");
      const seen: string[] = [];
      await page.exposeFunction("__seenAfter", (v: string) => seen.push(v));
      await page.addInitScript(() => {
        new MutationObserver(() => (window as unknown as { __seenAfter: (v: string) => void }).__seenAfter(document.documentElement.getAttribute("data-theme") ?? "none")).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      });
      await page.reload();
      await expect(html(page)).toHaveAttribute("data-theme", "dark");
      await openLook(page);
      await expect(page.getByTestId("mode-dark")).toHaveAttribute("aria-checked", "true");
      expect(seen.filter((v) => v !== "dark"), "data-theme only ever took the value dark").toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  for (const mode of ["light", "dark", "device"] as const) {
    test(`someone who chose ${mode} keeps it`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: "light" });
      await page.addInitScript(([k, v]) => window.localStorage.setItem(k, v), [THEME_KEY, serialize({ ...DEFAULT_PREFS, mode })] as const);
      await open(page, "/app/account");
      await expect(html(page)).toHaveAttribute("data-theme", mode === "dark" ? "dark" : "light"); // device on a light system is light
      await openLook(page);
      await expect(page.getByTestId(`mode-${mode}`)).toHaveAttribute("aria-checked", "true");
    });
  }

  test("a record saved before the defaults changed (light, the chart not chosen) is left exactly as it was", async ({ page }) => {
    const old = JSON.stringify({ v: 1, mode: "light", accent: { id: "blue" }, cb: false, colourBlind: false, chart: null, vars: {} });
    await page.addInitScript(([k, v]) => window.localStorage.setItem(k, v), [THEME_KEY, old] as const);
    await open(page, "/app/account");
    await expect(html(page)).toHaveAttribute("data-theme", "light");
    await expect(html(page)).not.toHaveAttribute("data-chart", /.+/);
    await openLook(page);
    await expect(page.getByTestId("chart-pref-note")).toContainText("Not chosen yet");
    expect(await page.evaluate((k) => window.localStorage.getItem(k), THEME_KEY)).toBe(old);
  });
});

test.describe("no running ticker, and the phone opens on the Watchlist", () => {
  test.describe("on a phone", () => {
    test.use(phone(390, 844));
    for (const path of ["/app/watchlist", "/app/dashboard"]) {
      test(`there is no ticker strip on ${path}`, async ({ page }) => {
        await open(page, path);
        await expect(page.locator('.ticker-strip, [class*="ticker_"]')).toHaveCount(0);
        await expect(page.getByTestId("top-bar")).toBeVisible();
      });
    }
  });

  test.describe("on a wide screen", () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    test("there is no ticker strip", async ({ page }) => {
      await open(page, "/app/dashboard");
      await expect(page.locator('.ticker-strip, [class*="ticker_"]')).toHaveCount(0);
      await expect(page.getByTestId("top-bar")).toBeVisible();
    });
  });

  test.describe("the way in", () => {
    test.use(phone(390, 844));
    test("plain /app opens the Watchlist, and so does the landing page's button", async ({ page }) => {
      await mockMarket(page);
      await feeds(page);
      await page.route("**/api/portfolio", (r) => r.fulfill({ json: null }));
      await gotoHydrated(page, "/app");
      await expect(page).toHaveURL(/\/app\/watchlist$/);
      await expect(page.getByTestId("phone-watchlist")).toBeVisible();
      await expect(page.getByTestId("nav-watchlist")).toHaveAttribute("aria-current", "page");
      await page.goto("/", { waitUntil: "domcontentloaded" }); // raw goto: the landing page has no app shell to wait for
      const start = page.getByRole("button", { name: "Start paper trading free" });
      await hydrated(start);
      await start.click();
      await expect(page).toHaveURL(/\/app\/watchlist$/);
      await expect(page.getByTestId("phone-watchlist")).toBeVisible();
    });
  });

  test.describe("on a wide screen, the landing button still goes to the Dashboard", () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    test("Dashboard", async ({ page }) => {
      await mockMarket(page);
      await feeds(page);
      await page.route("**/api/portfolio", (r) => r.fulfill({ json: null }));
      await page.goto("/", { waitUntil: "domcontentloaded" }); // raw goto: the landing page has no app shell to wait for
      const start = page.getByRole("button", { name: "Start paper trading free" });
      await hydrated(start);
      await start.click();
      await expect(page).toHaveURL(/\/app\/dashboard$/);
    });
  });
});

test.describe("the starter watchlist, on a phone", () => {
  test.use(phone(390, 844));

  test("a new account starts with Nifty 50, Bank Nifty, Sensex, BTC and India VIX, each priced by its own feed, and nothing scrolls sideways", async ({ page }) => {
    await open(page);
    expect(await rows(page)).toEqual(STARTER);
    await expect(page.getByTestId("wl-count")).toHaveText("5/250");
    await expect(page.getByTestId("wl-price-NIFTY50")).toHaveText("₹25,250.00");
    await expect(page.getByTestId("wl-price-SENSEX")).toHaveText("₹82,000.00");
    await expect(page.getByTestId("wl-price-BTC")).toHaveText("$91,500.00");
    // India VIX: a reading in points, so no rupee sign; its change from the same feed answer as the other indices
    await expect(page.getByTestId("wl-price-IDX INDIA VIX")).toHaveText("13.42");
    await expect(page.getByTestId("wl-chg-IDX INDIA VIX")).toHaveText(/^[+-]?[\d,]+\.\d\d \(-2\.19%\)$/); // the change in points, then its per cent
    await expect(page.getByTestId("wl-open-IDX INDIA VIX")).toHaveAttribute("aria-label", /India VIX/); // the name is the row button's name; line two of the row says the exchange
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });

  test("an account that already has a list keeps it exactly, and its custom lists", async ({ page }) => {
    await open(page, "/app/watchlist", account({ watchlist: ["RELIANCE", "TCS"], lists: [{ name: "Banks", symbols: ["HDFCBANK"] }] }));
    expect(await rows(page)).toEqual(["RELIANCE", "TCS"]);
    await expect(page.getByTestId("wl-tab-Banks")).toBeVisible();
    for (const s of ["NIFTY50", "SENSEX", "IDX INDIA VIX"]) await expect(page.getByTestId(`wl-row-${s}`)).toHaveCount(0);
  });

  test("a saved list that is empty stays empty (it is not refilled with the starter)", async ({ page }) => {
    await open(page, "/app/watchlist", account({ watchlist: [], holdings: { RELIANCE: { qty: 1, avgPrice: 1400 } } }));
    expect(await rows(page)).toEqual([]);
    await expect(page.getByTestId("wl-empty")).toBeVisible();
  });

  test("rows can still be moved, removed and added, and the list is saved", async ({ page }) => {
    const { puts } = await open(page);
    await page.getByTestId("wl-edit").click();
    await page.getByTestId("wl-up-SENSEX").click();
    await page.getByTestId("wl-remove-BTC").click();
    await page.getByTestId("wl-edit").click();
    await page.getByTestId("wl-search-input").fill("itc");
    await page.getByTestId("wl-result-ITC").click();
    expect(await rows(page)).toEqual(["NIFTY50", "SENSEX", "BANKNIFTY", "IDX INDIA VIX", "ITC"]);
    await expect.poll(() => (puts[puts.length - 1] as { watchlist?: string[] } | undefined)?.watchlist).toEqual(["NIFTY50", "SENSEX", "BANKNIFTY", "IDX INDIA VIX", "ITC"]);
  });

  test("Reset to starter list asks first, puts the five back in order, saves them, and leaves the other lists alone", async ({ page }) => {
    const { puts } = await open(page, "/app/watchlist", account({ watchlist: ["RELIANCE", "TCS", "ITC"], lists: [{ name: "Banks", symbols: ["HDFCBANK", "SBIN"] }] }));
    const reset = page.getByTestId("wl-reset");
    await expect(reset).toBeVisible();
    // asked first, and Cancel changes nothing
    await reset.click();
    await expect(page.getByTestId("wl-reset-panel")).toContainText("Nifty 50, Bank Nifty, Sensex, BTC and India VIX");
    await expect(page.getByTestId("wl-reset-panel")).toContainText("Your other lists are not changed");
    for (const id of ["wl-reset-confirm", "wl-reset-cancel"]) expect((await page.getByTestId(id).boundingBox())!.height, id).toBeGreaterThanOrEqual(43.5);
    await page.getByTestId("wl-reset-cancel").click();
    await expect(page.getByTestId("wl-reset-panel")).toHaveCount(0);
    expect(await rows(page)).toEqual(["RELIANCE", "TCS", "ITC"]);
    // Reset puts the starter list back
    await reset.click();
    await page.getByTestId("wl-reset-confirm").click();
    expect(await rows(page)).toEqual(STARTER);
    await expect(page.getByTestId("wl-count")).toHaveText("5/250");
    await expect.poll(() => (puts[puts.length - 1] as { watchlist?: string[] } | undefined)?.watchlist).toEqual(STARTER);
    const last = puts[puts.length - 1] as { lists?: { name: string; symbols: string[] }[] };
    expect(last.lists).toEqual([{ name: "Banks", symbols: ["HDFCBANK", "SBIN"] }]);
    // it is only on My Watchlist: a custom list has no such button
    await page.getByTestId("wl-tab-Banks").click();
    await expect(page.getByTestId("wl-reset")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });

  test("India VIX opens a quote-only sheet: its reading, no Buy or Sell, no chart", async ({ page }) => {
    await open(page);
    await page.getByTestId("wl-open-IDX INDIA VIX").click();
    await expect(page.getByTestId("symbol-sheet")).toBeVisible();
    await expect(page.getByTestId("sheet-price")).toHaveText("13.42");
    await expect(page.getByTestId("quote-only-note")).toBeVisible();
    for (const id of ["sheet-buy", "sheet-sell", "sheet-gtt"]) await expect(page.getByTestId(id), id).toBeDisabled();
  });
});

test.describe("the starter watchlist, on a wide screen", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the terminal's list shows the five; the VIX row is a quote only: it is not selectable and nothing opens", async ({ page }) => {
    await open(page, "/app/trade/NIFTY50");
    for (const id of ["NIFTY50", "BANKNIFTY", "SENSEX", "BTC", "IDX INDIA VIX"]) await expect(page.getByTestId(`sidebar-row-${id}`)).toBeVisible();
    await expect(page.getByTestId("sidebar-row-IDX INDIA VIX")).toContainText("INDIA VIX");
    await expect(page.getByTestId("sidebar-row-IDX INDIA VIX")).toContainText("13.42");
    await expect(page.getByTestId("header-price")).toHaveText("₹25,250.00");
    await page.getByTestId("sidebar-row-IDX INDIA VIX").click();
    await page.waitForTimeout(300);
    await expect(page.getByTestId("header-price")).toHaveText("₹25,250.00"); // still Nifty 50
    await page.getByTestId("sidebar-row-SENSEX").click(); // a row Zestoxx can chart is selected as before
    await expect(page.getByTestId("header-price")).toHaveText("₹82,000.00");
  });

  test("the Watchlist page has Reset to starter list on My Watchlist, and it asks first", async ({ page }) => {
    const { puts } = await open(page, "/app/watchlist", account({ watchlist: ["RELIANCE"] }));
    await page.getByRole("tab", { name: "My Watchlist" }).click();
    await page.getByTestId("wl-reset").click();
    await expect(page.getByTestId("wl-reset-panel")).toBeVisible();
    await page.getByTestId("wl-reset-cancel").click();
    await expect(page.getByTestId("sidebar-row-RELIANCE")).toBeVisible();
    await page.getByTestId("wl-reset").click();
    await page.getByTestId("wl-reset-confirm").click();
    for (const id of STARTER) await expect(page.getByTestId(`sidebar-row-${id}`)).toBeVisible();
    await expect(page.getByTestId("sidebar-row-RELIANCE")).toHaveCount(0);
    await expect.poll(() => (puts[puts.length - 1] as { watchlist?: string[] } | undefined)?.watchlist).toEqual(STARTER);
  });
});

