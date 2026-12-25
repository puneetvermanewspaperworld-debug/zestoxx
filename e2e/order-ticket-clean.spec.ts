import { test, expect, type Page } from "@playwright/test";
import { simulateChain } from "../lib/options";
import { makeContractId } from "../lib/contract";
import { account, openApp, openMore, openNoteInfo, openSheet, phone } from "./action-helpers";

/**
 * The order ticket and the position ticket are one family. At 360 and 390 px in the light, dark and colour-blind looks:
 *  - the default ticket (Buy RELIANCE) is a header (back, name and exchange, the price and change under it, the Paper trade chip), one Buy | Sell control, a quantity stepper
 *    with a "max" chip, Market | Limit chips, one slim funds line, a "More options" fold (closed), and the main button pinned at the foot, in view without scrolling, with one small
 *    line and an info icon under it (the long notes are behind the icon, in full);
 *  - a tap on a Holdings row or a Positions row opens the same screen on that position, in Exit with the whole holding, a summary card on top (privacy mode masks the values),
 *    and one strip Exit | Add | Stop-loss | Target that changes it in place, each with its button in view; an option position works the same, in lots;
 *  - every action there was is still reachable: stop-loss and target (switches under More options, or the strip), validity, GTT, the explanations behind "?" and "i";
 *  - nothing scrolls sideways, and nothing covers the main button.
 * The mocked clock is Wed 11 Nov 2026, 13:50 IST; RELIANCE 1,500 (previous close 1,490), TCS 4,200. Screenshots go to test-results/ only.
 */
const look = (l: (typeof LOOKS)[number], privacy = false) => async (p: Page): Promise<void> => {
  await p.addInitScript(([x, priv]) => {
    localStorage.setItem("zestoxx:theme:v1", JSON.stringify(x === "dark" ? { v: 1, mode: "dark" } : x === "colour-blind" ? { v: 1, mode: "light", cb: true, colourBlind: true } : { v: 1, mode: "light" }));
    if (priv) localStorage.setItem("zestoxx:privacy:v1", "1");
  }, [l, privacy] as const);
};
const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;

const fill = (id: string, symbol: string, side: "buy" | "sell", qty: number, price: number, date: string) => ({ id, symbol, side, qty, price, mode: "market", time: "10:00:00 am", orderType: "MARKET", status: "filled", date });
/** RELIANCE 10 @ 1,400: 6 settled (Holdings) and 4 bought today (Positions); TCS 5 @ 4,300 settled */
const book = (extra: object = {}) =>
  account({
    holdings: { RELIANCE: { qty: 10, avgPrice: 1400 }, TCS: { qty: 5, avgPrice: 4300 } },
    orderLog: [fill("3", "RELIANCE", "buy", 4, 1430, "2026-11-11"), fill("2", "TCS", "buy", 5, 4300, "2026-11-09"), fill("1", "RELIANCE", "buy", 6, 1380, "2026-11-09")],
    ...extra,
  });

const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!;
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth);
/** the main button is in view, tall enough, and nothing covers its middle */
async function expectButtonInView(page: Page, w: number, h: number, id = "action-submit") {
  const b = await box(page, id);
  expect(b.height, `${id} is at least 44 px`).toBeGreaterThanOrEqual(44);
  expect(b.y + b.height, `${id} is in view`).toBeLessThanOrEqual(h + 0.5);
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(w + 0.5);
  expect(await page.getByTestId(id).evaluate((e) => { const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!top && e.contains(top); }), `${id}: nothing covers it`).toBe(true);
}

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`ticket ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("the default Buy ticket: a header, Buy | Sell, a stepper, Market | Limit, one funds line, a closed More options, and the button in view with its one small line", async ({ page }, testInfo) => {
        await openApp(page, "/app/watchlist", account(), look(l));
        await openSheet(page, "RELIANCE");
        await page.getByTestId("sheet-buy").click();
        await expect(page.getByTestId("action-screen")).toBeVisible();
        // header: name and exchange, price and change under them, the Paper trade chip
        await expect(page.getByTestId("action-symbol")).toHaveText("RELIANCE");
        await expect(page.getByTestId("strip-exchange")).toHaveText("NSE");
        await expect(page.getByTestId("strip-price")).toHaveText("₹1,500.00");
        await expect(page.getByTestId("strip-pct")).toBeVisible();
        await expect(page.getByTestId("paper-badge")).toHaveText("Paper trade");
        const name = await box(page, "action-symbol");
        const price = await box(page, "strip-price");
        expect(price.y).toBeGreaterThan(name.y + name.height - 2); // under the name
        // one segmented Buy | Sell, Buy filled
        await expect(page.getByTestId("side-buy")).toHaveAttribute("aria-checked", "true");
        const buy = await box(page, "side-buy");
        const sell = await box(page, "side-sell");
        expect(Math.abs(buy.y - sell.y)).toBeLessThanOrEqual(1);
        expect(sell.x).toBeGreaterThan(buy.x);
        // the stepper: minus, a typeable number, plus, and the "max" chip with the cash maximum (1,000,000 / 1,500)
        await expect(page.getByTestId("order-qty")).toHaveValue("1");
        await page.getByTestId("qty-plus").click();
        await expect(page.getByTestId("order-qty")).toHaveValue("2");
        await page.getByTestId("qty-minus").click();
        await expect(page.getByTestId("order-qty")).toHaveValue("1");
        await expect(page.getByTestId("qty-minus")).toBeDisabled(); // never below 1
        await expect(page.getByTestId("qty-max")).toHaveText("max 666");
        await page.getByTestId("qty-max").click();
        await expect(page.getByTestId("order-qty")).toHaveValue("666");
        await page.getByTestId("order-qty").fill("1");
        // Market | Limit chips; Limit reveals the price field
        await expect(page.getByTestId("mode-market")).toHaveAttribute("aria-checked", "true");
        await expect(page.getByTestId("order-limit")).toHaveCount(0);
        await page.getByTestId("mode-limit").click();
        await expect(page.getByTestId("order-limit")).toBeVisible();
        await page.getByTestId("mode-market").click();
        // one slim funds line
        const funds = page.getByTestId("funds-line");
        await expect(funds).toContainText("Required");
        await expect(page.getByTestId("funds-required")).toHaveText("₹1,500.00");
        await expect(funds).toContainText("Available");
        expect((await box(page, "funds-line")).height).toBeLessThanOrEqual(44);
        // More options is one slim closed row
        await expect(page.getByTestId("more-options-toggle")).toHaveAttribute("aria-expanded", "false");
        await expect(page.getByTestId("more-options-body")).toHaveCount(0);
        expect((await box(page, "more-options-toggle")).height).toBeLessThanOrEqual(48);
        // the button is pinned and in view with no scrolling, and says what it does
        await expect(page.getByTestId("action-submit")).toHaveText("Buy RELIANCE · 1");
        await expectButtonInView(page, w, h);
        expect(await page.getByTestId("action-body").evaluate((e) => e.scrollHeight <= e.clientHeight + 1), "the default ticket does not scroll").toBe(true);
        // the two notes are one small line under the button, with their long wording behind an info icon
        await expect(page.getByTestId("ticket-note-line")).toHaveText("Paper trade · no real money");
        await expect(page.getByTestId("order-note")).toHaveCount(0);
        await openNoteInfo(page);
        await expect(page.getByTestId("order-note")).toHaveText("Paper trading: no real money moves, and no brokerage or other charges are taken.");
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("ticket-note-sheet")).toHaveCount(0);
        await expect(page.getByTestId("action-screen")).toBeVisible();
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`ticket-default-${l}-${w}.png`) });
      });

      test("More options holds what a sale and an order can have: validity, stop-loss, target, GTT; each with its \"i\"; nothing is lost", async ({ page }) => {
        await openApp(page, "/app/watchlist", account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1400 } } }), look(l));
        await openSheet(page, "RELIANCE");
        await page.getByTestId("sheet-sell").click();
        await openMore(page);
        // a sale: stop-loss and target switches, and GTT
        for (const id of ["switch-stoploss", "switch-target", "open-gtt"]) await expect(page.getByTestId(id), id).toBeVisible();
        await page.getByTestId("info-stoploss").click();
        await expect(page.getByTestId("info-text-stoploss")).toHaveText("Sells when the price falls to the trigger.");
        await page.getByTestId("info-target").click();
        await expect(page.getByTestId("info-text-target")).toHaveText("Sells when the price rises to the target.");
        // a limit order has its validity in the fold
        await page.getByTestId("mode-limit").click();
        await expect(page.getByTestId("validity-day")).toHaveAttribute("aria-checked", "true");
        await page.getByTestId("validity-date").click();
        await expect(page.getByTestId("order-expiry")).toBeVisible();
        // the stop-loss switch shows its fields; flipping it off hides them again
        await page.getByTestId("switch-stoploss").click();
        await expect(page.getByTestId("order-trigger")).toBeVisible();
        await expect(page.getByTestId("order-stop-limit")).toBeVisible();
        await page.getByTestId("switch-stoploss").click();
        await expect(page.getByTestId("order-trigger")).toHaveCount(0);
        expect(await noSideways(page)).toBe(true);
        await expectButtonInView(page, w, h);
        // a buy has no stop-loss or target, but still has GTT
        await page.getByTestId("side-buy").click();
        await expect(page.getByTestId("switch-stoploss")).toHaveCount(0);
        await expect(page.getByTestId("open-gtt")).toBeVisible();
        await page.getByTestId("open-gtt").click();
        await expect(page).toHaveURL(/act=gtt&s=RELIANCE/);
      });

      for (const tab of ["holdings", "positions"] as const) {
        test(`a ${tab} row opens the ticket in Exit with the whole holding; the summary card is there; the button is in view`, async ({ page }, testInfo) => {
          await openApp(page, `/app/portfolio?tab=${tab}`, book(), look(l));
          await page.getByTestId("pf-open-RELIANCE").click();
          await expect(page).toHaveURL(/act=order&s=RELIANCE&side=sell&q=10&p=1/);
          await expect(page.getByTestId("pos-exit")).toHaveAttribute("aria-checked", "true");
          await expect(page.getByTestId("order-qty")).toHaveValue("10"); // the whole holding, both settled and today's
          await expect(page.getByTestId("qty-max")).toHaveText("all 10");
          await expect(page.getByTestId("action-submit")).toHaveText("Exit RELIANCE · 10");
          const tone = await page.getByTestId("action-submit").evaluate((e) => getComputedStyle(e).backgroundColor);
          expect(tone).not.toBe("rgba(0, 0, 0, 0)");
          // the summary card: name and exchange, LTP and day change, profit and loss, Qty, Avg, Invested (and the current value on holdings)
          const card = page.getByTestId("position-card");
          await expect(card).toBeVisible();
          await expect(card).toContainText("RELIANCE");
          await expect(card).toContainText("NSE");
          await expect(page.getByTestId("pos-ltp")).toHaveText("LTP ₹1,500.00");
          await expect(page.getByTestId("pos-day")).toHaveText("+0.67%");
          await expect(page.getByTestId("pos-pnl")).toHaveText("P&L +₹1,000.00 (+7.14%)"); // 10 x (1,500 - 1,400) on 14,000
          await expect(page.getByTestId("pos-qty")).toHaveText("10");
          await expect(page.getByTestId("pos-avg")).toHaveText("₹1,400.00");
          await expect(page.getByTestId("pos-invested")).toHaveText("₹14,000.00");
          await expect(page.getByTestId("pos-value")).toHaveText("₹15,000.00"); // settled shares are held: the current value shows
          // the header: the price and the change end before the Paper trade chip, which ends before the "?"
          const pct = await box(page, "strip-pct");
          const chipBox = await box(page, "paper-badge");
          const helpBox = await box(page, "ticket-help");
          expect(pct.x + pct.width, "the change does not run under the chip").toBeLessThanOrEqual(chipBox.x + 0.5);
          expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(helpBox.x + 0.5);
          expect(helpBox.x + helpBox.width).toBeLessThanOrEqual(w + 0.5);
          // the strip: four modes in one row, the same measures
          const strip = await Promise.all(["pos-exit", "pos-add", "pos-stoploss", "pos-target"].map((id) => box(page, id)));
          for (const b of strip) {
            expect(Math.abs(b.y - strip[0].y)).toBeLessThanOrEqual(1);
            expect(b.x + b.width).toBeLessThanOrEqual(w + 0.5);
          }
          await expectButtonInView(page, w, h);
          expect(await noSideways(page)).toBe(true);
          await page.screenshot({ path: testInfo.outputPath(`ticket-exit-${tab}-${l}-${w}.png`) });
          // the links under the ticket: Chart, Technicals, Set alert
          for (const id of ["pos-chart", "pos-technicals", "pos-alert"]) {
            const b = await box(page, id);
            expect(b.height, id).toBeGreaterThanOrEqual(43.5);
            expect(b.x + b.width, id).toBeLessThanOrEqual(w + 0.5);
          }
        });
      }

      test("the four modes change the ticket in place, and the button is in view in each", async ({ page }, testInfo) => {
        await openApp(page, "/app/portfolio", book(), look(l));
        await page.getByTestId("pf-open-RELIANCE").click();
        // Add: a purchase of 1, green, "Add RELIANCE · 1"
        await page.getByTestId("pos-add").click();
        await expect(page.getByTestId("side-switch")).toHaveCount(0); // the strip is the choice here
        await expect(page.getByTestId("order-qty")).toHaveValue("1");
        await expect(page.getByTestId("action-submit")).toHaveText("Add RELIANCE · 1");
        await expect(page.getByTestId("qty-max")).toHaveText("max 666");
        await expectButtonInView(page, w, h);
        const colour = (id: string) => page.getByTestId(id).evaluate((e) => getComputedStyle(e).backgroundColor);
        const addColour = await colour("action-submit");
        // Stop-loss: a sale, a trigger field, the held quantity, and what it would cost
        await page.getByTestId("pos-stoploss").click();
        await expect(page.getByTestId("order-qty")).toHaveValue("10");
        await expect(page.getByTestId("order-trigger")).toBeVisible();
        await page.getByTestId("order-trigger").fill("1300");
        await expect(page.getByTestId("order-outcome")).toHaveText("You'd lose about ₹1,000.00 from your average price"); // 10 x (1,400 - 1,300)
        await expect(page.getByTestId("action-submit")).toHaveText("Place stop-loss · RELIANCE · 10");
        await expectButtonInView(page, w, h);
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`ticket-stoploss-${l}-${w}.png`) });
        // Target: a sale, a trigger field, and what it would make
        await page.getByTestId("pos-target").click();
        await expect(page.getByTestId("order-qty")).toHaveValue("10");
        await page.getByTestId("order-trigger").fill("1600");
        await expect(page.getByTestId("order-outcome")).toHaveText("You'd make about ₹2,000.00 over your average price"); // 10 x (1,600 - 1,400)
        await expect(page.getByTestId("action-submit")).toHaveText("Place target · RELIANCE · 10");
        await expectButtonInView(page, w, h);
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`ticket-target-${l}-${w}.png`) });
        // back to Exit: the whole holding, a sale
        await page.getByTestId("pos-exit").click();
        await expect(page.getByTestId("action-submit")).toHaveText("Exit RELIANCE · 10");
        await expect(page.getByTestId("mode-market")).toBeVisible();
        expect(await colour("action-submit")).not.toBe(addColour); // Exit is red, Add is green
        // Exit with a limit price still works
        await page.getByTestId("mode-limit").click();
        await expect(page.getByTestId("order-limit")).toBeVisible();
        await expectButtonInView(page, w, h);
      });

      test("privacy mode masks the summary card's values (and the profit or loss)", async ({ page }) => {
        await openApp(page, "/app/portfolio", book(), look(l, true));
        await page.getByTestId("pf-open-RELIANCE").click();
        await expect(page.getByTestId("pos-invested")).toHaveText("****");
        await expect(page.getByTestId("pos-value")).toHaveText("****");
        await expect(page.getByTestId("pos-pnl")).toHaveText("***");
        await expect(page.getByTestId("pos-qty")).toHaveText("10");
        await expect(page.getByTestId("position-card")).not.toContainText("14,000");
        await expect(page.getByTestId("position-card")).not.toContainText("1,000.00");
      });

      test("a stop-loss and a target that already exist: one line under the summary, and it opens the GTT list where Modify and Cancel are", async ({ page }) => {
        const gtt = (limitPrice: number, trigger: "above" | "below", pairId: string) => ({ symbol: "RELIANCE", side: "sell", qty: 10, limitPrice, time: "10:00:00 am", orderType: "GTT", placedDate: "2026-11-11", trigger, pairId, placedAtMs: Date.parse("2026-11-11T13:49:45+05:30") });
        await openApp(page, "/app/portfolio", book({ openOrders: [gtt(1300, "below", "p1"), gtt(1600, "above", "p1")] }), look(l));
        await page.getByTestId("pf-open-RELIANCE").click();
        const line = page.getByTestId("pos-exits");
        await expect(line).toContainText("Stop-loss ₹1,300.00");
        await expect(line).toContainText("Target ₹1,600.00");
        await expect(line).toContainText("one cancels the other");
        expect((await box(page, "pos-exits")).x + (await box(page, "pos-exits")).width).toBeLessThanOrEqual(w + 0.5);
        await line.click();
        await expect(page).toHaveURL(/\/app\/orders\?tab=gtt/);
      });

      test("the \"?\" in the header lists what Exit, Add, Stop-loss and Target do", async ({ page }) => {
        await openApp(page, "/app/portfolio", book(), look(l));
        await page.getByTestId("pf-open-RELIANCE").click();
        await page.getByTestId("ticket-help").click();
        const list = page.getByTestId("ticket-help-list");
        for (const t of ["Exit", "Add", "Stop-loss", "Target"]) await expect(list).toContainText(t);
        await expect(list).toContainText("a sale that triggers if the price falls to your level");
        await expect(list).toContainText("a sale that triggers if the price rises to your level");
        const b = await box(page, "ticket-help-sheet");
        expect(b.x + b.width).toBeLessThanOrEqual(w + 0.5);
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("ticket-help-sheet")).toHaveCount(0);
        await expect(page.getByTestId("action-screen")).toBeVisible();
      });

      test("an option position: the same ticket, in lots, with Exit and Add and no stop-loss or target", async ({ page }, testInfo) => {
        const EXPIRY = "2026-11-26";
        const chain = { ...simulateChain("NIFTY50", 25250, EXPIRY, new Date("2026-11-11T08:20:00Z")), source: "live", expiry: EXPIRY, expiries: [EXPIRY] };
        const row = chain.rows.find((r) => r.strike === 25250)!;
        const id = makeContractId({ underlying: chain.underlying, expiry: EXPIRY, strike: 25250, type: "CE", key: row.call.key });
        await openApp(page, "/app/portfolio?tab=positions", account({ holdings: { [id]: { qty: chain.lotSize * 2, avgPrice: row.call.ltp } } }), async (p) => {
          await look(l)(p);
          await p.route("**/api/options-chain**", (r) => r.fulfill({ json: chain }));
          await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: [EXPIRY], lot: chain.lotSize } }));
          await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
          await p.route("**/api/option-marks**", (r) => r.fulfill({ json: { source: "unavailable" } }));
        });
        await page.getByTestId("pf-open-NIFTY 26 NOV 25250 CE").click();
        await expect(page.getByTestId("action-symbol")).toHaveText("NIFTY 26 NOV 25250 CE");
        await expect(page.getByTestId("strip-exchange")).toHaveText("NSE F&O");
        await expect(page.getByTestId("position-card")).toBeVisible();
        await expect(page.getByTestId("pos-qty")).toHaveText(String(chain.lotSize * 2));
        await expect(page.getByTestId("pos-value")).toHaveCount(0); // contracts are positions, not holdings
        await expect(page.getByTestId("order-lots")).toHaveValue("2");
        await expect(page.getByTestId("qty-max")).toHaveText("all 2");
        await expect(page.getByTestId("order-qty-units")).toHaveText(String(chain.lotSize * 2));
        await expect(page.getByTestId("action-submit")).toHaveText("Exit NIFTY 26 NOV 25250 CE · 2 lots");
        await expect(page.getByTestId("pos-stoploss")).toHaveCount(0);
        await expect(page.getByTestId("pos-target")).toHaveCount(0);
        await expectButtonInView(page, w, h);
        await page.getByTestId("qty-minus").click();
        await expect(page.getByTestId("order-lots")).toHaveValue("1"); // a lot at a time
        await page.getByTestId("pos-add").click();
        await expect(page.getByTestId("action-submit")).toHaveText("Add NIFTY 26 NOV 25250 CE · 1 lot");
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`ticket-option-${l}-${w}.png`) });
      });

      test("Exit places the same sale as before: the whole holding sold at the market", async ({ page }) => {
        await openApp(page, "/app/portfolio?tab=holdings", account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1400 } } }), look(l));
        await page.getByTestId("pf-open-RELIANCE").click();
        await page.getByTestId("action-submit").click();
        await expect(page.getByTestId("result-line")).toContainText("Sold 10 RELIANCE at ₹1,500.00");
      });
    });
  }
}
