import { test, expect, type Page } from "@playwright/test";
import { account, openApp, phone } from "./action-helpers";
import { gotoHydrated } from "./hydrate";

/**
 * The index strip under a phone's header: Nifty 50 and Bank Nifty by default, each with price, change in points and per cent, a sign and an arrow;
 * a panel (the chevron) to add (up to six), remove, reorder and reset; saved on this device only; the last close with its time when the market is
 * shut; and no request of its own for prices (the app's own feed prices the two defaults; any other symbol goes through the watchlist's shared read).
 */
const search = [
  { symbol: "SBIN", name: "State Bank of India", kind: "equity", fno: true },
  { symbol: "ITC", name: "ITC Ltd", kind: "equity", fno: true },
  { symbol: "INFY", name: "Infosys Ltd", kind: "equity", fno: true },
  { symbol: "TCS", name: "Tata Consultancy Services Ltd", kind: "equity", fno: true },
  { symbol: "IDX NIFTY IT", name: "Nifty IT", kind: "index", fno: false },
  { symbol: "HDFCBANK", name: "HDFC Bank Ltd", kind: "equity", fno: true },
  { symbol: "RELAXO", name: "Relaxo Footwears Ltd", kind: "equity", fno: false }, // not one of the symbols the app prices itself, so the watchlist's read prices it
];

/** the equity feed with both indices: Nifty 50 25,250 (+50.00, +0.20%) and Bank Nifty 54,000 (-135.00, -0.25%) */
const withIndices = async (page: Page) => {
  await page.route("**/api/market-data?asset=equity", (r) =>
    r.fulfill({ json: { RELIANCE: { price: 1500, prevClose: 1490 }, TCS: { price: 4200, prevClose: 4100 }, NIFTY50: { price: 25250, prevClose: 25200 }, BANKNIFTY: { price: 54000, prevClose: 54135 } } })
  );
  await page.route("**/api/watchlist-search**", (r) => r.fulfill({ json: { results: search } }));
};
const seen = account({ watchlist: ["RELIANCE", "TCS"] });
const pages = ["/app/watchlist"]; // the strip is on the Watchlist page only
const otherPages = ["/app/orders", "/app/portfolio", "/app/explore", "/app/account"];

test.describe("the defaults", () => {
  test.use(phone(390, 844));

  for (const p of pages) {
    test(`${p}: Nifty 50 and Bank Nifty with price, change in points and per cent, a sign and an arrow`, async ({ page }) => {
      await openApp(page, p, seen, withIndices);
      const strip = page.getByTestId("index-strip");
      await expect(strip).toBeVisible();
      await expect(page.getByTestId("strip-item-NIFTY50")).toContainText("Nifty 50");
      await expect(page.getByTestId("strip-price-NIFTY50")).toHaveText("25,250.00");
      await expect(page.getByTestId("strip-chg-NIFTY50")).toHaveText("+50.00 (+0.20%)");
      await expect(page.getByTestId("strip-chg-NIFTY50").locator("svg.lucide-arrow-up")).toHaveCount(1); // the arrow, so it is not colour alone
      await expect(page.getByTestId("strip-item-BANKNIFTY")).toContainText("Bank Nifty");
      await expect(page.getByTestId("strip-price-BANKNIFTY")).toHaveText("54,000.00");
      await expect(page.getByTestId("strip-chg-BANKNIFTY")).toHaveText("-135.00 (-0.25%)");
      await expect(page.getByTestId("strip-chg-BANKNIFTY").locator("svg.lucide-arrow-down")).toHaveCount(1);
      // 48px at most, a 44px chevron, between the header and the page, clear of the tab bar and the cookie notice
      const b = (await strip.boundingBox())!;
      expect(b.height).toBeLessThanOrEqual(48.5);
      const hit = await page.getByTestId("index-strip-toggle").evaluate((e) => ({ h: Math.max(e.getBoundingClientRect().height, parseFloat(getComputedStyle(e, "::after").height)), w: Math.max(e.getBoundingClientRect().width, parseFloat(getComputedStyle(e, "::after").width)) }));
      expect(hit.h).toBeGreaterThanOrEqual(44);
      expect(hit.w).toBeGreaterThanOrEqual(44);
      const top = (await page.getByTestId("top-bar").boundingBox())!;
      expect(b.y).toBeGreaterThanOrEqual(top.y + top.height - 0.5);
      const content = (await page.getByTestId("app-content").boundingBox())!;
      expect(content.y).toBeGreaterThanOrEqual(b.y + b.height - 0.5);
      expect(b.y + b.height).toBeLessThanOrEqual((await page.getByTestId("bottom-nav").boundingBox())!.y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }

  for (const p of otherPages) {
    test(`${p}: no index strip, and no empty space where it was`, async ({ page }) => {
      await openApp(page, p, seen, withIndices);
      await expect(page.getByTestId("index-strip")).toHaveCount(0);
      await expect(page.getByTestId("index-strip-slot")).toHaveCount(0);
      const top = (await page.getByTestId("top-bar").boundingBox())!;
      const content = (await page.getByTestId("app-content").boundingBox())!;
      expect(content.y - (top.y + top.height)).toBeLessThanOrEqual(1); // the page starts right under the header
    });
  }

  test("it is not on the full-screen chart and option chain pages, and not on a wide screen", async ({ page }) => {
    await openApp(page, "/app/trade/RELIANCE", seen, withIndices);
    await expect(page.getByTestId("index-strip")).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await gotoHydrated(page, "/app/watchlist");
    await page.getByTestId("app-content").waitFor();
    await expect(page.getByTestId("index-strip")).toHaveCount(0);
  });

  test("the cookie notice is under the strip, and nothing moves when the prices change", async ({ page }) => {
    const feed = { n: 25250, b: 54000 };
    await openApp(page, "/app/watchlist", seen, async (p) => {
      await withIndices(p);
      await p.route("**/api/market-data?asset=equity", (r) => r.fulfill({ json: { RELIANCE: { price: 1500, prevClose: 1490 }, NIFTY50: { price: feed.n, prevClose: 25200 }, BANKNIFTY: { price: feed.b, prevClose: 54135 } } }));
    });
    const before = await page.evaluate(() => ({ strip: document.querySelector('[data-testid="index-strip"]')!.getBoundingClientRect().toJSON(), items: [...document.querySelectorAll('[data-testid^="strip-item-"]')].map((e) => e.getBoundingClientRect().toJSON()), content: document.querySelector('[data-testid="app-content"]')!.getBoundingClientRect().toJSON() }));
    feed.n = 25339.35; // a longer figure, and a change that flips sign
    feed.b = 53210.5;
    await page.clock.runFor(4000);
    await expect(page.getByTestId("strip-price-NIFTY50")).toHaveText("25,339.35");
    await expect(page.getByTestId("strip-chg-BANKNIFTY")).toHaveText("-924.50 (-1.71%)");
    const after = await page.evaluate(() => ({ strip: document.querySelector('[data-testid="index-strip"]')!.getBoundingClientRect().toJSON(), items: [...document.querySelectorAll('[data-testid^="strip-item-"]')].map((e) => e.getBoundingClientRect().toJSON()), content: document.querySelector('[data-testid="app-content"]')!.getBoundingClientRect().toJSON() }));
    expect(after.strip.height).toBe(before.strip.height);
    expect(after.content.y).toBe(before.content.y);
    expect(after.items.map((i) => [i.x, i.width, i.height])).toEqual(before.items.map((i) => [i.x, i.width, i.height]));
  });

  test("a price that has not arrived is -- and nothing is made up", async ({ page }) => {
    await openApp(page, "/app/watchlist", seen, async (p) => {
      await p.route("**/api/market-data?asset=equity", (r) => r.fulfill({ json: {} }));
    });
    await expect(page.getByTestId("strip-price-NIFTY50")).toHaveText("--");
    await expect(page.getByTestId("strip-chg-NIFTY50")).toHaveText("--");
    await expect(page.getByTestId("strip-price-BANKNIFTY")).toHaveText("--");
  });

  test("while the market is open it says Live, and nothing says 'as of' next to a fresh price", async ({ page }) => {
    await openApp(page, "/app/watchlist", seen, withIndices);
    await expect(page.getByTestId("index-strip-status")).toHaveText("Live");
    await expect(page.getByTestId("strip-asof-NIFTY50")).toHaveCount(0);
  });
});

test.describe("the market is closed", () => {
  test.use(phone(390, 844));
  test("it says Closed; there is no 'Last close' line under an index, only a real 'as of' time when the price is an old one", async ({ page }) => {
    await openApp(page, "/app/watchlist", seen, async (p) => {
      await withIndices(p);
      await p.clock.setSystemTime(new Date("2026-11-11T21:00:00+05:30")); // a Wednesday evening
    });
    await expect(page.getByTestId("index-strip-status")).toHaveText("Closed");
    await expect(page.getByTestId("strip-price-NIFTY50")).toHaveText("25,250.00");
    await expect(page.getByTestId("strip-chg-NIFTY50")).toHaveText("+50.00 (+0.20%)");
    for (const id of ["NIFTY50", "BANKNIFTY"]) {
      const cell = page.getByTestId(`strip-item-${id}`);
      await expect(cell).not.toContainText(/last close/i);
      // whatever third line there is, it is a time that is real
      const asof = page.getByTestId(`strip-asof-${id}`);
      if (await asof.count()) await expect(asof).toHaveText(/^(as of |received )/);
    }
    expect((await page.getByTestId("index-strip").boundingBox())!.height).toBeLessThanOrEqual(48.5); // still 48px
    await page.getByTestId("index-strip-toggle").click();
    await expect(page.getByTestId("index-strip-panel")).toContainText("Market Closed");
  });
});

test.describe("the panel", () => {
  test.use(phone(390, 844));

  test("add, remove, reorder and reset; up to six; labelled 'This device'", async ({ page }) => {
    await openApp(page, "/app/watchlist", seen, withIndices);
    await page.getByTestId("index-strip-toggle").click();
    const panel = page.getByTestId("index-strip-panel");
    await expect(panel).toBeVisible();
    await expect(page.getByTestId("index-strip-device")).toHaveText("This device");
    await expect(page.getByTestId("index-strip-count")).toContainText("2 of 6");
    // the panel clears the tab bar
    expect((await panel.boundingBox())!.y + (await panel.boundingBox())!.height).toBeLessThanOrEqual((await page.getByTestId("bottom-nav").boundingBox())!.y);
    // add
    await page.getByTestId("strip-search-input").fill("sb");
    await page.getByTestId("strip-result-SBIN").click();
    await expect(page.getByTestId("strip-item-SBIN")).toBeVisible();
    await expect(page.getByTestId("strip-price-SBIN")).toHaveText("--"); // no quote has come for it: nothing is shown as a price
    await expect(page.getByTestId("index-strip-count")).toContainText("3 of 6");
    // a symbol that is there is not added twice
    await page.getByTestId("strip-search-input").fill("sb");
    await expect(page.getByTestId("strip-result-SBIN")).toBeDisabled();
    // reorder: SBIN to the front
    await page.getByTestId("strip-up-SBIN").click();
    await page.getByTestId("strip-up-SBIN").click();
    await expect(page.getByTestId("index-strip-edit").locator("li").first()).toHaveAttribute("data-testid", "strip-edit-SBIN");
    await expect(page.getByTestId("index-strip-list").locator("li").first()).toHaveAttribute("data-testid", "strip-item-SBIN");
    await expect(page.getByTestId("strip-up-SBIN")).toBeDisabled();
    // remove
    await page.getByTestId("strip-remove-BANKNIFTY").click();
    await expect(page.getByTestId("strip-item-BANKNIFTY")).toHaveCount(0);
    // fill to six, then the seventh is refused
    for (const s of ["ITC", "INFY", "TCS", "HDFCBANK"]) {
      await page.getByTestId("strip-search-input").fill(s.toLowerCase());
      await page.getByTestId(`strip-result-${s}`).click();
    }
    await expect(page.getByTestId("index-strip-count")).toContainText("6 of 6");
    await expect(page.getByTestId("strip-search-input")).toBeDisabled();
    // every item is still readable: the strip scrolls sideways inside itself, the page does not
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // reset
    await page.getByTestId("index-strip-reset").click();
    await expect(page.getByTestId("index-strip-count")).toContainText("2 of 6");
    await expect(page.getByTestId("index-strip-list").locator("li")).toHaveCount(2);
    await expect(page.getByTestId("strip-item-NIFTY50")).toBeVisible();
    await expect(page.getByTestId("strip-item-BANKNIFTY")).toBeVisible();
  });

  test("the choice is kept on this device (through a reload), is not in the account, and another device starts with the defaults", async ({ page, browser }) => {
    const { puts } = await openApp(page, "/app/watchlist", seen, withIndices);
    await page.getByTestId("index-strip-toggle").click();
    await page.getByTestId("strip-search-input").fill("sb");
    await page.getByTestId("strip-result-SBIN").click();
    await page.getByTestId("strip-remove-BANKNIFTY").click();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("zestoxx:index-strip:v1")!))).toEqual(["NIFTY50", "SBIN"]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("app-content").waitFor();
    await expect(page.getByTestId("strip-item-SBIN")).toBeVisible();
    await expect(page.getByTestId("strip-item-BANKNIFTY")).toHaveCount(0);
    // another page of the same device has no strip at all
    await gotoHydrated(page, "/app/portfolio");
    await expect(page.getByTestId("index-strip")).toHaveCount(0);
    await gotoHydrated(page, "/app/watchlist");
    await expect(page.getByTestId("strip-item-SBIN")).toBeVisible();
    // nothing about it was sent to the account
    expect(JSON.stringify(puts)).not.toMatch(/SBIN|index-strip|strip/i);
    // a second browser (another device) has its own: the defaults
    const other = await browser.newContext({ ...phone(390, 844) });
    const p2 = await other.newPage();
    await openApp(p2, "/app/watchlist", seen, withIndices);
    await expect(p2.getByTestId("strip-item-BANKNIFTY")).toBeVisible();
    await expect(p2.getByTestId("strip-item-SBIN")).toHaveCount(0);
    await other.close();
  });

  test("a stored list that has been edited by hand or is broken never breaks the page", async ({ page }) => {
    await openApp(page, "/app/watchlist", seen, async (p) => {
      await withIndices(p);
      await p.addInitScript(() => localStorage.setItem("zestoxx:index-strip:v1", JSON.stringify(["NIFTY50", "NIFTY50", 7, "<b>x</b>", "SBIN"])));
    });
    await expect(page.getByTestId("index-strip-list").locator("li")).toHaveCount(2);
    await expect(page.getByTestId("strip-item-SBIN")).toBeVisible();
  });
});

test.describe("no requests of its own for prices", () => {
  test.use(phone(390, 844));

  test("with the defaults it asks for nothing the app does not already ask for; a symbol added to it is priced through the watchlist's shared read, at the same pace", async ({ page }) => {
    const calls: string[] = [];
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (u.pathname.startsWith("/api/")) calls.push(u.pathname + (u.searchParams.get("symbols") ? `?symbols=${u.searchParams.get("symbols")}` : ""));
    });
    await openApp(page, "/app/watchlist", seen, withIndices);
    await page.clock.runFor(9000); // three ticks of the 3 s poll
    await page.waitForTimeout(300);
    expect(calls.filter((c) => c.startsWith("/api/watchlist")), "the defaults are priced by the app's own feed: no watchlist request").toEqual([]);
    expect(calls.some((c) => /upstox/i.test(c))).toBe(false);
    const paths = new Set(calls.map((c) => c.split("?")[0]));
    // add RELAXO: it is read through /api/watchlist, the same endpoint the Watchlist uses
    await page.getByTestId("index-strip-toggle").click();
    await page.getByTestId("strip-search-input").fill("rela");
    const mark = calls.length;
    await page.getByTestId("strip-result-RELAXO").click();
    await page.clock.runFor(9000);
    await page.waitForTimeout(300);
    const after = calls.slice(mark);
    const watch = after.filter((c) => c.startsWith("/api/watchlist?symbols=RELAXO"));
    expect(watch.length, "polled at the app's 3 s pace, not faster").toBeLessThanOrEqual(4);
    expect(watch.length).toBeGreaterThanOrEqual(1);
    for (const c of after) expect(["/api/watchlist", "/api/watchlist-search", ...paths], `a new kind of request: ${c}`).toContain(c.split("?")[0]);
  });
});

test.describe("colour looks", () => {
  test.use(phone(360, 800));
  for (const look of ["light", "dark", "colour-blind"] as const) {
    test(`the strip reads in the ${look} look: text, sign and arrow are all there, and nothing overflows at 360px`, async ({ page }) => {
      await openApp(page, "/app/watchlist", seen, async (p) => {
        await withIndices(p);
        await p.addInitScript((l) => localStorage.setItem("zestoxx:theme:v1", JSON.stringify(l === "dark" ? { mode: "dark" } : l === "colour-blind" ? { mode: "light", cb: true } : { mode: "light" })), look);
      });
      await expect(page.locator("html")).toHaveAttribute("data-theme", look === "dark" ? "dark" : "light");
      if (look === "colour-blind") await expect(page.locator("html")).toHaveAttribute("data-cb", "1");
      await expect(page.getByTestId("strip-chg-BANKNIFTY")).toHaveText("-135.00 (-0.25%)");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const items = await page.getByTestId("index-strip-list").locator("li").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
      expect(items.length).toBe(2);
    });
  }
});

/**
 * The change line ("-135.00 (-0.25%)", a sign, an arrow, points and per cent) is one line in every cell, however many indices the strip holds and however long the
 * number: every cell is the same width and never narrower than 9.75rem, which holds a change line of up to 17 characters ("-2750.00 (-9.82%)") beside its arrow, so a price that ticks moves nothing, and a strip that is wider than the screen scrolls inside itself.
 */
test.describe("the change line never wraps", () => {
  for (const [w, h] of [[360, 800], [390, 844]] as const) {
    test(`four indices with long moves at ${w}px: every change line is one line, the strip stays 48px tall and the page does not scroll sideways`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await openApp(page, "/app/watchlist", seen, async (p) => {
        await p.route("**/api/market-data?asset=equity", (r) =>
          r.fulfill({ json: { RELIANCE: { price: 1500, prevClose: 1490 }, TCS: { price: 4200, prevClose: 4100 }, NIFTY50: { price: 25250, prevClose: 28000 }, BANKNIFTY: { price: 54000, prevClose: 54135 }, SENSEX: { price: 82000, prevClose: 73000 } } })
        );
        await p.route("**/api/watchlist-search**", (r) => r.fulfill({ json: { results: search } }));
        await stripWith(["NIFTY50", "BANKNIFTY", "SENSEX", "SBIN"])(p); // (addInitScript is queued, so the page below sees it)
      });
      const list = page.getByTestId("index-strip-list");
      await expect(list.locator("li")).toHaveCount(4);
      await expect(page.getByTestId("strip-chg-NIFTY50")).toHaveText("-2750.00 (-9.82%)");
      await expect(page.getByTestId("strip-chg-BANKNIFTY")).toHaveText("-135.00 (-0.25%)");
      const lines = await list.locator('[data-testid^="strip-chg-"]').evaluateAll((els) =>
        els.map((e) => {
          const r = document.createRange();
          r.selectNodeContents(e);
          const rects = [...r.getClientRects()].filter((q) => q.width > 0);
          const tops = new Set(rects.map((q) => Math.round(q.top / 4)));
          return { id: (e as HTMLElement).dataset.testid, lineTops: tops.size, h: e.getBoundingClientRect().height, textW: Math.max(...rects.map((q) => q.right)) - Math.min(...rects.map((q) => q.left)), boxW: e.getBoundingClientRect().width };
        })
      );
      expect(lines.length).toBeGreaterThanOrEqual(3);
      for (const l of lines) {
        expect(l.lineTops, `${l.id} is on one line`).toBe(1);
        expect(l.h, `${l.id} is one line tall`).toBeLessThanOrEqual(16);
        expect(l.textW, `${l.id}: its text fits in its box`).toBeLessThanOrEqual(l.boxW + 0.5);
      }
      expect((await page.getByTestId("index-strip").boundingBox())!.height).toBeLessThanOrEqual(48.5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }
});

/**
 * Tapping a cell of the strip opens that symbol's chart: the page the watchlist sheet's View chart opens, with Back returning to where you were. The whole
 * cell is the target (44 px tall at least, named "Open <name> chart", Enter and Space work). While the panel is open, a tap does not navigate.
 */
const themeInit = (look: "light" | "dark" | "colour-blind") => (p: Page) =>
  p.addInitScript((l) => localStorage.setItem("zestoxx:theme:v1", JSON.stringify(l === "dark" ? { mode: "dark" } : l === "colour-blind" ? { mode: "light", cb: true } : { mode: "light" })), look);
const stripWith = (list: string[]) => (p: Page) => p.addInitScript((l) => localStorage.setItem("zestoxx:index-strip:v1", JSON.stringify(l)), list);

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`a tap on a cell opens its chart, at ${w}px`, () => {
    test.use(phone(w, h));
    for (const look of ["light", "dark", "colour-blind"] as const) {
      test(`${look}: the cell is one 44px-tall button named "Open … chart"; Enter and Space open the chart and Back returns`, async ({ page }, testInfo) => {
        await openApp(page, "/app/watchlist", seen, async (p) => {
          await withIndices(p);
          await themeInit(look)(p);
          await stripWith(["NIFTY50", "BANKNIFTY", "IDX NIFTY IT"])(p);
        });
        for (const [id, name] of [["NIFTY50", "Nifty 50"], ["BANKNIFTY", "Bank Nifty"], ["IDX NIFTY IT", "NIFTY IT"]] as const) {
          const cell = page.getByTestId(`strip-item-${id}`);
          await expect(cell).toBeVisible();
          const btn = page.getByRole("button", { name: new RegExp(`^Open ${name} chart\\. ${name}`) });
          await expect(btn).toHaveCount(1);
          await expect(btn).toHaveAttribute("data-testid", `strip-open-${id}`);
          // the whole cell: the button fills the list item, and is at least 44px tall
          const [c, b] = [(await cell.boundingBox())!, (await btn.boundingBox())!];
          expect(b.height).toBeGreaterThanOrEqual(44);
          expect(Math.abs(b.width - c.width)).toBeLessThanOrEqual(1.5);
          expect(Math.abs(b.height - c.height)).toBeLessThanOrEqual(1.5);
          // the figures are still the cell's text
          await expect(btn).toContainText(name);
        }
        await page.screenshot({ path: testInfo.outputPath(`strip-${look}-${w}.png`) });
        // a tap on the Nifty 50 cell: the chart page, and Back returns to the watchlist
        await page.getByTestId("strip-open-NIFTY50").click();
        await expect(page).toHaveURL(/\/app\/trade\/NIFTY50$/);
        await expect(page.getByTestId("trade-screen")).toBeVisible();
        await page.getByTestId("trade-back").click();
        await expect(page).toHaveURL(/\/app\/watchlist$/);
        // the keyboard: Enter on Bank Nifty
        await page.getByTestId("strip-open-BANKNIFTY").focus();
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(/\/app\/trade\/BANKNIFTY$/);
        await expect(page.getByTestId("trade-screen")).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(/\/app\/watchlist$/);
        // Space on an index that is not one of the app's own two (its id has spaces in it)
        await page.getByTestId("strip-open-IDX NIFTY IT").focus();
        await page.keyboard.press("Space");
        await expect(page).toHaveURL(/\/app\/trade\/IDX%20NIFTY%20IT$/);
        await expect(page.getByTestId("trade-screen")).toBeVisible();
        await page.getByTestId("trade-back").click();
        await expect(page).toHaveURL(/\/app\/watchlist$/);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      });
    }
  });
}

test.describe("a tap on a cell and the panel", () => {
  test.use(phone(390, 844));

  test("while the panel is open (adding, removing, reordering) a tap on a cell does not navigate; the panel keeps working; closed again, the tap opens the chart", async ({ page }) => {
    await openApp(page, "/app/watchlist", seen, withIndices);
    await page.getByTestId("index-strip-toggle").click();
    await expect(page.getByTestId("index-strip-panel")).toBeVisible();
    const cell = page.getByTestId("strip-open-NIFTY50");
    await expect(cell).toBeDisabled();
    await cell.dispatchEvent("click"); // (a real tap on a disabled button does nothing; the event is sent so that a missing guard would show)
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/\/app\/watchlist$/);
    // the panel still edits: add, move, remove
    await page.getByTestId("strip-search-input").fill("sb");
    await page.getByTestId("strip-result-SBIN").click();
    await expect(page.getByTestId("strip-item-SBIN")).toBeVisible();
    await page.getByTestId("strip-up-SBIN").click();
    await page.getByTestId("strip-remove-BANKNIFTY").click();
    await expect(page.getByTestId("strip-item-BANKNIFTY")).toHaveCount(0);
    await page.getByTestId("strip-open-SBIN").dispatchEvent("click");
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/\/app\/watchlist$/);
    // closed: a tap opens the chart
    await page.getByTestId("index-strip-toggle").click();
    await expect(page.getByTestId("index-strip-panel")).toHaveCount(0);
    await expect(page.getByTestId("strip-open-NIFTY50")).toBeEnabled();
    await page.getByTestId("strip-open-NIFTY50").click();
    await expect(page).toHaveURL(/\/app\/trade\/NIFTY50$/);
  });

  test("the chart a cell opens is the one the watchlist opens for that index, and Back returns to the page you were on (not always the watchlist)", async ({ page }) => {
    await openApp(page, "/app/watchlist", account({ watchlist: ["NIFTY50", "RELIANCE"] }), withIndices);
    await page.getByTestId("wl-open-NIFTY50").click();
    await page.getByTestId("sheet-chart").click();
    await expect(page).toHaveURL(/\/app\/trade\/NIFTY50$/);
    const fromWatchlist = new URL(page.url()).pathname;
    await expect(page.getByTestId("trade-screen")).toBeVisible();
    await page.getByTestId("trade-back").click();
    await expect(page).toHaveURL(/\/app\/watchlist$/);
    // from the strip, on the Watchlist and then on the Account page
    await page.getByTestId("strip-open-NIFTY50").click();
    await expect(page).toHaveURL(/\/app\/trade\/NIFTY50$/);
    expect(new URL(page.url()).pathname).toBe(fromWatchlist);
    await expect(page.getByTestId("trade-screen")).toBeVisible();
    await page.getByTestId("trade-back").click();
    await expect(page).toHaveURL(/\/app\/watchlist$/);
    await page.getByTestId("strip-open-BANKNIFTY").click();
    await expect(page).toHaveURL(/\/app\/trade\/BANKNIFTY$/);
    await expect(page.getByTestId("trade-screen")).toBeVisible();
    await page.getByTestId("trade-back").click();
    await expect(page).toHaveURL(/\/app\/watchlist$/);
  });
});
