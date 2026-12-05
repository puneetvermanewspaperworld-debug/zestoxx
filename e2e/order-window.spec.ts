import { test, expect, type Page } from "@playwright/test";
import { account, lastPut, openApp, openSheet, phone, type PortfolioBlob } from "./action-helpers";
import { hydrated } from "./hydrate";

/**
 * The order history an account keeps is 500 orders (ORDER_LOG_LIMIT in lib/orders.ts), and the Orders page lists the newest 100 of them first
 * (ORDER_LIST_PAGE), with a button for the rest. The saved portfolio is mocked at the network.
 */
const LIMIT = 500;
const PAGE = 100;

type Fill = { id: number; symbol: string; side: "buy" | "sell"; qty: number; price: number; mode: "market"; time: string; orderType: "MARKET"; status: "filled"; date: string };
/** n filled orders, newest first, in whole round trips of different symbols (so a journal built from them has trades); the quantity is the age rank: the oldest has qty 1 */
function history(n: number): Fill[] {
  const syms = ["TCS", "INFY", "SBIN", "RELIANCE", "HDFCBANK", "TATAMOTORS"];
  return Array.from({ length: n }, (_, i) => {
    const k = n - 1 - i; // 0 = oldest
    const trip = Math.floor(k / 2);
    const day = new Date(Date.UTC(2026, 10, 2) + Math.floor(k / 2) * 86_400_000).toISOString().slice(0, 10);
    return { id: 1000 + k, symbol: syms[trip % syms.length], side: k % 2 === 0 ? "buy" : "sell", qty: k + 1, price: 100 + (trip % 40) + (k % 2 === 0 ? 0 : (trip % 7) - 3), mode: "market", time: `10:${String(k % 60).padStart(2, "0")}:${String(Math.floor(k / 60) % 60).padStart(2, "0")} AM`, orderType: "MARKET", status: "filled", date: day };
  });
}
const held = (n: number): PortfolioBlob => account({ orderLog: history(n), holdings: { RELIANCE: { qty: 10, avgPrice: 1400 } } });

async function noSideways(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}
/** the visible buttons, links and fields of the page under 44 px (a target with a larger hit area is measured by it) */
const smallControls = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const roots = [document.querySelector('[data-testid="app-content"]'), document.querySelector('[data-testid="bottom-nav"]')];
    for (const root of roots) {
      if (!root) continue;
      for (const el of root.querySelectorAll<HTMLElement>("button, a[href], select, input:not([type=checkbox]):not([type=radio]), textarea, [role=tab], [role=radio], [role=switch]")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const ps = getComputedStyle(el, "::after");
        const hasHit = ps.content !== "none" && ps.position === "absolute";
        const w = hasHit ? Math.max(r.width, parseFloat(ps.width) || 0) : r.width;
        const h = hasHit ? Math.max(r.height, parseFloat(ps.height) || 0) : r.height;
        if (h < 43.5 || w < 43.5) out.push(`${el.getAttribute("data-testid") ?? el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 24)} ${Math.round(w)}x${Math.round(h)}`);
      }
    }
    return out;
  });

test.describe("the history is trimmed to the limit, on the way out", () => {
  test.use(phone());

  test("499 orders, then one more makes 500, then one more keeps 500 and the oldest is gone", async ({ page }) => {
    const { puts } = await openApp(page, "/app/watchlist?act=order&s=RELIANCE&side=buy&q=1", account({ orderLog: history(LIMIT - 1) }));
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-status")).toHaveText("Order filled");
    await expect.poll(() => lastPut(puts)?.orderLog?.length).toBe(LIMIT);
    let log = lastPut(puts)!.orderLog as Fill[];
    expect(log[0]).toMatchObject({ symbol: "RELIANCE", side: "buy", qty: 1 }); // the new one is first
    expect(log[LIMIT - 1]).toMatchObject({ qty: 1, symbol: "TCS" }); // the oldest of the seed is still the last
    expect(log[1].qty).toBe(LIMIT - 1); // behind it, the seed's newest

    await page.getByTestId("action-done").click();
    await openSheet(page, "RELIANCE");
    await page.getByTestId("sheet-buy").click();
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-status")).toHaveText("Order filled");
    await expect.poll(() => (lastPut(puts)!.orderLog as Fill[]).filter((o) => o.id > 1e12).length).toBe(2); // (the seed's ids are small; a new order's is a timestamp)
    log = lastPut(puts)!.orderLog as Fill[];
    expect(log).toHaveLength(LIMIT);
    expect(log.slice(0, 2).every((o) => o.id > 1e12)).toBe(true);
    expect(log.some((o) => o.symbol === "TCS" && o.qty === 1)).toBe(false); // the oldest dropped off
    expect(log[LIMIT - 1]).toMatchObject({ qty: 2 }); // and the next oldest is the last now
  });
});

test.describe("on a phone with 500 orders", () => {
  test.use(phone());

  test("Orders > Executed lists the newest 100 and a button for the rest; the button shows all 500 and goes away", async ({ page }) => {
    await openApp(page, "/app/orders?tab=executed", held(LIMIT));
    const cards = page.locator('[data-testid="phone-orders"] [role="tabpanel"] ul > li');
    await expect(cards).toHaveCount(PAGE);
    await expect(cards.first()).toContainText("RELIANCE"); // the newest of the seed is first
    await expect(page.getByTestId("show-older")).toHaveText(`Show older orders (${LIMIT - PAGE} more)`);
    expect((await page.getByTestId("show-older").boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    expect(await noSideways(page)).toBe(true);
    expect(await smallControls(page)).toEqual([]);
    await page.getByTestId("show-older").click();
    await expect(cards).toHaveCount(LIMIT);
    await expect(cards.last()).toContainText("TCS"); // and the oldest is last
    await expect(page.getByTestId("show-older")).toHaveCount(0);
    expect(await noSideways(page)).toBe(true);
    expect(await smallControls(page)).toEqual([]);
  });

  test("with 100 orders or fewer there is no button", async ({ page }) => {
    await openApp(page, "/app/orders?tab=executed", held(PAGE));
    await expect(page.locator('[data-testid="phone-orders"] [role="tabpanel"] ul > li')).toHaveCount(PAGE);
    await expect(page.getByTestId("show-older")).toHaveCount(0);
  });

  test("Portfolio, Holdings and Positions, with 500 orders: no sideways scroll and every control 44 px", async ({ page }) => {
    await openApp(page, "/app/portfolio", held(LIMIT));
    await expect(page.getByTestId("pf-tab-holdings")).toBeVisible();
    expect(await noSideways(page)).toBe(true);
    expect(await smallControls(page)).toEqual([]);
    await page.getByTestId("pf-tab-positions").click();
    expect(await noSideways(page)).toBe(true);
    expect(await smallControls(page)).toEqual([]);
  });

  test("the Journal, with 500 orders (250 trades): it loads, says what it is based on, and nothing scrolls sideways", async ({ page }) => {
    await openApp(page, "/app/journal", held(LIMIT));
    await expect(page.getByTestId("j-basis")).toContainText(`last ${LIMIT} filled orders (the account keeps its latest ${LIMIT} orders`);
    await expect(page.getByTestId("j-closed-value")).toHaveText("250");
    expect(await noSideways(page)).toBe(true);
    expect(await smallControls(page)).toEqual([]);
  });
});

test.describe("on a wide screen with 500 orders", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("Orders > Closed lists the newest 100 and a button for the rest", async ({ page }) => {
    await openApp(page, "/app/orders", held(LIMIT));
    await page.getByRole("tab", { name: "Closed" }).click();
    const rows = page.locator("table tbody tr");
    await expect(rows).toHaveCount(PAGE);
    await expect(page.getByTestId("show-older")).toHaveText(`Show older orders (${LIMIT - PAGE} more)`);
    await page.getByTestId("show-older").click();
    await expect(rows).toHaveCount(LIMIT);
    await expect(page.getByTestId("show-older")).toHaveCount(0);
    expect(await noSideways(page)).toBe(true);
  });

  test("Portfolio and the Journal load with 500 orders and nothing scrolls sideways", async ({ page }) => {
    await openApp(page, "/app/portfolio", held(LIMIT));
    await expect(page.getByTestId("app-content")).toBeVisible();
    expect(await noSideways(page)).toBe(true);
    await page.goto("/app/journal", { waitUntil: "domcontentloaded" });
    await hydrated(page.getByTestId("app-content"));
    await expect(page.getByTestId("j-closed-value")).toHaveText("250");
    expect(await noSideways(page)).toBe(true);
  });
});
