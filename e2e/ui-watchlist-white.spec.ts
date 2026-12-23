import { test, expect, type Page } from "@playwright/test";
import { PRIMARY_LIST } from "../lib/watchlists";
import { account, openApp, phone } from "./action-helpers";

/**
 * The Watchlist page and the light look, at 360 and 390 px in the light, dark and colour-blind looks:
 *  - the page runs, top to bottom: header, index strip, SEARCH BAR (with the list's n/250), list tabs (a strip that scrolls sideways, New list at its end), rows;
 *    a row is symbol and price on line one, exchange and change with its per cent on line two; no "Last close" under an index;
 *  - the light look is plain white: the page, the search box, the chips and the status area have no warm tint, and the dark look is as it was;
 *  - with two or more lists a swipe sideways on the rows goes to the next or the previous list (a short slide, none for reduced motion), and it breaks neither
 *    the page's vertical scroll, the tab strip's own scroll, a tap on a row, edit mode nor the no-sideways-scroll rule.
 * The mocked clock is Wed 11 Nov 2026, 13:50 IST (the market is open). Screenshots go to test-results/ only.
 */
const look = (l: "light" | "dark" | "colour-blind") => async (p: Page): Promise<void> => {
  await p.addInitScript((x) => localStorage.setItem("zestoxx:theme:v1", JSON.stringify(x === "dark" ? { v: 1, mode: "dark" } : x === "colour-blind" ? { v: 1, mode: "light", cb: true, colourBlind: true } : { v: 1, mode: "light" })), l);
};

const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;

/** a watchlist of RELIANCE and TCS, and seven more lists to make the tab strip longer than the screen */
const MANY = ["Banks", "IT", "Pharma", "Metals", "Energy", "Autos", "FMCG"];
const many = () => account({ lists: MANY.map((name, i) => ({ name, symbols: [i % 2 ? "RELIANCE" : "TCS"] })) });
/** three lists with different rows: My Watchlist (RELIANCE, TCS), Banks (TCS), IT (RELIANCE) */
const three = () => account({ lists: [{ name: "Banks", symbols: ["TCS"] }, { name: "IT", symbols: ["RELIANCE"] }] });

const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!;
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth);
const selected = (page: Page) => page.locator('[role="tab"][aria-selected="true"]').innerText();
const rows = (page: Page) => page.locator('[data-testid^="wl-row-"]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid!.replace("wl-row-", "")));

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("top to bottom: header, index strip, search bar with n/250, list tabs with New list at the end, rows of two lines each", async ({ page }, testInfo) => {
        await openApp(page, "/app/watchlist", many(), look(l));
        const [top, strip, search, tabs, first] = await Promise.all([box(page, "top-bar"), box(page, "index-strip"), box(page, "wl-search"), box(page, "wl-tabs"), box(page, "wl-row-RELIANCE")]);
        expect(top.y + top.height).toBeLessThanOrEqual(strip.y + 0.5);
        expect(strip.y + strip.height).toBeLessThanOrEqual(search.y + 0.5);
        expect(search.y + search.height).toBeLessThanOrEqual(tabs.y + 0.5);
        expect(tabs.y + tabs.height).toBeLessThanOrEqual(first.y + 0.5);
        // the index strip carries no "Last close" wording; price, change and per cent stay
        await expect(page.getByTestId("index-strip")).not.toContainText(/last close/i);
        await expect(page.getByTestId("strip-price-NIFTY50")).toHaveText(/\d/);
        await expect(page.getByTestId("strip-chg-NIFTY50")).toHaveText(/%\)$/);
        // the count against the list's limit is in the search bar
        const count = page.getByTestId("wl-count");
        await expect(count).toHaveText("2/250");
        const c = (await count.boundingBox())!;
        expect(c.x).toBeGreaterThanOrEqual(search.x);
        expect(c.x + c.width).toBeLessThanOrEqual(search.x + search.width);
        expect(c.y).toBeGreaterThanOrEqual(search.y);
        expect(c.y + c.height).toBeLessThanOrEqual(search.y + search.height);
        // the tabs scroll sideways (nine lists), and New list is the last thing in the strip
        const scroll = await page.getByTestId("wl-tabs").evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
        expect(scroll.sw).toBeGreaterThan(scroll.cw);
        await page.getByTestId("wl-tabs").evaluate((e) => (e.scrollLeft = e.scrollWidth));
        const [last, nl] = await Promise.all([box(page, `wl-tab-${MANY[MANY.length - 1]}`), box(page, "wl-new")]);
        expect(nl.x).toBeGreaterThanOrEqual(last.x + last.width - 0.5);
        expect(nl.x + nl.width).toBeLessThanOrEqual(w + 0.5);
        // a row: symbol and price on one line, exchange and change with its per cent on the next
        for (const s of ["RELIANCE", "TCS"]) {
          const row = page.getByTestId(`wl-open-${s}`);
          const [name, price, exch, chg] = await Promise.all([row.locator("span.block").first().boundingBox(), box(page, `wl-price-${s}`), box(page, `wl-exch-${s}`), box(page, `wl-chg-${s}`)]);
          expect(Math.abs(name!.y - price.y), "symbol and price share a line").toBeLessThanOrEqual(2);
          expect(Math.abs(exch.y - chg.y), "exchange and change share a line").toBeLessThanOrEqual(2);
          expect(exch.y).toBeGreaterThan(name!.y + name!.height - 2);
          expect(price.x).toBeGreaterThan(name!.x + name!.width - 1);
          expect(chg.x).toBeGreaterThan(exch.x + exch.width - 1);
          expect(Math.abs(price.x + price.width - (chg.x + chg.width))).toBeLessThanOrEqual(2); // right-aligned together
          await expect(page.getByTestId(`wl-exch-${s}`)).toHaveText("NSE");
          await expect(page.getByTestId(`wl-chg-${s}`)).toHaveText(/^[+-]\d[\d,]*\.\d\d \([+-]\d+\.\d\d%\)$/);
        }
        await expect(page.getByTestId("wl-chg-RELIANCE")).toHaveText("+10.00 (+0.67%)"); // 1500 against a previous close of 1490
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`watchlist-${l}-${w}.png`) });
      });
    });
  }
}

/** every element in these parts of the page whose own background is neither clear, white, a neutral grey, nor a saturated colour: a pale tint with a warm cast */
const tintedSurfaces = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const sel of ['[data-testid="top-bar"]', '[data-testid="index-strip"]', '[data-testid="app-content"]', '[data-testid="bottom-nav"]']) {
      const root = document.querySelector(sel);
      if (!root) continue;
      for (const el of [root, ...Array.from(root.querySelectorAll("*"))]) {
        const bg = getComputedStyle(el).backgroundColor;
        const m = /rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)(?:[, /]+([\d.]+))?\)/.exec(bg);
        if (!m) continue;
        const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
        const a = m[4] === undefined ? 1 : Number(m[4]);
        if (a < 0.05) continue;
        const spread = Math.max(r, g, b) - Math.min(r, g, b);
        if (Math.min(r, g, b) >= 200 && spread > 6 && spread <= 40) out.push(`${sel} ${el.tagName.toLowerCase()}[${(el as HTMLElement).dataset.testid ?? el.className.toString().slice(0, 40)}] ${bg}`);
      }
    }
    return out;
  });

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`white: ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("the light look is plain white with no warm tint anywhere on the page; the dark look is as it was; cards keep a thin border", async ({ page }, testInfo) => {
        await openApp(page, "/app/watchlist", account(), look(l));
        const css = (id: string, prop: string) => page.getByTestId(id).evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), prop);
        const body = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
        if (l === "dark") {
          expect(body).toBe("rgb(30, 30, 36)");
          expect(await css("wl-search-input", "color")).not.toBe(""); // (the dark look is untouched; the tint check below is for the light looks)
        } else {
          expect(body).toBe("rgb(255, 255, 255)");
          expect(await tintedSurfaces(page)).toEqual([]);
          // the search box, an inactive list chip and the strip are white or a neutral grey, and the box and the chips keep their thin border
          const inner = page.getByTestId("wl-search").locator("div").first();
          expect(await inner.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(255, 255, 255)");
          expect(await inner.evaluate((e) => parseFloat(getComputedStyle(e).borderTopWidth))).toBeGreaterThan(0);
          expect(await page.getByTestId("index-strip").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(255, 255, 255)");
          expect(await page.getByTestId("wl-rows").evaluate((e) => parseFloat(getComputedStyle(e).borderTopWidth))).toBeGreaterThan(0);
          // the orange accent stays: the open list's tab is the brand orange with charcoal text
          const tab = page.getByTestId(`wl-tab-${PRIMARY_LIST}`);
          expect(await tab.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(255, 107, 26)");
          expect(await tab.evaluate((e) => getComputedStyle(e).color)).toBe("rgb(30, 30, 36)");
        }
        await page.screenshot({ path: testInfo.outputPath(`white-${l}-${w}.png`) });
      });
    });
  }
}

/** a finger drawn across the screen, through Chrome's own touch input: from one point to another in a few steps (a swipe's end is where the finger is lifted) */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 8) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", p?: { x: number; y: number }) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 1 }] : [] });
  await send("touchStart", from);
  for (let i = 1; i <= steps; i++) await send("touchMove", { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
  await send("touchEnd");
  await cdp.detach();
  await page.waitForTimeout(350);
}
const mid = async (page: Page, id: string) => {
  const b = await box(page, id);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width };
};

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`swipe: ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("a swipe left or right on the rows goes to the next or the previous list, with a short slide; the tabs agree; the ends do not wrap", async ({ page }, testInfo) => {
        await openApp(page, "/app/watchlist", three(), look(l));
        expect(await selected(page)).toBe(PRIMARY_LIST);
        expect(await rows(page)).toEqual(["RELIANCE", "TCS"]);
        const area = await mid(page, "wl-list-area");
        // right at the first list: nothing before it
        await drag(page, { x: area.x - 60, y: area.y }, { x: area.x + 100, y: area.y });
        expect(await selected(page)).toBe(PRIMARY_LIST);
        // left: Banks, with its slide
        await drag(page, { x: area.x + 80, y: area.y }, { x: area.x - 110, y: area.y });
        expect(await selected(page)).toBe("Banks");
        expect(await rows(page)).toEqual(["TCS"]);
        await expect(page.getByTestId("wl-tab-Banks")).toHaveAttribute("aria-selected", "true");
        await expect(page.getByTestId("wl-slide")).toHaveAttribute("data-slide", "next");
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`swipe-${l}-${w}.png`) });
        // left again: IT; and once more at the last list: stays
        await drag(page, { x: area.x + 80, y: area.y }, { x: area.x - 110, y: area.y });
        expect(await selected(page)).toBe("IT");
        expect(await rows(page)).toEqual(["RELIANCE"]);
        await drag(page, { x: area.x + 80, y: area.y }, { x: area.x - 110, y: area.y });
        expect(await selected(page)).toBe("IT");
        // right: back to Banks, with the slide from the other side
        await drag(page, { x: area.x - 90, y: area.y }, { x: area.x + 100, y: area.y });
        expect(await selected(page)).toBe("Banks");
        await expect(page.getByTestId("wl-slide")).toHaveAttribute("data-slide", "prev");
        // the tabs still do it: a tap on Watchlist
        await page.getByTestId(`wl-tab-${PRIMARY_LIST}`).click();
        expect(await selected(page)).toBe(PRIMARY_LIST);
        expect(await rows(page)).toEqual(["RELIANCE", "TCS"]);
        expect(await noSideways(page)).toBe(true);
      });

      test("it is ignored on the tab strip, for a mostly vertical drag, for a short one, while editing, and with only one list; reduced motion has no slide", async ({ page }) => {
        await openApp(page, "/app/watchlist", three(), look(l));
        const area = await mid(page, "wl-list-area");
        const tabs = await mid(page, "wl-tabs");
        // a swipe that starts on the tab strip scrolls the strip, it does not change the list
        await drag(page, { x: tabs.x + 100, y: tabs.y }, { x: tabs.x - 120, y: tabs.y });
        expect(await selected(page)).toBe(PRIMARY_LIST);
        // mostly vertical, and too short
        await drag(page, { x: area.x + 40, y: area.y - 20 }, { x: area.x - 70, y: area.y + 120 });
        expect(await selected(page)).toBe(PRIMARY_LIST);
        await drag(page, { x: area.x + 30, y: area.y }, { x: area.x - 20, y: area.y });
        expect(await selected(page)).toBe(PRIMARY_LIST);
        // editing: the rows have their own buttons, so a swipe does nothing
        await page.getByTestId("wl-edit").click();
        await drag(page, { x: area.x + 80, y: area.y }, { x: area.x - 110, y: area.y });
        expect(await selected(page)).toBe(PRIMARY_LIST);
        await expect(page.getByTestId("wl-up-TCS")).toBeVisible();
        await page.getByTestId("wl-edit").click();
        // a tap on a row still opens its sheet
        await page.getByTestId("wl-open-RELIANCE").click();
        await expect(page.getByTestId("symbol-sheet")).toBeVisible();
        await page.getByTestId("symbol-sheet").getByTestId("sheet-close").click();
        await expect(page.getByTestId("symbol-sheet")).toHaveCount(0);
        // reduced motion: the list changes, and nothing slides
        await page.emulateMedia({ reducedMotion: "reduce" });
        await drag(page, { x: area.x + 80, y: area.y }, { x: area.x - 110, y: area.y });
        expect(await selected(page)).toBe("Banks");
        expect(await page.getByTestId("wl-slide").evaluate((e) => getComputedStyle(e).animationName)).toBe("none");
      });

      test("a swipe does nothing with one list; a drag up or down still scrolls the page and the tab strip still scrolls by hand", async ({ page }) => {
        const syms = ["RELIANCE", "TCS", "SBIN", "ITC", "INFY", "HDFCBANK", "ICICIBANK", "LT", "AXISBANK", "KOTAKBANK", "BHARTIARTL", "MARUTI", "SUNPHARMA", "TITAN", "WIPRO", "ONGC"];
        await openApp(page, "/app/watchlist", account({ watchlist: syms }), look(l));
        const area = await mid(page, "wl-list-area");
        await drag(page, { x: area.x + 80, y: area.y }, { x: area.x - 110, y: area.y });
        expect(await selected(page)).toBe(PRIMARY_LIST);
        expect(await rows(page)).toEqual(syms);
        // a drag up scrolls the page's content area
        const scrolled = () => page.getByTestId("app-content").evaluate((e) => e.scrollTop);
        expect(await scrolled()).toBe(0);
        await drag(page, { x: area.x, y: h - 160 }, { x: area.x + 8, y: 160 }, 12); // a long drag up, all inside the screen
        expect(await scrolled()).toBeGreaterThan(40);
        expect(await selected(page)).toBe(PRIMARY_LIST);
        expect(await noSideways(page)).toBe(true);
      });

      test("with nine lists the tab strip scrolls by hand and a swipe on the rows still changes the list; the open list's tab comes into view", async ({ page }) => {
        await openApp(page, "/app/watchlist", many(), look(l));
        const tabs = page.getByTestId("wl-tabs");
        const x0 = await tabs.evaluate((e) => e.scrollLeft);
        const t = await mid(page, "wl-tabs");
        await drag(page, { x: t.x + 120, y: t.y }, { x: t.x - 120, y: t.y });
        expect(await tabs.evaluate((e) => e.scrollLeft)).toBeGreaterThan(x0 + 20);
        expect(await selected(page)).toBe(PRIMARY_LIST);
        // swipe the rows eight times: the last list, and its tab is in view
        const area = await mid(page, "wl-list-area");
        for (let i = 0; i < 8; i++) await drag(page, { x: area.x + 80, y: area.y }, { x: area.x - 110, y: area.y });
        expect(await selected(page)).toBe("FMCG");
        const [tab, strip] = await Promise.all([box(page, "wl-tab-FMCG"), box(page, "wl-tabs")]);
        expect(tab.x).toBeGreaterThanOrEqual(strip.x - 1);
        expect(tab.x + tab.width).toBeLessThanOrEqual(strip.x + strip.width + 1);
        expect(await noSideways(page)).toBe(true);
      });
    });
  }
}
