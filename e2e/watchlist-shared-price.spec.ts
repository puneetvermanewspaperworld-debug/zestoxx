import { test, expect, type Page } from "@playwright/test";
import { account, openApp, phone } from "./action-helpers";

/**
 * A Watchlist row for a symbol you hold, or have a resting order on, is priced from the answer the app already gets for it every 3 s (/api/quotes), not asked for a
 * second time through /api/watchlist; the other rows are asked as before. The market and the server are mocked; the page's clock is the open market of Wed 11 Nov
 * 2026, 13:50 IST, and is moved by hand.
 */
test.use(phone());

const justBefore = Date.parse("2026-11-11T13:49:45+05:30");
const price = (page: Page, s: string) => page.getByTestId(`wl-price-${s}`);

async function open(page: Page, holdings: Record<string, { qty: number; avgPrice: number }>, openOrders: unknown[] = []) {
  const seen = { quotes: [] as string[][], watchlist: [] as string[][], n: 0 };
  await openApp(page, "/app/watchlist", account({ watchlist: ["RELIANCE", "ITC", "IRCTC", "SUZLON"], holdings, openOrders }), async (p) => {
    await p.route("**/api/quotes**", (r) => {
      const symbols = (new URL(r.request().url()).searchParams.get("symbols") ?? "").split(",").filter(Boolean);
      seen.quotes.push(symbols);
      seen.n++;
      return r.fulfill({ json: { source: "live", quotes: Object.fromEntries(symbols.map((s, i) => [s, { state: "live", ltp: 100 * (i + 1) + seen.n, prevClose: 100 * (i + 1), name: `${s} Ltd` }])) } });
    });
    await p.route("**/api/watchlist?symbols=**", (r) => {
      const symbols = (new URL(r.request().url()).searchParams.get("symbols") ?? "").split(",").filter(Boolean);
      seen.watchlist.push(symbols);
      return r.fulfill({ json: { source: "live", asOf: "x", rows: symbols.map((s) => ({ symbol: s, name: `${s} Ltd`, ltp: 900 + seen.watchlist.length, change: 1, changePct: 0.1, volume: 1000, at: Date.now() })) } });
    });
  });
  return seen;
}

test("a held symbol is priced from the shared answer, every 3 s, and is not asked of /api/watchlist; the symbols that are not held still are", async ({ page }) => {
  const seen = await open(page, { ITC: { qty: 10, avgPrice: 400 } });
  await expect(price(page, "ITC")).not.toHaveText("--");
  await expect(price(page, "SUZLON")).not.toHaveText("--");
  expect(seen.watchlist.length, "the rows that are not held were asked").toBeGreaterThan(0);
  for (const q of seen.watchlist) {
    expect(q, "a held symbol is not asked for again").not.toContain("ITC");
    expect(q).toContain("SUZLON");
    expect(q).toContain("IRCTC");
  }
  for (const q of seen.quotes.slice(-3)) expect(q, "the shared request asks about the held symbol").toContain("ITC");

  // and it keeps moving at the 3 s pace: three stretches of 3.1 s, three new prices
  let last = (await price(page, "ITC").textContent())!;
  for (let i = 0; i < 3; i++) {
    await page.clock.runFor(3_100);
    await expect(price(page, "ITC"), `stretch ${i + 1}`).not.toHaveText(last);
    last = (await price(page, "ITC").textContent())!;
  }
  const rest = (await price(page, "SUZLON").textContent())!;
  await page.clock.runFor(3_100);
  await expect(price(page, "SUZLON"), "the rows asked of /api/watchlist go on moving").not.toHaveText(rest);
});

test("a symbol with a resting order is priced from the shared answer too", async ({ page }) => {
  const order = { id: 9301, symbol: "IRCTC", side: "buy", qty: 1, limitPrice: 5, time: "10:00:00 am", orderType: "LIMIT", placedDate: "2026-11-11", placedAtMs: justBefore };
  const seen = await open(page, {}, [order]);
  await expect(price(page, "IRCTC")).not.toHaveText("--");
  expect(seen.watchlist.length).toBeGreaterThan(0);
  for (const q of seen.watchlist) {
    expect(q).not.toContain("IRCTC");
    expect(q).toContain("ITC");
  }
  expect(seen.quotes.some((q) => q.includes("IRCTC"))).toBe(true);
});

test("with no holdings, orders or alerts a row is asked of /api/watchlist as before", async ({ page }) => {
  const seen = await open(page, {});
  await expect(price(page, "ITC")).not.toHaveText("--");
  expect(seen.watchlist.length).toBeGreaterThan(0);
  for (const q of seen.watchlist) expect(q.sort()).toEqual(["IRCTC", "ITC", "SUZLON"]);
});
