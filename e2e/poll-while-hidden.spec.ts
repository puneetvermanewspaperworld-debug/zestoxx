import { test, expect, type Page } from "@playwright/test";
import { makeContractId } from "../lib/contract";
import { bsm } from "../lib/fno/pricing";
import { simulateChain, type OptionChain } from "../lib/options";
import { account, lastPut, openApp, phone, recordAdded, sawAdded } from "./action-helpers";
import { gotoHydrated, hydrated } from "./hydrate";

/**
 * What only a screen shows (a row sheet's day range and depth, a contract's quote and its chain, the held options' marks, the F&O snapshot) is not asked while the
 * tab is hidden, and is asked at once when the tab is shown again. What can fill an order or fire an alert is not part of that: with those screens open and the tab
 * hidden for a minute, a stop-loss, a target and a price alert still fire on the prices of the moment the tab came back, as they did before.
 * The market and the server are mocked; the page's clock is the open market of Wed 11 Nov 2026, 13:50 IST, and is moved by hand.
 */
test.use(phone());

const setVisibility = (page: Page, state: "hidden" | "visible") =>
  page.evaluate((s) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => s === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);

const EXPIRIES = ["2026-11-12", "2026-11-19", "2026-11-26"];
const liveChain = (): OptionChain => {
  const c = simulateChain("NIFTY50", 25250, EXPIRIES[0], new Date("2026-11-11T08:20:00Z"));
  for (const r of c.rows) {
    r.call.key = `NSE_FO|C${r.strike}`;
    r.put.key = `NSE_FO|P${r.strike}`;
  }
  return { ...c, source: "live", expiry: EXPIRIES[0], expiries: EXPIRIES } as OptionChain;
};
const justBefore = Date.parse("2026-11-11T13:49:45+05:30");
const gtt = (o: Record<string, unknown>) => ({ symbol: "RELIANCE", side: "sell", qty: 5, limitPrice: 1450, time: "10:00:00 am", orderType: "GTT", placedDate: "2026-11-11", trigger: "below", placedAtMs: justBefore, ...o });

test("a row sheet's day range and depth: not asked while the tab is hidden, asked at once when it is shown, and a stop-loss, a target and an alert still fire", async ({ page }) => {
  let detail = 0;
  const { px, puts } = await openApp(
    page,
    "/app/watchlist",
    account({
      holdings: { RELIANCE: { qty: 10, avgPrice: 1400 }, TCS: { qty: 5, avgPrice: 4000 } },
      openOrders: [gtt({ id: 9101, symbol: "RELIANCE", qty: 10, limitPrice: 1450, trigger: "below" }), gtt({ id: 9102, symbol: "TCS", limitPrice: 4300, trigger: "above" })],
      alerts: [{ id: "a1", symbol: "TCS", condition: "above", target: 4300, createdAt: "10:00:00 am" }],
    }),
    async (p) => {
      await p.route("**/api/symbol-detail**", (r) => {
        detail++;
        return r.fulfill({ json: { source: "unavailable" } });
      });
    }
  );
  await page.getByTestId("wl-open-TCS").click();
  await expect(page.getByTestId("symbol-sheet")).toBeVisible();
  await expect.poll(() => detail, { message: "the sheet asked for the day range" }).toBeGreaterThan(0);
  const shown = detail;
  await page.clock.runFor(11_000); // the sheet asks every 5 s while it is shown
  await expect.poll(() => detail, { message: "and goes on asking while the tab is shown" }).toBeGreaterThan(shown);

  await setVisibility(page, "hidden");
  await page.waitForTimeout(300);
  const hiddenAt = detail;
  px.RELIANCE = 1440; // below the stop-loss
  px.TCS = 4310; // above the target and the alert
  await page.clock.runFor(60_000);
  await page.waitForTimeout(300);
  expect(detail - hiddenAt, "no request for the day range while the tab is hidden").toBe(0);
  expect(lastPut(puts)?.openOrders?.length ?? 2, "nothing fired on a price the tab did not fetch while hidden").toBe(2);

  await recordAdded(page);
  await setVisibility(page, "visible"); // the clock is NOT moved
  await expect.poll(() => detail, { message: "asked the moment the tab is shown", timeout: 3000 }).toBeGreaterThan(hiddenAt);
  await page.clock.runFor(35_000); // the price pull and the checks of resting orders and alerts
  await page.waitForTimeout(400);
  await expect.poll(() => lastPut(puts)?.openOrders?.length, { message: "the stop-loss and the target filled", timeout: 10_000 }).toBe(0);
  const log = (lastPut(puts) as unknown as { orderLog: { symbol: string; side: string; qty: number }[] }).orderLog;
  expect(log.map((o) => `${o.side} ${o.qty} ${o.symbol}`).sort()).toEqual(["sell 10 RELIANCE", "sell 5 TCS"]);
  await sawAdded(page, /TCS/, 10_000); // the alert (and the target) said so
});

test("a contract's sheet: its quote and its chain are not asked while the tab is hidden, and are asked at once when it is shown", async ({ page }) => {
  const chain = liveChain();
  const atm = chain.rows.reduce((a, r) => (Math.abs(r.strike - chain.spot) < Math.abs(a.strike - chain.spot) ? r : a));
  let quote = 0;
  let chains = 0;
  await openApp(page, "/app/options", account(), async (p) => {
    await p.route("**/api/options-chain**", (r) => {
      chains++;
      return r.fulfill({ json: chain });
    });
    await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: EXPIRIES, lot: 65 } }));
    await p.route("**/api/option-quote**", (r) => {
      quote++;
      return r.fulfill({ json: { source: "unavailable" } });
    });
  });
  await page.getByTestId(`chain-ce-${atm.strike}`).click();
  await expect.poll(() => quote, { message: "the sheet asked for the contract's quote" }).toBeGreaterThan(0);
  await page.clock.runFor(31_000);
  await expect.poll(() => chains, { message: "the chain goes on being asked while the tab is shown" }).toBeGreaterThan(1);

  await setVisibility(page, "hidden");
  await page.waitForTimeout(300);
  const q0 = quote;
  const c0 = chains;
  await page.clock.runFor(120_000);
  await page.waitForTimeout(300);
  expect(quote - q0, "no contract quote while the tab is hidden").toBe(0);
  expect(chains - c0, "no chain while the tab is hidden").toBe(0);

  await setVisibility(page, "visible");
  await expect.poll(() => quote, { message: "the quote is asked at once", timeout: 3000 }).toBeGreaterThan(q0);
  await expect.poll(() => chains, { message: "the chain is asked at once", timeout: 3000 }).toBeGreaterThan(c0);
});

test("the marks of a held option: not asked while the tab is hidden, asked at once when it is shown", async ({ page }) => {
  const id = makeContractId({ underlying: "NIFTY50", expiry: EXPIRIES[0], strike: 25250, type: "CE", key: "NSE_FO|C25250" });
  let marks = 0;
  await openApp(page, "/app/portfolio", account({ holdings: { [id]: { qty: 65, avgPrice: 100 } } }), async (p) => {
    await p.route("**/api/option-marks**", (r) => {
      marks++;
      return r.fulfill({ json: { source: "unavailable" } });
    });
  });
  await expect.poll(() => marks, { message: "the marks were asked for" }).toBeGreaterThan(0);
  await page.clock.runFor(31_000);
  await expect.poll(() => marks, { message: "and again while the tab is shown" }).toBeGreaterThan(1);
  await setVisibility(page, "hidden");
  await page.waitForTimeout(300);
  const m0 = marks;
  await page.clock.runFor(120_000);
  await page.waitForTimeout(300);
  expect(marks - m0, "no request for marks while the tab is hidden").toBe(0);
  await setVisibility(page, "visible");
  await expect.poll(() => marks, { message: "asked at once", timeout: 3000 }).toBeGreaterThan(m0);
});

test("the F&O analyzer's snapshot: not asked while the tab is hidden, asked at once when it is shown", async ({ page }) => {
  const SPOT = 25255.05;
  const now = "2026-11-11T13:50:00+05:30";
  const T = 5.9 / 365;
  const leg = (type: "CE" | "PE", k: number) => {
    const p = bsm(type, SPOT, k, T, 0.16, 0.065, 0.013).price;
    return { ltp: p, bid: p - 0.5, ask: p + 0.5, oi: 1000, iv: 16, delta: null, gamma: null, theta: null, vega: null, lastTrade: now };
  };
  const chain = [];
  for (let k = 24500; k <= 26000; k += 50) chain.push({ strike: k, ce: leg("CE", k), pe: leg("PE", k) });
  const snap = { asOf: now, feedAsOf: now, source: "live", underlying: "NIFTY", expiry: "2026-11-17", expiries: ["2026-11-17"], spot: SPOT, chainSpot: SPOT, vix: 16, vixPrevClose: 15, vixPercentile: 40, atmIv: 16, lot: 65, step: 50, pcr: 1, chain, indexPE: null };
  let snaps = 0;
  await page.route("**/api/fno/snapshot**", (r) => {
    snaps++;
    return r.fulfill({ json: snap });
  });
  await page.clock.install({ time: new Date(now) });
  await gotoHydrated(page, "/app/fno");
  await page.waitForSelector('[data-testid="priced-at"]', { timeout: 30_000 });
  await hydrated(page.getByTestId("app-content"));
  await page.clock.runFor(11_000);
  await expect.poll(() => snaps, { message: "asked again while the tab is shown" }).toBeGreaterThan(1);

  await setVisibility(page, "hidden");
  await page.waitForTimeout(300);
  const s0 = snaps;
  await page.clock.runFor(120_000);
  await page.waitForTimeout(300);
  expect(snaps - s0, "no snapshot while the tab is hidden").toBe(0);
  await setVisibility(page, "visible");
  await expect.poll(() => snaps, { message: "asked at once", timeout: 3000 }).toBeGreaterThan(s0);
  const s1 = snaps;
  await page.clock.runFor(11_000);
  await expect.poll(() => snaps, { message: "and then at its own pace again" }).toBeGreaterThan(s1);
});
