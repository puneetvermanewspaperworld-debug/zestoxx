import { test, expect, type Page } from "@playwright/test";
import { simulateChain } from "../lib/options";
import { makeContractId } from "../lib/contract";
import { account, lastPut, openApp, phone } from "./action-helpers";
import { gotoHydrated } from "./hydrate";

/**
 * The position screens, and the Portfolio and Orders pages:
 *  - the option position screen has Exit | Add | Stop-loss | Target as a share's has, a GTT row, and "View chart" (not "Chart") leading to the contract's chart; a stop-loss or a
 *    target on a contract triggers on its premium, in whole lots (lots x the lot size), and is saved as a GTT order on the contract; the contract's chart screen leads to it;
 *  - the open tab of Portfolio and of Orders is in the address, so a reload, a shared link and Back keep it;
 *  - a swipe sideways anywhere under the tab strip changes the tab, as on the Watchlist page, without fighting the scroll, the taps or the reduced-motion setting.
 * The mocked clock is Wed 11 Nov 2026, 13:50 IST.
 */
const EXPIRY = "2026-11-26";
const raw = simulateChain("NIFTY50", 25250, EXPIRY, new Date("2026-11-11T08:20:00Z"));
for (const r of raw.rows) {
  r.call.key = `NSE_FO|C${r.strike}`;
  r.put.key = `NSE_FO|P${r.strike}`;
}
const chain = { ...raw, source: "live", expiry: EXPIRY, expiries: [EXPIRY] };
const row = chain.rows.find((r) => r.strike === 25250)!;
const LOT = chain.lotSize;
const PREMIUM = row.call.ltp;
const KEY = row.call.key as string;
const callId = makeContractId({ underlying: chain.underlying, expiry: EXPIRY, strike: 25250, type: "CE", key: KEY });
const HELD = () => account({ holdings: { [callId]: { qty: 2 * LOT, avgPrice: 50 } } });
const position = (extra = "") => `/app/portfolio?tab=positions&act=option&u=NIFTY50&x=${EXPIRY}&k=25250&t=CE&side=sell&p=1${extra}`;
const bars = (n = 50) =>
  Array.from({ length: n }, (_, i) => {
    const t = Date.UTC(2026, 10, 11, 3, 45 + i * 5);
    const c = PREMIUM + Math.sin(i / 5) * 2;
    return [t, c - 0.2, c + 0.6, c - 0.7, c, 1000 + i * 10, 400_000 + i * 120];
  });

async function open(page: Page, path: string, blob = HELD()) {
  return openApp(page, path, blob, async (p) => {
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: chain }));
    await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: [EXPIRY], lot: LOT } }));
    await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    await p.route("**/api/option-marks**", (r) => r.fulfill({ json: { source: "live", marks: { [KEY]: PREMIUM } } }));
    await p.route("**/api/candles**", (r) => r.fulfill({ json: { source: "live", symbol: KEY, interval: "5m", range: "1D", bars: bars() } }));
  });
}
const orders = (puts: Record<string, unknown>[]) => (lastPut(puts)?.openOrders ?? []) as { symbol: string; side: string; qty: number; limitPrice: number; trigger: string; orderType: string; pairId?: string }[];

test.describe("the option position screen", () => {
  test.use(phone());

  test("it has Exit, Add, Stop-loss and Target, a GTT row, and View chart", async ({ page }) => {
    await open(page, position());
    await expect(page.getByTestId("action-label")).toHaveText("Exit");
    for (const id of ["pos-exit", "pos-add", "pos-stoploss", "pos-target"]) await expect(page.getByTestId(id)).toBeVisible();
    await expect(page.getByTestId("pos-chart")).toHaveText("View chart");
    await page.getByTestId("more-options-toggle").click();
    await expect(page.getByTestId("open-gtt")).toBeVisible();
    // a contract can be exited as before: Exit sells every lot, Add buys one
    await page.getByTestId("pos-add").click();
    await expect(page.getByTestId("order-lots")).toHaveValue("1");
    await page.getByTestId("pos-exit").click();
    await expect(page.getByTestId("order-lots")).toHaveValue("2");
  });

  test("a stop-loss on the premium: whole lots, saved as an order on the contract", async ({ page }) => {
    const { puts } = await open(page, position());
    await page.getByTestId("pos-stoploss").click();
    await expect(page.getByTestId("action-label")).toHaveText("Stop-loss");
    await expect(page.getByTestId("order-lots")).toHaveValue("2"); // every lot held
    await expect(page.getByTestId("exit-note")).toContainText("only while Zestoxx is open");
    await page.getByTestId("order-lots").fill("1");
    await page.getByTestId("order-trigger").fill((PREMIUM * 0.5).toFixed(2));
    await expect(page.getByTestId("order-away")).toContainText("below the premium now");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-status")).toHaveText("Stop-loss placed");
    await expect(page.getByTestId("result-line").first()).toContainText("sell 1 lot");
    await expect(page.getByTestId("result-validity")).toContainText("only while Zestoxx is open");
    await expect.poll(() => orders(puts).length).toBe(1);
    const o = orders(puts)[0];
    expect(o).toMatchObject({ symbol: callId, side: "sell", qty: LOT, orderType: "GTT", trigger: "below" });
    expect(o.limitPrice).toBeCloseTo(PREMIUM * 0.5, 1);
    expect(lastPut(puts)?.holdings?.[callId].qty).toBe(2 * LOT); // nothing is sold yet
    // the order is on the GTT list under the contract's name
    await page.getByTestId("result-orders").click();
    await expect(page).toHaveURL(/\/app\/orders\?tab=gtt$/);
    await expect(page.getByTestId("orders-tab-gtt")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("phone-orders")).toContainText("25250 CE");
  });

  test("a target, with a stop-loss as its pair", async ({ page }) => {
    const { puts } = await open(page, position("&m=target"));
    await expect(page.getByTestId("action-label")).toHaveText("Target");
    await page.getByTestId("order-trigger").fill((PREMIUM * 2).toFixed(2));
    await page.getByTestId("order-pair").fill((PREMIUM * 0.5).toFixed(2));
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-status")).toHaveText("Target placed");
    await expect(page.getByTestId("phone-app").or(page.locator("body"))).toContainText("The two are a pair");
    await expect.poll(() => orders(puts).length).toBe(2);
    const [a, b] = orders(puts);
    expect(a.pairId).toBeTruthy();
    expect(a.pairId).toBe(b.pairId);
    expect([a.trigger, b.trigger].sort()).toEqual(["above", "below"]);
    expect(a.qty).toBe(2 * LOT);
  });

  test("a trigger on the wrong side, a missing one, and more lots than held are refused with the reason", async ({ page }) => {
    const { puts } = await open(page, position("&m=stoploss"));
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("order-error")).toContainText("Enter a trigger premium above 0");
    await page.getByTestId("order-trigger").fill((PREMIUM * 2).toFixed(2));
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("order-error")).toContainText("must be below the price now");
    await page.getByTestId("order-trigger").fill((PREMIUM * 0.5).toFixed(2));
    await page.getByTestId("order-lots").fill("3");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("order-error")).toContainText("You hold");
    await page.getByTestId("order-lots").fill("0");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("order-error")).toContainText("whole number of lots");
    expect(orders(puts)).toHaveLength(0);
  });

  test("lots already set aside by a stop-loss are shown, and a second order cannot cover them", async ({ page }) => {
    const seeded = { symbol: callId, side: "sell", qty: 2 * LOT, limitPrice: +(PREMIUM * 0.5).toFixed(2), time: "10:00:00", orderType: "GTT", placedDate: "2026-11-11", trigger: "below", placedAtMs: Date.parse("2026-11-11T09:00:00+05:30") };
    const { puts } = await open(page, position("&m=target"), account({ holdings: { [callId]: { qty: 2 * LOT, avgPrice: 50 } }, openOrders: [seeded] }));
    await expect(page.getByTestId("pos-exits")).toContainText("Stop-loss");
    await expect(page.getByTestId("funds-reserved")).toHaveText(String(2 * LOT));
    // (a target for every lot would be paired with that stop-loss, as a share's is; one for a single lot is a different size, so it has nothing free to cover)
    await page.getByTestId("order-lots").fill("1");
    await page.getByTestId("order-trigger").fill((PREMIUM * 2).toFixed(2));
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("order-error")).toBeVisible();
    expect(puts.filter((p) => ((p as { openOrders?: unknown[] }).openOrders ?? []).length > 1)).toHaveLength(0);
  });

  test("the GTT row opens the GTT screen on the contract, in lots", async ({ page }) => {
    const { puts } = await open(page, position());
    await page.getByTestId("more-options-toggle").click();
    await page.getByTestId("open-gtt").click();
    await expect(page.getByTestId("action-label")).toHaveText("Create GTT");
    await expect(page.getByTestId("action-symbol")).toContainText("25250 CE");
    await expect(page.getByTestId("gtt-contract-side")).toBeVisible();
    await expect(page.getByTestId("gtt-contract-note")).toContainText("only while Zestoxx is open");
    await expect(page.getByTestId("gtt-learn")).toHaveCount(0); // (the candle catch-up it describes is for shares)
    await page.getByTestId("gtt-trigger").fill((PREMIUM * 1.5).toFixed(2));
    await page.getByTestId("gtt-qty").fill("1");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-status")).toHaveText("GTT created");
    await expect(page.getByTestId("result-line")).toContainText("1 lot");
    await expect.poll(() => orders(puts).length).toBe(1);
    expect(orders(puts)[0]).toMatchObject({ symbol: callId, side: "sell", qty: LOT, orderType: "GTT" });
  });

  test("View chart opens the contract's chart, and the chart is not blank", async ({ page }) => {
    await open(page, position());
    await page.getByTestId("pos-chart").click();
    await expect(page.getByTestId("action-symbol")).toContainText("25250 CE");
    const plot = page.getByTestId("contract-chart-plot");
    await expect(plot.locator("canvas").first()).toBeVisible();
    const b = (await plot.boundingBox())!;
    expect(b.height).toBeGreaterThan(200);
    // the candles are drawn: the canvas has painted pixels that are not one colour
    const varied = await plot.locator("canvas").first().evaluate((c) => {
      const cv = c as HTMLCanvasElement;
      const ctx = cv.getContext("2d");
      if (!ctx) return true; // (a canvas that is not 2d cannot be read back here)
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      const seen = new Set<number>();
      for (let i = 0; i < d.length && seen.size < 4; i += 4 * 97) seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
      return seen.size > 2;
    });
    expect(varied).toBe(true);
  });

  test("the contract's chart screen leads to Stop-loss and Target once a lot is held, and not before", async ({ page }) => {
    await open(page, `/app/options?act=ochart&u=NIFTY50&x=${EXPIRY}&k=25250&t=CE`, account());
    await expect(page.getByTestId("contract-chart-exits")).toBeDisabled();
    await gotoHydrated(page, `/app/options?act=ochart&u=NIFTY50&x=${EXPIRY}&k=25250&t=CE`);
    await open(page, `/app/options?act=ochart&u=NIFTY50&x=${EXPIRY}&k=25250&t=CE`, HELD());
    await expect(page.getByTestId("contract-chart-exits")).toBeEnabled();
    await page.getByTestId("contract-chart-exits").click();
    await expect(page.getByTestId("action-label")).toHaveText("Stop-loss");
    await expect(page.getByTestId("order-trigger")).toBeVisible();
  });
});

test.describe("a share's position screen", () => {
  test.use(phone());
  test("calls the link View chart", async ({ page }) => {
    await openApp(page, "/app/portfolio?tab=positions&act=order&s=RELIANCE&side=sell&p=1", account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1520 } } }));
    await expect(page.getByTestId("pos-chart")).toHaveText("View chart");
  });
});

test.describe("the open tab is in the address", () => {
  test.use(phone());

  test("Portfolio: choosing a tab writes it, and a reload, a shared link and Back keep it", async ({ page }) => {
    await open(page, "/app/portfolio", HELD());
    await expect(page.getByTestId("pf-tab-holdings")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("pf-tab-positions").click();
    await expect(page).toHaveURL(/[?&]tab=positions/);
    await page.reload();
    await expect(page.getByTestId("pf-tab-positions")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("pf-rows-positions")).toBeVisible();
    // a position's screen opens over it and closes back to the same tab
    await page.getByTestId("pf-open-NIFTY 26 NOV 25250 CE").or(page.locator('[data-testid^="pf-open-"]').first()).click();
    await expect(page.getByTestId("action-screen")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("pf-tab-positions")).toHaveAttribute("aria-selected", "true");
    // a shared link opens on the tab it names, and an unknown name opens the first
    await gotoHydrated(page, "/app/portfolio?tab=holdings");
    await expect(page.getByTestId("pf-tab-holdings")).toHaveAttribute("aria-selected", "true");
    await gotoHydrated(page, "/app/portfolio?tab=nonsense");
    await expect(page.getByTestId("pf-tab-holdings")).toHaveAttribute("aria-selected", "true");
  });

  test("Orders: the tab survives a reload and a shared link; Alerts still goes to its own page", async ({ page }) => {
    await open(page, "/app/orders", HELD());
    await expect(page.getByTestId("orders-tab-open")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("orders-tab-gtt").click();
    await expect(page).toHaveURL(/[?&]tab=gtt/);
    await page.reload();
    await expect(page.getByTestId("orders-tab-gtt")).toHaveAttribute("aria-selected", "true");
    await gotoHydrated(page, "/app/orders?tab=executed");
    await expect(page.getByTestId("orders-tab-executed")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("orders-tab-alerts").click();
    await expect(page).toHaveURL(/\/app\/my-alerts/);
  });
});

/** a finger through Chrome's own touch input */
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", pts: { x: number; y: number; id: number }[] = []) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts });
  let at = { x: 0, y: 0 };
  return {
    down: async (x: number, y: number) => ((at = { x, y }), send("touchStart", [{ x, y, id: 1 }])),
    to: async (x: number, y: number, steps = 8) => {
      const from = at;
      for (let i = 1; i <= steps; i++) await send("touchMove", [{ x: from.x + ((x - from.x) * i) / steps, y: from.y + ((y - from.y) * i) / steps, id: 1 }]);
      at = { x, y };
    },
    up: async () => send("touchEnd"),
    done: () => cdp.detach(),
  };
}
async function swipe(page: Page, pager: string, dx: number, dy = 0, startX?: number) {
  const b = (await page.getByTestId(pager).boundingBox())!;
  const x0 = startX ?? b.x + b.width / 2 - dx / 2;
  const y0 = b.y + Math.min(60, b.height / 2);
  const f = await finger(page);
  await f.down(x0, y0);
  await f.to(x0 + dx, y0 + dy);
  await f.up();
  await f.done();
  await page.waitForTimeout(500);
}
const selected = (page: Page) => page.locator('[role="tab"][aria-selected="true"]').innerText();

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`the tab swipe: ${w}x${h}`, () => {
    test.use(phone(w, h));

    test("Portfolio: a swipe changes Holdings and Positions, does not wrap, ignores a vertical drag and the screen's edge, and a tap still works", async ({ page }) => {
      await open(page, "/app/portfolio?tab=holdings", HELD());
      expect(await selected(page)).toContain("Holdings");
      await swipe(page, "pf-swipe-pager", -160);
      expect(await selected(page)).toContain("Positions");
      await expect(page).toHaveURL(/tab=positions/);
      await swipe(page, "pf-swipe-pager", -160); // no tab beyond the last: it springs back
      expect(await selected(page)).toContain("Positions");
      await swipe(page, "pf-swipe-pager", 160, 0);
      expect(await selected(page)).toContain("Holdings");
      await expect(page).toHaveURL(/tab=holdings/);
      // mostly vertical, short, and from the screen's edge: nothing
      await swipe(page, "pf-swipe-pager", -50, 120);
      expect(await selected(page)).toContain("Holdings");
      await swipe(page, "pf-swipe-pager", -40);
      expect(await selected(page)).toContain("Holdings");
      await swipe(page, "pf-swipe-pager", -160, 0, 10);
      expect(await selected(page)).toContain("Holdings");
      // no sideways scroll on the page
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      // the tabs still work by tap, and a position row still opens its screen
      await page.getByTestId("pf-tab-positions").click();
      expect(await selected(page)).toContain("Positions");
      await page.locator('[data-testid^="pf-open-"]').first().click();
      await expect(page.getByTestId("action-screen")).toBeVisible();
    });

    test("Orders: a swipe goes through Open, Executed and GTT and back", async ({ page }) => {
      await open(page, "/app/orders", HELD());
      expect(await selected(page)).toContain("Open");
      await swipe(page, "orders-swipe-pager", -160);
      expect(await selected(page)).toContain("Executed");
      await swipe(page, "orders-swipe-pager", -160);
      expect(await selected(page)).toContain("GTT");
      await expect(page).toHaveURL(/tab=gtt/);
      await swipe(page, "orders-swipe-pager", 160);
      expect(await selected(page)).toContain("Executed");
      await swipe(page, "orders-swipe-pager", 160);
      expect(await selected(page)).toContain("Open");
      await swipe(page, "orders-swipe-pager", 160); // no tab before the first
      expect(await selected(page)).toContain("Open");
    });

    test("with reduced motion the tab changes and nothing follows the finger", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, "/app/portfolio?tab=holdings", HELD());
      const b = (await page.getByTestId("pf-swipe-pager").boundingBox())!;
      const f = await finger(page);
      await f.down(b.x + b.width / 2 + 80, b.y + 60);
      await f.to(b.x + b.width / 2 - 20, b.y + 60, 6);
      const moved = await page.getByTestId("pf-swipe-pager").locator("> div").evaluate((e) => getComputedStyle(e).transform);
      expect(moved).toBe("none");
      await f.to(b.x + b.width / 2 - 80, b.y + 60, 4);
      await f.up();
      await f.done();
      await page.waitForTimeout(400);
      expect(await selected(page)).toContain("Positions");
    });
  });
}
