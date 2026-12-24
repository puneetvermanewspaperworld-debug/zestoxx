import { test, expect, type Page } from "@playwright/test";
import { account, openApp, phone } from "./action-helpers";

/**
 * The Portfolio page at 360 and 390 px in the light, dark and colour-blind looks:
 *  - one compact toolbar under the Holdings / Positions tabs: a search icon, a sort icon, and at the right "Analytics" (Holdings) or "P&L" (Positions);
 *    no Family, Group or asset-type dropdown;
 *  - a row is the Watchlist's style: name and profit and loss (rupees, then per cent), last price and the day's change, and one small labelled
 *    line ("6 @ ₹1,400.00 · Invested ₹8,400.00"); the four action buttons are in the sheet a tap on the row opens;
 *  - the Sort sheet: six choices, a tap uses one, a tap on it again turns it around (an arrow), Clear goes back; kept on this device; search stays;
 *  - Holdings > Analytics and Positions > P&L sub-views, each with a way back, and privacy mode masking them.
 * The mocked clock is Wed 11 Nov 2026, 13:50 IST; RELIANCE 1,500 (previous close 1,490), TCS 4,200 (previous close 4,100). Screenshots go to test-results/ only.
 */
const look = (l: "light" | "dark" | "colour-blind") => async (p: Page): Promise<void> => {
  await p.addInitScript((x) => localStorage.setItem("zestoxx:theme:v1", JSON.stringify(x === "dark" ? { v: 1, mode: "dark" } : x === "colour-blind" ? { v: 1, mode: "light", cb: true, colourBlind: true } : { v: 1, mode: "light" })), l);
};
const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;

const fill = (id: string, symbol: string, side: "buy" | "sell", qty: number, price: number, date: string) => ({ id, symbol, side, qty, price, mode: "market", time: "10:00:00 am", orderType: "MARKET", status: "filled", date });
/** Holdings: RELIANCE 6 @ 1,400 and TCS 5 @ 4,300 (settled); Positions: RELIANCE 4 @ 1,430 (bought today) */
const book = () =>
  account({
    holdings: { RELIANCE: { qty: 10, avgPrice: 1400 }, TCS: { qty: 5, avgPrice: 4300 } },
    orderLog: [fill("3", "RELIANCE", "buy", 4, 1430, "2026-11-11"), fill("2", "TCS", "buy", 5, 4300, "2026-11-09"), fill("1", "RELIANCE", "buy", 6, 1380, "2026-11-09")],
  });
/** the same, with 2 RELIANCE sold today at 1,520: a realised profit of 2 x (1,520 - 1,400) = 240 */
const bookWithSale = () =>
  account({
    holdings: { RELIANCE: { qty: 8, avgPrice: 1400 }, TCS: { qty: 5, avgPrice: 4300 } },
    orderLog: [fill("4", "RELIANCE", "sell", 2, 1520, "2026-11-11"), fill("3", "RELIANCE", "buy", 4, 1430, "2026-11-11"), fill("2", "TCS", "buy", 5, 4300, "2026-11-09"), fill("1", "RELIANCE", "buy", 6, 1380, "2026-11-09")],
  });

const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!;
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth);
const order = (page: Page, tab = "holdings") => page.getByTestId(`pf-rows-${tab}`).locator(":scope > li").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.testid!.replace("pf-row-", "")));
const num = (t: string) => Number(t.replace(/[^\d.−-]/g, "").replace("−", "-"));

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`portfolio: ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("one toolbar under the tabs (search, sort, Analytics at the right, no dropdowns) and rows in the Watchlist's style", async ({ page }, testInfo) => {
        await openApp(page, "/app/portfolio", book(), look(l));
        const [tab, tools, search, sort, an] = await Promise.all([box(page, "pf-tab-holdings"), box(page, "pf-toolbar"), box(page, "pf-search-toggle"), box(page, "pf-sort"), box(page, "pf-analytics-btn")]);
        expect(tools.y).toBeGreaterThanOrEqual(tab.y + tab.height - 0.5);
        expect(search.x).toBeLessThan(sort.x);
        expect(sort.x + sort.width).toBeLessThan(an.x);
        expect(an.x + an.width).toBeGreaterThan(w - 40); // at the right
        expect(an.x + an.width).toBeLessThanOrEqual(w);
        for (const b of [search, sort, an]) expect(b.height).toBeGreaterThanOrEqual(43.5);
        await expect(page.getByTestId("pf-analytics-btn")).toHaveText("Analytics");
        await expect(page.getByTestId("pf-toolbar").locator("select")).toHaveCount(0);
        await expect(page.getByTestId("phone-portfolio")).not.toContainText(/family|group|asset type/i);
        // a row: name and P&L (rupees, then per cent); LTP and the day's change; one small labelled line
        const row = page.getByTestId("pf-row-RELIANCE");
        await expect(row.getByTestId("pf-row-pnl")).toHaveText("+₹600.00");
        await expect(row.getByTestId("pf-row-pnlpct")).toHaveText("(+7.14%)");
        await expect(row.getByTestId("pf-row-ltp")).toHaveText("LTP ₹1,500.00");
        await expect(row.getByTestId("pf-row-day")).toHaveText("Day +0.67%");
        await expect(row).toContainText("6 @ ₹1,400.00 · Invested ₹8,400.00");
        const r = (await row.boundingBox())!;
        const [pnl, ltp, day] = await Promise.all([row.getByTestId("pf-row-pnl").boundingBox(), row.getByTestId("pf-row-ltp").boundingBox(), row.getByTestId("pf-row-day").boundingBox()]);
        expect(ltp!.y).toBeGreaterThan(pnl!.y + pnl!.height - 2); // LTP is on the second line
        expect(Math.abs(ltp!.y - day!.y)).toBeLessThanOrEqual(3);
        expect(day!.x).toBeGreaterThan(ltp!.x + ltp!.width);
        expect(r.x + r.width).toBeLessThanOrEqual(w + 0.5);
        // the four buttons are not on the row
        for (const id of ["pf-exit-RELIANCE", "pf-add-RELIANCE", "pf-stop-RELIANCE", "pf-target-RELIANCE"]) await expect(page.getByTestId(id)).toHaveCount(0);
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`portfolio-${l}-${w}.png`) });
      });

      test("the search icon opens a field; it filters, and stays while the order changes; closing it clears it", async ({ page }) => {
        await openApp(page, "/app/portfolio", book(), look(l));
        await expect(page.getByTestId("pf-search")).toHaveCount(0);
        await page.getByTestId("pf-search-toggle").click();
        await page.getByTestId("pf-search").fill("tc");
        expect(await order(page)).toEqual(["TCS"]);
        await page.getByTestId("pf-sort").click();
        await page.getByTestId("pf-sort-ltp").click();
        await page.getByTestId("pf-sort-sheet").getByTestId("sheet-close").click();
        await expect(page.getByTestId("pf-search")).toHaveValue("tc"); // search stays
        expect(await order(page)).toEqual(["TCS"]);
        await page.getByTestId("pf-search").fill("zzz");
        await expect(page.getByTestId("pf-no-match")).toBeVisible();
        await page.getByTestId("pf-search-toggle").click(); // close: the search is cleared
        await expect(page.getByTestId("pf-search")).toHaveCount(0);
        expect(await order(page)).toEqual(["TCS", "RELIANCE"]); // (sorted by last price, high to low)
      });

      test("the Sort sheet: six choices; a tap uses one, the same tap again flips it with an arrow, Clear resets; kept on this device", async ({ page }, testInfo) => {
        await openApp(page, "/app/portfolio", book(), look(l));
        expect(await order(page)).toEqual(["RELIANCE", "TCS"]);
        await page.getByTestId("pf-sort").click();
        const sheet = page.getByTestId("pf-sort-sheet");
        await expect(sheet).toBeVisible();
        await expect(sheet.getByRole("heading", { name: "Sort" })).toBeVisible();
        for (const k of ["name", "chg", "ltp", "pnl", "pnlpct", "invested"]) await expect(page.getByTestId(`pf-sort-${k}`)).toBeVisible();
        await expect(sheet.locator('[data-testid^="pf-sort-"][aria-pressed]')).toHaveCount(6);
        await expect(page.getByTestId("pf-sort-clear")).toBeDisabled();
        const arrow = page.getByTestId("pf-sort-arrow");
        await page.getByTestId("pf-sort-ltp").click();
        await expect(arrow).toHaveAttribute("data-dir", "desc");
        await page.getByTestId("pf-sort-sheet").getByTestId("sheet-close").click();
        expect(await order(page)).toEqual(["TCS", "RELIANCE"]);
        await page.getByTestId("pf-sort").click();
        await page.getByTestId("pf-sort-ltp").click(); // again: flips
        await expect(arrow).toHaveAttribute("data-dir", "asc");
        await page.screenshot({ path: testInfo.outputPath(`sort-${l}-${w}.png`) });
        await page.getByTestId("pf-sort-sheet").getByTestId("sheet-close").click();
        expect(await order(page)).toEqual(["RELIANCE", "TCS"]);
        await page.getByTestId("pf-sort").click();
        await page.getByTestId("pf-sort-ltp").click(); // desc again
        await page.getByTestId("pf-sort-sheet").getByTestId("sheet-close").click();
        // kept on this device
        await page.reload();
        await page.getByTestId("app-content").waitFor();
        await expect.poll(() => order(page)).toEqual(["TCS", "RELIANCE"]);
        await expect(page.getByTestId("pf-sort-dot")).toBeVisible();
        // Clear goes back to A to Z and forgets it
        await page.getByTestId("pf-sort").click();
        await page.getByTestId("pf-sort-clear").click();
        await expect(page.getByTestId("pf-sort-arrow")).toHaveCount(0);
        await page.getByTestId("pf-sort-sheet").getByTestId("sheet-close").click();
        expect(await order(page)).toEqual(["RELIANCE", "TCS"]);
        expect(await page.evaluate(() => localStorage.getItem("zestoxx:portfolio-sort:v1"))).toBeNull();
      });

      test("a tap on a row opens the position's ticket, in Exit with the whole holding; Exit, Add, Stop-loss and Target are one strip that changes it in place; Escape closes it", async ({ page }, testInfo) => {
        await openApp(page, "/app/portfolio", book(), look(l));
        await page.getByTestId("pf-open-RELIANCE").click();
        const screen = page.getByTestId("action-screen");
        await expect(screen).toBeVisible();
        await expect(page).toHaveURL(/act=order&s=RELIANCE&side=sell&q=10&p=1/);
        await expect(page.getByTestId("position-card")).toBeVisible();
        for (const id of ["pos-exit", "pos-add", "pos-stoploss", "pos-target"]) {
          const b = await box(page, id);
          expect(b.height).toBeGreaterThanOrEqual(35.5);
          expect(b.x).toBeGreaterThanOrEqual(0);
          expect(b.x + b.width).toBeLessThanOrEqual(w + 0.5);
          expect(b.y + b.height).toBeLessThanOrEqual(h);
        }
        await page.screenshot({ path: testInfo.outputPath(`ticket-${l}-${w}.png`) });
        const modes: [string, RegExp, string][] = [["pos-add", /^Add RELIANCE · 1$/, "1"], ["pos-stoploss", /^Place stop-loss · RELIANCE · 10$/, "10"], ["pos-target", /^Place target · RELIANCE · 10$/, "10"], ["pos-exit", /^Exit RELIANCE · 10$/, "10"]];
        for (const [id, label, qty] of modes) {
          await page.getByTestId(id).click();
          await expect(page.getByTestId("action-submit")).toHaveText(label);
          await expect(page.getByTestId("order-qty")).toHaveValue(qty);
          expect(await noSideways(page)).toBe(true);
        }
        await page.keyboard.press("Escape");
        await expect(screen).toHaveCount(0);
        expect(await noSideways(page)).toBe(true);
      });

      test("Holdings > Analytics: invested against current, total and day profit and loss, share by stock, top gainers and losers; a way back; privacy masks it", async ({ page }, testInfo) => {
        await openApp(page, "/app/portfolio", book(), look(l));
        await page.getByTestId("pf-analytics-btn").click();
        await expect(page.getByTestId("pf-analytics")).toBeVisible();
        await expect(page.getByTestId("pf-toolbar")).toHaveCount(0);
        await expect(page.getByTestId("pf-an-invested")).toHaveText("₹29,900.00"); // 6 x 1,400 + 5 x 4,300
        await expect(page.getByTestId("pf-an-current")).toHaveText("₹30,000.00"); // 6 x 1,500 + 5 x 4,200
        await expect(page.getByTestId("pf-an-pnl")).toHaveText("+₹100.00 (+0.33%)");
        await expect(page.getByTestId("pf-an-day")).toHaveText("+₹560.00 (+1.90%)"); // 6 x 10 + 5 x 100 against the previous close
        await expect(page.getByTestId("pf-alloc-share-TCS")).toHaveText("70.0%");
        await expect(page.getByTestId("pf-alloc-share-RELIANCE")).toHaveText("30.0%");
        await expect(page.getByTestId("pf-gainers-RELIANCE")).toContainText("+₹600.00 (+7.14%)");
        await expect(page.getByTestId("pf-losers-TCS")).toContainText("−₹500.00 (−2.33%)");
        await expect(page.getByTestId("pf-gainers-TCS")).toHaveCount(0);
        await expect(page.getByTestId("pf-an-alloc")).toContainText("no sector breakdown");
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`analytics-${l}-${w}.png`) });
        // privacy: every rupee amount and every profit or loss is hidden, and the bars give no amounts away
        await page.getByTestId("privacy-eye").click();
        await expect(page.getByTestId("pf-an-invested")).toHaveText("****");
        await expect(page.getByTestId("pf-an-current")).toHaveText("****");
        await expect(page.getByTestId("pf-an-pnl")).toHaveText("***");
        await expect(page.getByTestId("pf-an-day")).toHaveText("***");
        await expect(page.getByTestId("pf-gainers-RELIANCE")).toContainText("***");
        const text = await page.getByTestId("pf-analytics").innerText();
        expect(text, "no rupee amount while hidden").not.toMatch(/₹\s?\d/);
        await page.screenshot({ path: testInfo.outputPath(`analytics-private-${l}-${w}.png`) });
        await page.getByTestId("privacy-eye").click();
        // the way back
        await page.getByTestId("pf-back").click();
        await expect(page.getByTestId("pf-analytics")).toHaveCount(0);
        await expect(page.getByTestId("pf-rows-holdings")).toBeVisible();
        await expect(page.getByTestId("pf-toolbar")).toBeVisible();
      });

      test("Positions > P&L: realised and unrealised per position and in total, with the estimated charges; a way back; privacy masks it", async ({ page }, testInfo) => {
        await openApp(page, "/app/portfolio", bookWithSale(), look(l));
        await page.getByTestId("pf-tab-positions").click();
        await expect(page.getByTestId("pf-pnl-btn")).toHaveText("P&L");
        await page.getByTestId("pf-pnl-btn").click();
        await expect(page.getByTestId("pf-pnl")).toBeVisible();
        await expect(page.getByTestId("pf-pnl-row-RELIANCE")).toBeVisible();
        await expect(page.getByTestId("pf-pnl-realised")).toHaveText("+₹240.00"); // 2 x (1,520 - 1,400)
        const [realised, unrealised, net, charges, after] = await Promise.all(["realised", "unrealised", "net", "charges", "after"].map(async (k) => num(await page.getByTestId(`pf-pnl-${k}`).innerText())));
        expect(unrealised).not.toBe(0);
        expect(net).toBeCloseTo(realised + unrealised, 2);
        expect(charges).toBeLessThan(0); // shown as a deduction
        expect(after).toBeCloseTo(net + charges, 2);
        await expect(page.getByTestId("pf-pnl-note")).toContainText("estimate");
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`pnl-${l}-${w}.png`) });
        await page.getByTestId("privacy-eye").click();
        for (const k of ["realised", "unrealised", "net", "after"]) await expect(page.getByTestId(`pf-pnl-${k}`)).toHaveText("***");
        await expect(page.getByTestId("pf-pnl-charges")).toHaveText("****");
        expect(await page.getByTestId("pf-pnl").innerText(), "no rupee amount while hidden").not.toMatch(/₹\s?\d/);
        await page.getByTestId("privacy-eye").click();
        await page.getByTestId("pf-back").click();
        await expect(page.getByTestId("pf-pnl")).toHaveCount(0);
        await expect(page.getByTestId("pf-rows-positions")).toBeVisible();
      });

      test("switching tab leaves a sub-view; with nothing held the sub-views say so; the row and sub-view text never overflows", async ({ page }) => {
        await openApp(page, "/app/portfolio", account(), look(l));
        await page.getByTestId("pf-analytics-btn").click();
        await expect(page.getByTestId("pf-analytics-empty")).toBeVisible();
        await page.getByTestId("pf-tab-positions").click();
        await expect(page.getByTestId("pf-analytics")).toHaveCount(0);
        await expect(page.getByTestId("pf-empty-positions")).toBeVisible();
        await page.getByTestId("pf-pnl-btn").click();
        await expect(page.getByTestId("pf-pnl-empty")).toBeVisible();
        expect(await noSideways(page)).toBe(true);
      });
    });
  }
}
