import { test, expect, type Page } from "@playwright/test";
import { PRIMARY_LIST } from "../lib/watchlists";
import { account, openApp, phone } from "./action-helpers";

/**
 * The Watchlist's swipe between lists, from anywhere on the page under the search box and the tabs, with the whole area following the finger. At 360 and 390 px, in
 * the light, dark and colour-blind looks:
 *  - a swipe on a row, on the empty space under a short list, and on the header of the list (the Edit row) changes the list; the area follows the finger with transform
 *    only, the tab of the list the finger is carrying the page to lights before the finger lets go, and the area settles on the next list (or springs back);
 *  - the first and the last list do not wrap (the area gives a little and springs back); a mostly vertical drag, a short one, a touch that starts within 24 px of the
 *    screen's edge, a second finger, the tab strip, editing and one list alone do nothing; a drag up or down still scrolls the page; a tap on a row still opens its sheet;
 *  - the swipe area reaches the bottom bar, and it keeps pinch zoom.
 * The mocked clock is Wed 11 Nov 2026, 13:50 IST. Screenshots go to test-results/ only.
 */
const look = (l: "light" | "dark" | "colour-blind") => async (p: Page): Promise<void> => {
  await p.addInitScript((x) => localStorage.setItem("zestoxx:theme:v1", JSON.stringify(x === "dark" ? { v: 1, mode: "dark" } : x === "colour-blind" ? { v: 1, mode: "light", cb: true, colourBlind: true } : { v: 1, mode: "light" })), l);
};
const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;

/** three lists: My Watchlist (RELIANCE, TCS), Banks (TCS), IT (RELIANCE): the last two are short, with room under them */
const three = () => account({ lists: [{ name: "Banks", symbols: ["TCS"] }, { name: "IT", symbols: ["RELIANCE"] }] });

const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!;
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth);
const selected = (page: Page) => page.locator('[role="tab"][aria-selected="true"]').innerText();
const rows = (page: Page) => page.locator('[data-testid^="wl-row-"]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid!.replace("wl-row-", "")));
/** how far the swipe area is moved sideways now, in px (0 when it is at rest) */
const shift = (page: Page) =>
  page.getByTestId("wl-pager-mover").evaluate((e) => {
    const t = getComputedStyle(e).transform;
    return t === "none" ? 0 : new DOMMatrix(t).m41;
  });
const lit = (page: Page, name: string) => expect(page.getByTestId(`wl-tab-${name}`)).toHaveClass(/(^|\s)bg-primary(\s|$)/);

/** a finger through Chrome's own touch input, that can be held down to look at the page mid-drag */
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", pts: { x: number; y: number; id: number }[] = []) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts });
  let at = { x: 0, y: 0 };
  return {
    down: async (x: number, y: number) => ((at = { x, y }), send("touchStart", [{ x, y, id: 1 }])),
    to: async (x: number, y: number, steps = 8) => {
      const from = at;
      for (let i = 1; i <= steps; i++) await send("touchMove", [{ x: from.x + ((x - from.x) * i) / steps, y: from.y + ((y - from.y) * i) / steps, id: 1 }]);
      at = { x, y };
    },
    second: async (x: number, y: number) => send("touchStart", [{ ...at, id: 1 }, { x, y, id: 2 }]),
    up: async () => send("touchEnd"),
    done: () => cdp.detach(),
  };
}
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 8) {
  const f = await finger(page);
  await f.down(from.x, from.y);
  await f.to(to.x, to.y, steps);
  await f.up();
  await f.done();
  await page.waitForTimeout(500); // (the area slides off and the next list slides in: about 0.35 s)
}

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`page swipe: ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("a swipe on a row, on the empty space under a short list, and on the list's header changes the list; the area follows the finger and the tab lights first", async ({ page }, testInfo) => {
        await openApp(page, "/app/watchlist", three(), look(l));
        expect(await selected(page)).toBe(PRIMARY_LIST);
        // on a row (the first list's RELIANCE row): held half way, the area is where the finger is, and Banks is lit before the finger lets go
        const row = await box(page, "wl-open-RELIANCE");
        const f = await finger(page);
        await f.down(row.x + row.width / 2 + 80, row.y + row.height / 2);
        await f.to(row.x + row.width / 2 - 20, row.y + row.height / 2, 6); // 100 px left
        await expect.poll(async () => Math.abs((await shift(page)) + 100), { message: "the area is where the finger is" }).toBeLessThanOrEqual(3);
        await lit(page, "Banks");
        expect(await selected(page), "the list itself changes when the finger lets go").toBe(PRIMARY_LIST);
        await page.screenshot({ path: testInfo.outputPath(`1-following-${l}-${w}.png`) });
        // back under the threshold: the tab lights again for the list that is open
        await f.to(row.x + row.width / 2 + 40, row.y + row.height / 2, 4);
        await lit(page, PRIMARY_LIST);
        await f.to(row.x + row.width / 2 - 20, row.y + row.height / 2, 4);
        await f.up();
        await f.done();
        await page.waitForTimeout(500);
        expect(await selected(page)).toBe("Banks");
        expect(await rows(page)).toEqual(["TCS"]);
        expect(await shift(page)).toBe(0);
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`2-banks-${l}-${w}.png`) });
        // on the empty space under the short list, low on the page, just above the bottom bar
        const pager = await box(page, "wl-pager");
        const navTop = (await box(page, "bottom-nav")).y;
        const empty = { x: w / 2 + 60, y: navTop - 40 };
        expect(pager.y + pager.height).toBeGreaterThanOrEqual(navTop);
        expect((await box(page, "wl-row-TCS")).y + (await box(page, "wl-row-TCS")).height, "there is empty space under the list").toBeLessThan(empty.y - 80);
        await drag(page, empty, { x: empty.x - 170, y: empty.y + 4 });
        expect(await selected(page)).toBe("IT");
        expect(await rows(page)).toEqual(["RELIANCE"]);
        // on the list's header: the row with Edit, on its empty left side; right swipe goes back
        const head = await box(page, "wl-controls");
        await drag(page, { x: head.x + 50, y: head.y + head.height / 2 }, { x: head.x + 50 + 160, y: head.y + head.height / 2 });
        expect(await selected(page)).toBe("Banks");
        await drag(page, { x: head.x + 50, y: head.y + head.height / 2 }, { x: head.x + 50 + 160, y: head.y + head.height / 2 });
        expect(await selected(page)).toBe(PRIMARY_LIST);
        expect(await noSideways(page)).toBe(true);
        await expect(page.getByTestId("wl-tab-" + PRIMARY_LIST)).toHaveAttribute("aria-selected", "true");
        await page.screenshot({ path: testInfo.outputPath(`3-back-${l}-${w}.png`) });
      });

      test("the swipe area reaches the bottom bar and keeps pinch zoom; the first and the last list do not wrap, they give a little and spring back", async ({ page }) => {
        await openApp(page, "/app/watchlist", three(), look(l));
        await expect.poll(async () => { const b = await box(page, "wl-pager"); return b.y + b.height; }).toBeGreaterThanOrEqual((await box(page, "bottom-nav")).y - 1);
        const [pager, nav] = await Promise.all([box(page, "wl-pager"), box(page, "bottom-nav")]);
        expect(pager.y + pager.height, "the area reaches the bottom bar").toBeGreaterThanOrEqual(nav.y - 1);
        expect(await page.getByTestId("app-content").evaluate((e) => e.scrollHeight - e.clientHeight), "and a short list still does not make the page scroll").toBeLessThanOrEqual(1);
        const ta = await page.getByTestId("wl-pager").evaluate((e) => getComputedStyle(e).touchAction);
        expect(ta).toContain("pan-y");
        expect(ta).toContain("pinch-zoom");
        expect(ta).not.toContain("pan-x");
        // the first list: a swipe to the right has no list to go to; the area gives a little (a quarter of the finger) and returns
        const row = await box(page, "wl-open-RELIANCE");
        const f = await finger(page);
        await f.down(row.x + 60, row.y + row.height / 2);
        await f.to(row.x + 60 + 120, row.y + row.height / 2, 6);
        await expect.poll(() => shift(page), { message: "the area gives a quarter of the finger" }).toBeGreaterThan(20);
        expect(await shift(page)).toBeLessThan(45);
        await expect(page.getByTestId(`wl-tab-${PRIMARY_LIST}`)).toHaveClass(/(^|\s)bg-primary(\s|$)/);
        await f.up();
        await f.done();
        await page.waitForTimeout(400);
        expect(await shift(page)).toBe(0);
        expect(await selected(page)).toBe(PRIMARY_LIST);
        // the last list (IT): a swipe to the left stays on it
        await drag(page, { x: row.x + 300, y: row.y + 20 }, { x: row.x + 130, y: row.y + 20 });
        await drag(page, { x: row.x + 300, y: row.y + 20 }, { x: row.x + 130, y: row.y + 20 });
        expect(await selected(page)).toBe("IT");
        await drag(page, { x: row.x + 300, y: row.y + 20 }, { x: row.x + 130, y: row.y + 20 });
        expect(await selected(page)).toBe("IT");
        expect(await shift(page)).toBe(0);
        expect(await noSideways(page)).toBe(true);
      });

      test("it does nothing from the tab strip or the search, within 24 px of the screen's edge, for a short or mostly vertical drag, with a second finger, while editing, or with one list", async ({ page }) => {
        await openApp(page, "/app/watchlist", three(), look(l));
        const row = await box(page, "wl-open-RELIANCE");
        const y = row.y + row.height / 2;
        const tabs = await box(page, "wl-tabs");
        await drag(page, { x: tabs.x + 150, y: tabs.y + tabs.height / 2 }, { x: tabs.x + 20, y: tabs.y + tabs.height / 2 });
        const search = await box(page, "wl-search");
        await drag(page, { x: search.x + 200, y: search.y + search.height / 2 }, { x: search.x + 40, y: search.y + search.height / 2 });
        expect(await selected(page), "tabs and search").toBe(PRIMARY_LIST);
        // the browser's own back gesture lives in the edge: a touch down within 24 px of either side is not ours
        await drag(page, { x: 10, y }, { x: 10 + 200, y });
        await drag(page, { x: w - 10, y }, { x: w - 10 - 200, y });
        expect(await selected(page), "the edges").toBe(PRIMARY_LIST);
        expect(await shift(page)).toBe(0);
        // short, and mostly vertical
        await drag(page, { x: w / 2 + 25, y }, { x: w / 2 - 25, y });
        await drag(page, { x: w / 2 + 40, y: y - 20 }, { x: w / 2 - 70, y: y + 120 });
        expect(await selected(page), "short and vertical").toBe(PRIMARY_LIST);
        // a second finger (a pinch) lets go of the swipe: nothing moves, nothing changes
        const f = await finger(page);
        await f.down(w / 2 + 80, y);
        await f.to(w / 2 + 10, y, 4);
        await f.second(40, y + 100);
        await f.to(w / 2 - 120, y, 4);
        await f.up();
        await f.done();
        await page.waitForTimeout(400);
        expect(await selected(page), "a second finger").toBe(PRIMARY_LIST);
        expect(await shift(page)).toBe(0);
        // editing: the rows have their own buttons
        await page.getByTestId("wl-edit").click();
        await drag(page, { x: w / 2 + 80, y }, { x: w / 2 - 110, y });
        expect(await selected(page), "editing").toBe(PRIMARY_LIST);
        await page.getByTestId("wl-edit").click();
        // with only one list a swipe has nowhere to go
        await openApp(page, "/app/watchlist", account(), look(l));
        const r1 = await box(page, "wl-open-RELIANCE");
        await drag(page, { x: r1.x + 300, y: r1.y + 20 }, { x: r1.x + 130, y: r1.y + 20 });
        expect(await selected(page)).toBe(PRIMARY_LIST);
        expect(await shift(page)).toBe(0);
      });

      test("a tap on a row still opens its sheet, also after a swipe", async ({ page }) => {
        await openApp(page, "/app/watchlist", three(), look(l));
        await page.getByTestId("wl-open-RELIANCE").tap();
        await expect(page.getByTestId("symbol-sheet")).toBeVisible();
        await page.getByTestId("symbol-sheet").getByTestId("sheet-close").tap();
        await expect(page.getByTestId("symbol-sheet")).toHaveCount(0);
        // a swipe to Banks and back, then a tap on its row
        const row = await box(page, "wl-open-RELIANCE");
        await drag(page, { x: row.x + 300, y: row.y + 20 }, { x: row.x + 130, y: row.y + 20 });
        expect(await selected(page)).toBe("Banks");
        await page.getByTestId("wl-open-TCS").click(); // (Playwright's own touch tap is confused by a CDP finger that was just lifted; a click is the same press and release)
        await expect(page.getByTestId("symbol-sheet")).toBeVisible();
      });

      test("a drag up or down still scrolls the page, including from the empty space and the header; the page does not scroll sideways", async ({ page }) => {
        const syms = ["RELIANCE", "TCS", "SBIN", "ITC", "INFY", "HDFCBANK", "ICICIBANK", "LT", "AXISBANK", "KOTAKBANK", "BHARTIARTL", "MARUTI", "SUNPHARMA", "TITAN", "WIPRO", "ONGC"];
        await openApp(page, "/app/watchlist", account({ watchlist: syms, lists: [{ name: "Banks", symbols: ["TCS"] }] }), look(l));
        const scrolled = () => page.getByTestId("app-content").evaluate((e) => e.scrollTop);
        expect(await scrolled()).toBe(0);
        // from a row, a slightly slanted drag up
        await drag(page, { x: w / 2, y: h - 160 }, { x: w / 2 + 10, y: 160 }, 12);
        const a = await scrolled();
        expect(a).toBeGreaterThan(40);
        expect(await selected(page)).toBe(PRIMARY_LIST);
        // from the header row (scrolled to the top first), up
        await page.getByTestId("app-content").evaluate((e) => (e.scrollTop = 0));
        const head = await box(page, "wl-controls");
        await drag(page, { x: head.x + 50, y: head.y + head.height / 2 }, { x: head.x + 60, y: head.y - 10 }, 6); // (a small drag up from the header)
        expect(await selected(page)).toBe(PRIMARY_LIST);
        // on the short list's empty space, a drag up does not change the list (the page has nothing to scroll there)
        await page.getByTestId(`wl-tab-Banks`).tap();
        const navTop = (await box(page, "bottom-nav")).y;
        await drag(page, { x: w / 2, y: navTop - 30 }, { x: w / 2 + 6, y: navTop - 160 }, 8);
        expect(await selected(page)).toBe("Banks");
        expect(await noSideways(page)).toBe(true);
        expect(await shift(page)).toBe(0);
      });

      test("reduced motion: the list changes at once, and nothing follows the finger", async ({ page }) => {
        await openApp(page, "/app/watchlist", three(), look(l));
        await page.emulateMedia({ reducedMotion: "reduce" });
        const row = await box(page, "wl-open-RELIANCE");
        const f = await finger(page);
        await f.down(row.x + row.width / 2 + 80, row.y + row.height / 2);
        await f.to(row.x + row.width / 2 - 40, row.y + row.height / 2, 6);
        expect(await shift(page), "nothing follows the finger").toBe(0);
        await f.up();
        await f.done();
        await expect.poll(() => selected(page), { timeout: 1500 }).toBe("Banks");
        expect(await shift(page)).toBe(0);
      });
    });
  }
}
