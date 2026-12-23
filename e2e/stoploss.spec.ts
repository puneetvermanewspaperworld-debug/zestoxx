import { test, expect, type Page } from "@playwright/test";
import { makeContractId } from "../lib/contract";
import { account, lastPut, openApp, phone, recordAdded, sawAdded, screen, typeKeepingFocus } from "./action-helpers";

/**
 * Stop-loss and target orders on shares, on the order screen and from the portfolio rows: SL-M and SL (with a limit), the pair that cancels
 * itself, the shares set aside, the account checked again when it fires, the gap rule, and the candles on the next visit.
 * Worked example: 10 RELIANCE bought at 1,400, trading at 1,500.
 */
test.use(phone());

const held = { RELIANCE: { qty: 10, avgPrice: 1400 } };
// placed a few seconds before the test clock starts (13:50:00 IST), so the next-visit check leaves it alone
const justBefore = Date.parse("2026-11-11T13:49:45+05:30");
// placed two days earlier: the next visit looks at the candles
const earlier = Date.parse("2026-11-09T10:00:00+05:30");
const order = (o: Record<string, unknown> = {}) => ({ symbol: "RELIANCE", side: "sell", qty: 10, limitPrice: 1450, time: "10:00:00 am", orderType: "GTT", placedDate: "2026-11-11", trigger: "below", placedAtMs: justBefore, ...o });
const t = (iso: string) => Date.parse(`${iso}+05:30`);
const bar = (iso: string, o: number, h: number, l: number, c: number) => [t(iso), o, h, l, c, 1000];

type Saved = Record<string, unknown> & { qty?: number; trigger?: string; stopLimit?: number; pairId?: string; limitPrice?: number; workingSince?: number };
const savedOrders = (puts: Record<string, unknown>[]) => (lastPut(puts)?.openOrders ?? []) as Saved[];
const savedLog = (puts: Record<string, unknown>[]) => ((lastPut(puts) as unknown as { orderLog?: Record<string, unknown>[] })?.orderLog ?? []) as { symbol: string; side: string; qty: number; price: number; status?: string; orderType?: string; simulated?: boolean; reason?: string }[];

async function orderScreen(page: Page, symbol = "RELIANCE") {
  // Done on an order screen leaves the symbol sheet open under it
  if (!(await page.getByTestId("symbol-sheet").isVisible())) await page.getByTestId(`wl-open-${symbol}`).click();
  await page.getByTestId("sheet-sell").click();
  await expect(screen(page)).toBeVisible();
}
const tick = async (page: Page) => {
  await page.clock.runFor(30_000);
  await page.clock.runFor(5_000);
  await page.waitForTimeout(400);
};
/** the price feed answers with this price from now on (the next quote poll picks it up) */
async function setPrice(page: Page, px: { RELIANCE: number }, v: number) {
  px.RELIANCE = v;
  await tick(page);
}

test.describe("the order screen", () => {
  test("a sale has a Stop-loss and a Target choice; a buy does not", async ({ page }) => {
    await openApp(page, "/app/watchlist", account({ holdings: held }));
    await page.getByTestId("wl-open-RELIANCE").click();
    await page.getByTestId("sheet-buy").click();
    await expect(page.getByTestId("mode-market")).toBeVisible();
    await expect(page.getByTestId("mode-stoploss")).toHaveCount(0);
    await page.getByTestId("side-sell").click();
    await expect(page.getByTestId("mode-stoploss")).toBeVisible();
    await expect(page.getByTestId("mode-target")).toBeVisible();
    // choosing a stop-loss, then switching to Buy, goes back to a market order
    await page.getByTestId("mode-stoploss").click();
    await expect(page.getByTestId("order-trigger")).toBeVisible();
    await page.getByTestId("side-buy").click();
    await expect(page.getByTestId("order-trigger")).toHaveCount(0);
    await expect(page.getByTestId("mode-market")).toHaveAttribute("aria-checked", "true");
  });

  test("Stop-loss: a trigger, an optional limit and an optional target; the gap rule is stated; fields are 16px and the controls 44px", async ({ page }) => {
    await openApp(page, "/app/watchlist", account({ holdings: held }));
    await orderScreen(page);
    await page.getByTestId("mode-stoploss").click();
    for (const id of ["order-trigger", "order-stop-limit", "order-pair", "order-qty"]) {
      await expect(page.getByTestId(id), id).toBeVisible();
      expect(await page.getByTestId(id).evaluate((e) => parseFloat(getComputedStyle(e).fontSize)), `${id}: 16px`).toBeGreaterThanOrEqual(16);
      expect((await page.getByTestId(id).boundingBox())!.height, `${id}: 44px`).toBeGreaterThanOrEqual(43.5);
    }
    await page.getByTestId("order-trigger").fill("1350");
    await expect(page.getByTestId("order-away")).toHaveText("10.00% below the price now");
    const note = await page.getByTestId("stop-gap-note").innerText();
    expect(note).toContain("without a limit it sells at the price it opens at");
    expect(note).toContain("never sells below the limit");
    await expect(page.getByTestId("action-submit")).toHaveText("Place stop-loss · RELIANCE · 1");
    for (const b of ["mode-market", "mode-limit", "mode-stoploss", "mode-target", "side-buy", "side-sell"]) {
      const box = await page.getByTestId(b).evaluate((e) => ({ h: parseFloat(getComputedStyle(e, "::after").height), r: e.getBoundingClientRect().height }));
      expect(Math.max(box.h || 0, box.r), `${b}: a 44px tap area`).toBeGreaterThanOrEqual(43.5);
    }
  });

  test("the trigger, the limit, the target and the quantity go in one character at a time with the field keeping focus", async ({ page }) => {
    await openApp(page, "/app/watchlist", account({ holdings: { RELIANCE: { qty: 1000, avgPrice: 1400 } } }));
    await orderScreen(page);
    await page.getByTestId("mode-stoploss").click();
    expect(await typeKeepingFocus(page, page.getByTestId("order-trigger"), "1450")).toBe("1450");
    expect(await typeKeepingFocus(page, page.getByTestId("order-stop-limit"), "1440")).toBe("1440");
    expect(await typeKeepingFocus(page, page.getByTestId("order-pair"), "1600")).toBe("1600");
    expect(await typeKeepingFocus(page, page.getByTestId("order-qty"), "300")).toBe("300");
    expect(await page.getByTestId("order-trigger").inputValue()).toBe("1450");
    await expect(page.getByTestId("action-submit")).toHaveText("Place stop-loss · RELIANCE · 300");
  });

  test("an SL-M stop-loss is placed and saved with its trigger below the price, no limit, and the placed time", async ({ page }) => {
    const { puts } = await openApp(page, "/app/watchlist", account({ holdings: held }));
    await orderScreen(page);
    await page.getByTestId("mode-stoploss").click();
    await page.getByTestId("order-qty").fill("10");
    await page.getByTestId("order-trigger").fill("1450");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-status")).toHaveText("Stop-loss placed");
    await expect(page.getByTestId("result-line")).toContainText("Stop-loss: sell 10 RELIANCE when the price falls to ₹1,450.00, at the market");
    await expect(page.getByTestId("result-validity")).toContainText("marked simulated");
    await expect.poll(() => savedOrders(puts)[0]).toMatchObject({ orderType: "GTT", side: "sell", trigger: "below", limitPrice: 1450, qty: 10 });
    expect(savedOrders(puts)[0].stopLimit).toBeUndefined();
    expect(savedOrders(puts)[0].pairId).toBeUndefined();
    expect(typeof savedOrders(puts)[0].placedAtMs).toBe("number");
  });

  test("an SL stop-loss keeps its limit; a limit above the trigger, a trigger above the price and a target below the price are refused with the reason", async ({ page }) => {
    const { puts } = await openApp(page, "/app/watchlist", account({ holdings: held }));
    await orderScreen(page);
    await page.getByTestId("mode-stoploss").click();
    await page.getByTestId("order-qty").fill("10");
    await page.getByTestId("order-trigger").fill("1450");
    await page.getByTestId("order-stop-limit").fill("1460");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("order-error")).toContainText("at or below the trigger");
    await page.getByTestId("order-trigger").fill("1600");
    await page.getByTestId("order-stop-limit").fill("");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("order-error")).toContainText("must be below the price now");
    await page.getByTestId("mode-target").click();
    await page.getByTestId("order-trigger").fill("1400");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("order-error")).toContainText("must be above the price now");
    expect(savedOrders(puts)).toEqual([]); // nothing was placed
    await page.getByTestId("mode-stoploss").click();
    await page.getByTestId("order-trigger").fill("1450");
    await page.getByTestId("order-stop-limit").fill("1440");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-line")).toContainText("Stop-loss (limit): sell 10 RELIANCE when the price falls to ₹1,450.00, but not below ₹1,440.00");
    await expect.poll(() => savedOrders(puts)[0]).toMatchObject({ trigger: "below", limitPrice: 1450, stopLimit: 1440 });
  });

  test("a stop-loss with a target is a pair: both saved with one pair id, listed as a pair under GTT", async ({ page }) => {
    const { puts } = await openApp(page, "/app/watchlist", account({ holdings: held }));
    await orderScreen(page);
    await page.getByTestId("mode-stoploss").click();
    await page.getByTestId("order-qty").fill("10");
    await page.getByTestId("order-trigger").fill("1450");
    await page.getByTestId("order-pair").fill("1600");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-line").nth(0)).toContainText("Stop-loss: sell 10 RELIANCE");
    await expect(page.getByTestId("result-line").nth(1)).toContainText("Target: sell 10 RELIANCE when the price rises to ₹1,600.00");
    await expect(page.getByTestId("result-line").nth(2)).toContainText("a pair: when one sells, the other is cancelled");
    await expect.poll(() => savedOrders(puts).length).toBe(2);
    const [a, b] = savedOrders(puts);
    expect(a.pairId).toBeTruthy();
    expect(a.pairId).toBe(b.pairId);
    expect([a.trigger, b.trigger].sort()).toEqual(["above", "below"]);
    await page.getByTestId("result-orders").click();
    await expect(page.locator('[data-testid^="open-order-"]')).toHaveCount(2);
    await expect(page.locator('[data-testid^="open-note-"]').first()).toContainText("A pair");
  });
});

test.describe("the shares set aside", () => {
  test("two stops cannot promise more shares than are held, and a manual sale cannot take the ones set aside", async ({ page }) => {
    const { puts } = await openApp(page, "/app/watchlist", account({ holdings: held }));
    await orderScreen(page);
    await page.getByTestId("mode-stoploss").click();
    await page.getByTestId("order-qty").fill("6");
    await page.getByTestId("order-trigger").fill("1450");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-status")).toHaveText("Stop-loss placed");
    await page.getByTestId("action-done").click();
    // a second stop for 6 of the 10: only 4 are free
    await orderScreen(page);
    await expect(page.getByTestId("funds-reserved")).toHaveText("6");
    await page.getByTestId("mode-stoploss").click();
    await page.getByTestId("order-qty").fill("6");
    await page.getByTestId("order-trigger").fill("1400");
    await expect(page.getByTestId("funds-short")).toContainText("6 of your 10 are already set aside");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("order-error")).toContainText("4 are free");
    // for 4 it is placed
    await page.getByTestId("order-qty").fill("4");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-status")).toHaveText("Stop-loss placed");
    await expect.poll(() => savedOrders(puts).length).toBe(2);
    await page.getByTestId("action-done").click();
    // all 10 are now set aside: a market sale of even 1 is refused
    await orderScreen(page);
    await page.getByTestId("mode-market").click();
    await page.getByTestId("order-qty").fill("1");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("order-error")).toContainText("10 of your 10 are already set aside");
    expect(Object.values(lastPut(puts)?.holdings ?? {})[0]).toMatchObject({ qty: 10 }); // nothing was sold
  });

  test("a stop and its target are one claim on the shares: a pair of 10 leaves nothing more, but does not double", async ({ page }) => {
    await openApp(page, "/app/watchlist", account({ holdings: held, openOrders: [order({ pairId: "p1" }), order({ pairId: "p1", trigger: "above", limitPrice: 1600 })] }));
    await orderScreen(page);
    await expect(page.getByTestId("funds-reserved")).toHaveText("10"); // not 20
    await page.getByTestId("mode-market").click();
    await page.getByTestId("order-qty").fill("1");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("order-error")).toContainText("10 of your 10 are already set aside");
  });
});

test.describe("when it triggers while the app is open", () => {
  test("an SL-M stop-loss sells at the price that crossed, and the target of its pair is cancelled with the reason", async ({ page }) => {
    const { puts, px } = await openApp(page, "/app/watchlist", account({ holdings: held, openOrders: [order({ limitPrice: 1480, pairId: "p1" }), order({ pairId: "p1", trigger: "above", limitPrice: 1600 })] }));
    await recordAdded(page);
    await setPrice(page, px, 1470);
    await sawAdded(page, /Stop-loss triggered: sell 10 RELIANCE @ ₹1,470\.00/);
    await sawAdded(page, /Target on RELIANCE cancelled: your stop-loss filled/);
    await expect.poll(() => savedOrders(puts).length, { timeout: 15_000 }).toBe(0);
    expect(Object.keys(lastPut(puts)?.holdings ?? {})).toEqual([]);
    expect(lastPut(puts)?.cash).toBe(1_000_000 + 10 * 1470);
    const log = savedLog(puts);
    expect(log.find((o) => o.status === "filled")).toMatchObject({ side: "sell", qty: 10, price: 1470, orderType: "GTT" });
    expect(log.find((o) => o.status === "cancelled")).toMatchObject({ reason: expect.stringContaining("the other order of its pair") });
    await page.getByTestId("nav-orders").click();
    await page.getByTestId("orders-tab-executed").click();
    await expect(page.locator('[data-testid^="log-reason-"]').first()).toContainText("Cancelled: the other order of its pair");
  });

  test("a target sells when the price rises to it, and cancels its stop-loss", async ({ page }) => {
    const { puts, px } = await openApp(page, "/app/watchlist", account({ holdings: held, openOrders: [order({ pairId: "p1" }), order({ pairId: "p1", trigger: "above", limitPrice: 1520 })] }));
    await setPrice(page, px, 1530);
    await expect.poll(() => savedOrders(puts).length, { timeout: 15_000 }).toBe(0);
    expect(savedLog(puts).find((o) => o.status === "filled")).toMatchObject({ qty: 10, price: 1530 });
    expect(savedLog(puts).find((o) => o.status === "cancelled")?.reason).toContain("the other order of its pair (the target) filled");
  });

  test("SL: between the trigger and the limit it sells at the price", async ({ page }) => {
    const { puts, px } = await openApp(page, "/app/watchlist", account({ holdings: held, openOrders: [order({ stopLimit: 1440 })] }));
    await setPrice(page, px, 1445);
    await expect.poll(() => savedOrders(puts).length, { timeout: 15_000 }).toBe(0);
    expect(savedLog(puts).find((o) => o.status === "filled")).toMatchObject({ qty: 10, price: 1445 });
  });

  test("SL gap rule: a price already under the limit does not sell; it waits, and sells at the limit (not below) when the price comes back", async ({ page }) => {
    const { puts, px } = await openApp(page, "/app/watchlist", account({ holdings: held, openOrders: [order({ stopLimit: 1440 })] }));
    await recordAdded(page);
    await setPrice(page, px, 1420); // the trigger (1,450) and the limit (1,440) are both crossed: under the limit
    await sawAdded(page, /Stop-loss \(limit\) triggered on RELIANCE at ₹1,420\.00, under your limit of ₹1,440\.00, so it did not sell/);
    await expect.poll(() => savedOrders(puts)[0]?.workingSince, { timeout: 15_000 }).toEqual(expect.any(Number));
    expect(savedLog(puts).filter((o) => o.status === "filled")).toEqual([]);
    expect(Object.values(lastPut(puts)?.holdings ?? {})[0]).toMatchObject({ qty: 10 });
    await page.getByTestId("nav-orders").click();
    await page.getByTestId("orders-tab-gtt").click();
    await expect(page.locator('[data-testid^="open-note-"]')).toContainText("waiting for the limit");
    await setPrice(page, px, 1435); // still under the limit
    expect(savedOrders(puts).length).toBe(1);
    await setPrice(page, px, 1460); // back over it: sells at the limit, not at 1,460 and not at 1,420
    await expect.poll(() => savedOrders(puts).length, { timeout: 15_000 }).toBe(0);
    expect(savedLog(puts).find((o) => o.status === "filled")).toMatchObject({ qty: 10, price: 1440 });
  });

  test("a stop-loss whose shares are gone is cancelled when it fires, with the reason, and no cash appears", async ({ page }) => {
    const { puts, px } = await openApp(page, "/app/watchlist", account({ cash: 5000, holdings: {}, openOrders: [order({ qty: 4, limitPrice: 1480 })] }));
    await recordAdded(page);
    await setPrice(page, px, 1470);
    await sawAdded(page, /Stop-loss sell 4 RELIANCE was cancelled when it triggered: you no longer hold enough/);
    await expect.poll(() => savedOrders(puts).length, { timeout: 15_000 }).toBe(0);
    expect(lastPut(puts)?.cash).toBe(5000);
    expect(savedLog(puts).find((o) => o.status === "cancelled")).toMatchObject({ reason: "you no longer hold enough" });
    await page.getByTestId("nav-orders").click();
    await page.getByTestId("orders-tab-executed").click();
    await expect(page.locator('[data-testid^="log-reason-"]').first()).toContainText("Cancelled: you no longer hold enough");
  });

  test("a sale that leaves fewer shares reduces both orders of a pair", async ({ page }) => {
    // 10 held, a pair covering 10, and a resting limit sale of 4 at 1,520 (resting limit orders do not set shares aside): when it fills, 6 are left
    const limit = { symbol: "RELIANCE", side: "sell", qty: 4, limitPrice: 1520, time: "10:00:00 am", orderType: "LIMIT", placedDate: "2026-11-11" };
    const { puts, px } = await openApp(page, "/app/watchlist", account({ holdings: held, openOrders: [limit, order({ pairId: "p1" }), order({ pairId: "p1", trigger: "above", limitPrice: 1700 })] }));
    await recordAdded(page);
    await setPrice(page, px, 1525);
    await sawAdded(page, /was reduced to 6 to match the 6 you now hold/);
    await expect.poll(() => savedOrders(puts).map((o) => o.qty).sort(), { timeout: 15_000 }).toEqual([6, 6]);
    expect(Object.values(lastPut(puts)?.holdings ?? {})[0]).toMatchObject({ qty: 6 });
  });
});

test.describe("on the next visit, from the candles", () => {
  const candles = (bars: number[][]) => async (p: Page) => {
    await p.route("**/api/candles**", (r) => r.fulfill({ json: { source: "live", bars } }));
  };
  const seed = (o: Record<string, unknown>[]) => account({ holdings: held, openOrders: o });

  test("an SL-M stop-loss fills at the first candle that crossed the trigger, labelled simulated, and its pair is cancelled", async ({ page }) => {
    const { puts } = await openApp(
      page,
      "/app/orders",
      seed([order({ placedAtMs: earlier, pairId: "p1" }), order({ placedAtMs: earlier, pairId: "p1", trigger: "above", limitPrice: 1700 })]),
      candles([bar("2026-11-09T09:20:00", 1500, 1505, 1390, 1400), bar("2026-11-09T10:30:00", 1470, 1480, 1445, 1450), bar("2026-11-10T11:00:00", 1450, 1455, 1400, 1410)])
    );
    // the 09:20 candle was before the order existed; the 10:30 candle fell through 1,450
    await page.getByTestId("orders-tab-executed").click();
    const row = page.locator('[data-testid^="log-order-"]').filter({ hasText: "Filled at" }).first();
    await expect(row).toContainText("SELL 10 RELIANCE", { timeout: 20_000 });
    await expect(row).toContainText("Filled at ₹1,450.00");
    await expect(row.locator('[data-testid^="simulated-"]')).toContainText("Simulated");
    await expect.poll(() => savedOrders(puts).length, { timeout: 15_000 }).toBe(0);
    expect(savedLog(puts).find((o) => o.status === "cancelled")?.reason).toContain("the other order of its pair");
    expect(lastPut(puts)?.cash).toBe(1_000_000 + 10 * 1450);
  });

  test("SL-M: a candle that opened under the trigger fills at its open (the gap)", async ({ page }) => {
    const { puts } = await openApp(page, "/app/orders", seed([order({ placedAtMs: earlier })]), candles([bar("2026-11-10T09:15:00", 1420, 1430, 1410, 1415)]));
    await expect.poll(() => savedLog(puts).find((o) => o.status === "filled")?.price, { timeout: 20_000 }).toBe(1420);
  });

  test("SL gap rule: a candle that opened under the limit does not sell; the order waits, and the page says so", async ({ page }) => {
    // (the market itself is under the limit too, as the candles say; at the default 1,500 the live price would be over the limit and the order would sell at it)
    const under = candles([bar("2026-11-10T09:15:00", 1420, 1430, 1410, 1415), bar("2026-11-10T09:20:00", 1415, 1425, 1405, 1410)]);
    const { puts } = await openApp(page, "/app/orders", seed([order({ placedAtMs: earlier, stopLimit: 1440 })]), async (p) => {
      await under(p);
      await p.route("**/api/market-data?asset=equity", (r) => r.fulfill({ json: { RELIANCE: { price: 1410, prevClose: 1490 }, TCS: { price: 4200, prevClose: 4100 }, NIFTY50: { price: 25250, prevClose: 25200 } } }));
    });
    await recordAdded(page);
    await expect.poll(() => savedOrders(puts)[0]?.workingSince, { timeout: 20_000 }).toEqual(expect.any(Number));
    expect(savedLog(puts).filter((o) => o.status === "filled")).toEqual([]);
    expect(savedOrders(puts).length).toBe(1);
    await page.getByTestId("orders-tab-gtt").click();
    await expect(page.locator('[data-testid^="open-note-"]')).toContainText("waiting for the limit");
  });

  test("SL gap rule: a gap under the limit and a later candle that reaches the limit sells at the limit, never below it", async ({ page }) => {
    const { puts } = await openApp(page, "/app/orders", seed([order({ placedAtMs: earlier, stopLimit: 1440 })]), candles([bar("2026-11-10T09:15:00", 1420, 1430, 1410, 1415), bar("2026-11-10T09:30:00", 1425, 1445, 1420, 1443)]));
    await expect.poll(() => savedLog(puts).find((o) => o.status === "filled")?.price, { timeout: 20_000 }).toBe(1440);
    expect(savedLog(puts).find((o) => o.status === "filled")?.simulated).toBe(true);
  });

  test("a stop-loss whose shares are gone is cancelled with the reason when the candles say it fired", async ({ page }) => {
    const { puts } = await openApp(page, "/app/orders", account({ cash: 5000, holdings: {}, openOrders: [order({ placedAtMs: earlier, qty: 4 })] }), candles([bar("2026-11-10T09:15:00", 1500, 1505, 1440, 1450)]));
    await expect.poll(() => savedLog(puts).find((o) => o.status === "cancelled")?.reason, { timeout: 20_000 }).toBe("you no longer hold enough");
    expect(lastPut(puts)?.cash).toBe(5000);
    expect(savedOrders(puts).length).toBe(0);
  });

  test("it stays open when no candle crossed", async ({ page }) => {
    const { puts } = await openApp(page, "/app/orders", seed([order({ placedAtMs: earlier })]), candles([bar("2026-11-10T11:00:00", 1480, 1490, 1460, 1470)]));
    await page.waitForTimeout(6000);
    await page.getByTestId("orders-tab-gtt").click();
    await expect(page.locator('[data-testid^="open-order-"]')).toHaveCount(1);
    expect(savedLog(puts).filter((o) => o.status === "filled")).toEqual([]);
  });
});

test.describe("the portfolio rows", () => {
  test("Add stop-loss and Add target open the same screen, on that choice, with the quantity held filled in; 44px hit areas", async ({ page }) => {
    await openApp(page, "/app/portfolio", account({ holdings: held }));
    const stop = page.getByTestId("pf-stop-RELIANCE");
    const target = page.getByTestId("pf-target-RELIANCE");
    await expect(stop).toHaveCount(0); // they are in the sheet a row opens
    await page.getByTestId("pf-open-RELIANCE").click();
    await expect(stop).toBeVisible();
    for (const b of [stop, target]) expect(await b.evaluate((e) => Math.max(e.getBoundingClientRect().height, parseFloat(getComputedStyle(e, "::after").height) || 0))).toBeGreaterThanOrEqual(43.5);
    await stop.click();
    await expect(page).toHaveURL(/act=order&s=RELIANCE&side=sell&q=10&m=stoploss/);
    await expect(page.getByTestId("mode-stoploss")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("order-qty")).toHaveValue("10");
    await expect(page.getByTestId("order-trigger")).toBeVisible();
    await page.getByTestId("action-back").click();
    await page.getByTestId("pf-open-RELIANCE").click();
    await target.click();
    await expect(page).toHaveURL(/m=target/);
    await expect(page.getByTestId("mode-target")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("order-qty")).toHaveValue("10");
  });

  test("a target added to a stop-loss on the same shares is paired with it, and the row says so", async ({ page }) => {
    const { puts } = await openApp(page, "/app/portfolio", account({ holdings: held, openOrders: [order()] }));
    await expect(page.getByTestId("pf-exits-RELIANCE")).toContainText("Stop-loss ₹1,450.00");
    await page.getByTestId("pf-open-RELIANCE").click();
    await page.getByTestId("pf-target-RELIANCE").click();
    await expect(page.getByTestId("order-will-pair")).toContainText("paired with your stop-loss at ₹1,450.00");
    await page.getByTestId("order-trigger").fill("1600");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-line").last()).toContainText("a pair");
    await expect.poll(() => savedOrders(puts).length).toBe(2);
    const [a, b] = savedOrders(puts);
    expect(a.pairId).toBeTruthy();
    expect(a.pairId).toBe(b.pairId);
    await page.getByTestId("action-done").click();
    await expect(page.getByTestId("pf-exits-RELIANCE")).toContainText("a pair: one cancels the other");
  });

  test("a contract has no stop-loss buttons (that is a later phase)", async ({ page }) => {
    await openApp(page, "/app/portfolio?tab=positions", account({ holdings: { [makeContractId({ underlying: "NIFTY50", expiry: "2026-11-17", strike: 25250, type: "CE" })]: { qty: 65, avgPrice: 120 } } }));
    await expect(page.locator('[data-testid^="pf-row-"]').first()).toBeVisible();
    await page.locator('[data-testid^="pf-open-"]').first().click();
    await expect(page.locator('[data-testid^="pf-exit-"]')).toHaveCount(1); // the sheet is open, with Exit and Add
    await expect(page.locator('[data-testid^="pf-stop-"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="pf-target-"]')).toHaveCount(0);
  });
});
