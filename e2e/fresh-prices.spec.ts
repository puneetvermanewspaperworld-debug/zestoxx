import { test, expect, type Page } from "@playwright/test";
import { STARTER_WATCHLIST } from "../lib/watchlists";
import { bsm } from "../lib/fno/pricing";
import { account, openApp, phone } from "./action-helpers";
import { gotoHydrated, hydrated } from "./hydrate";

/**
 * Prices that are real, or a dash, and numbers that are not older than they look. The market and the server are mocked.
 *   a  with no feed answering, nothing shows a made-up price, and nothing moves by itself
 *   c  the Analyzer does not show results worked out from an option chain that is out of step with the index
 *   d  a quote that is no longer current says when it was true ("received 15:30"), and a current one carries no label
 *   e  the Analyzer's first paint says "Loading prices...", and a one-point change reads "1 point"
 */

/** no feed answers: the exchange and crypto calls fail, as they do when Upstox or the token is down */
const feedsDown = async (page: Page) => {
  await page.route("**/api/market-data?asset=equity", (r) => r.fulfill({ status: 502, json: {} }));
  await page.route("**/api/market-data?asset=crypto", (r) => r.fulfill({ status: 502, json: {} }));
  await page.route("**/api/market-data?asset=equity-ohlc", (r) => r.fulfill({ json: {} }));
  await page.route("**/api/market-data?asset=crypto-ohlc", (r) => r.fulfill({ status: 502, json: {} }));
};

test.describe("a: no simulated number is shown as a price", () => {
  test.describe("on a phone", () => {
    test.use(phone(390, 844));

    test("the chart page has a dash for the price and the change, no data badge, and nothing moves with the clock running", async ({ page }) => {
      await openApp(page, "/app/trade/RELIANCE", account(), feedsDown);
      await expect(page.getByTestId("header-price")).toHaveText("--");
      await expect(page.getByTestId("header-change")).toHaveText("--");
      await expect(page.getByTestId("data-badge")).toHaveCount(0);
      // the app's old simulation moved a price every 2 s: let a minute of the page's clock pass
      await page.clock.runFor(60_000);
      await expect(page.getByTestId("header-price")).toHaveText("--");
      await expect(page.getByTestId("header-change")).toHaveText("--");
    });

    test("the Explore index cards have dashes, not a price and a change", async ({ page }) => {
      await openApp(page, "/app/explore", account(), feedsDown);
      for (const id of ["NIFTY50", "BANKNIFTY", "SENSEX"]) {
        const card = page.getByTestId(`index-card-${id}`);
        await expect(card).toContainText("--");
        await expect(card).not.toContainText(/₹|%/);
      }
    });
  });

  test.describe("on a wide screen", () => {
    test.use({ viewport: { width: 1280, height: 900 } });

    test("a position with no price shows no price and cannot be exited at a made-up one", async ({ page }) => {
      await openApp(page, "/app/orders", account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1400 } } }), feedsDown);
      await page.getByRole("tab", { name: "Positions" }).click();
      const row = page.getByRole("row", { name: /RELIANCE/ });
      await expect(row.getByRole("cell").nth(3)).toHaveText("--"); // LTP
      await row.getByRole("button", { name: "Exit" }).click();
      await expect(row.getByRole("button", { name: "Confirm exit" })).toBeDisabled();
    });

    test("the Markets table shows dashes for every price, change and range", async ({ page }) => {
      await openApp(page, "/app/markets", account(), feedsDown);
      const rows = page.locator(".markets-table tbody tr");
      await expect(rows).toHaveCount(12);
      for (let i = 0; i < 12; i++) await expect(rows.nth(i)).not.toContainText(/[₹$][0-9]/);
    });
  });
});

/* ------------------------------------------------------------------ c, e: the Analyzer ---- */

const SPOT = 25974.55;
const NOW = Date.parse("2026-12-04T15:25:00+05:30");
const iso = (ms: number) => new Date(ms).toISOString();
const R = 0.065;

/** a snapshot as /api/fno/snapshot answers it; the 25,950 call is priced with `callAt` so a test can tell one answer from another */
function snapshot(over: { chainAt: number; indexAt: number; callAt: number }) {
  const T = 4 / 365;
  const leg = (type: "CE" | "PE", k: number) => {
    const p = k === 25950 && type === "CE" ? over.callAt : bsm(type, SPOT, k, T, 0.15, R, 0.013).price;
    return { ltp: p, bid: p - 0.4, ask: p + 0.4, oi: 1000, iv: 13, delta: null, gamma: null, theta: null, vega: null, lastTrade: "2026-12-04T15:24:50+05:30" };
  };
  const chain = [];
  for (let k = 25450; k <= 26450; k += 50) chain.push({ strike: k, ce: leg("CE", k), pe: leg("PE", k) });
  return {
    asOf: iso(over.indexAt), feedAsOf: iso(NOW), chainAt: iso(over.chainAt), indexAt: iso(over.indexAt), source: "live", underlying: "NIFTY", expiry: "2026-12-08", expiries: ["2026-12-08"],
    spot: SPOT, chainSpot: SPOT, vix: 11.5, vixPrevClose: 11.8, vixPercentile: 10, atmIv: 12, lot: 65, step: 50, pcr: 1, chain, indexPE: null,
  };
}

async function openFno(page: Page, answer: (url: string, n: number) => Promise<unknown> | unknown) {
  const urls: string[] = [];
  await page.route("**/api/fno/snapshot**", async (r) => {
    const u = r.request().url();
    urls.push(u);
    await r.fulfill({ json: await answer(u, urls.length) });
  });
  await page.clock.install({ time: new Date(NOW) });
  await gotoHydrated(page, "/app/fno");
  await hydrated(page.getByTestId("app-content"));
  const x = page.getByTestId("guest-notice-dismiss");
  if (await x.isVisible()) await x.dispatchEvent("click");
  return urls;
}

test.describe("the F&O Analyzer", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("e: before the first answer the badge says 'Loading prices...', never 'Simulated feed'", async ({ page }) => {
    await openFno(page, async () => {
      await new Promise((r) => setTimeout(r, 2500));
      return snapshot({ chainAt: NOW - 3000, indexAt: NOW, callAt: 70.93 });
    });
    await expect(page.getByTestId("fno-badge")).toHaveText("Loading prices...");
    await expect(page.getByText("Simulated feed")).toHaveCount(0);
    await expect(page.getByTestId("priced-at")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("fno-badge")).toHaveText("Live feed");
  });

  test("e: a volatility change of one point reads '1 point', not '1 points'", async ({ page }) => {
    await openFno(page, async () => snapshot({ chainAt: NOW - 3000, indexAt: NOW, callAt: 70.93 }));
    await expect(page.getByTestId("priced-at")).toBeVisible({ timeout: 15_000 });
    await page.locator("#fno-div").fill("1");
    await expect(page.getByText(/volatility up 1 point\./)).toBeVisible();
    await page.locator("#fno-div").fill("2");
    await expect(page.getByText(/volatility up 2 points\./)).toBeVisible();
  });

  test("c: a chain a minute and a half older than the index quote is not shown; it is asked for again once, and results come from the new one", async ({ page }) => {
    const urls = await openFno(page, async (url) => {
      if (url.includes("fresh=1")) {
        await new Promise((r) => setTimeout(r, 2000));
        return snapshot({ chainAt: NOW, indexAt: NOW, callAt: 70.93 });
      }
      return snapshot({ chainAt: NOW - 90_000, indexAt: NOW, callAt: 60.65 });
    });
    await expect(page.getByTestId("updating-prices")).toHaveText("Updating prices...");
    await expect(page.getByTestId("priced-at")).toHaveCount(0); // no results while it waits
    await expect(page.getByTestId("priced-at")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("updating-prices")).toHaveCount(0);
    expect(urls.filter((u) => u.includes("fresh=1")), "asked for again once, with fresh=1").toHaveLength(1);
    expect(urls[0]).not.toContain("fresh=1");
    // nothing on the page was worked out from the old chain: its 25,950 call price (60.65) is nowhere, the new one's (70.93) is in the chain
    const text = await page.getByTestId("app-content").innerText();
    expect(text).not.toContain("60.65");
  });

  test("c: a chain within 30 s of the index quote is used at once, with no second ask", async ({ page }) => {
    const urls = await openFno(page, async () => snapshot({ chainAt: NOW - 20_000, indexAt: NOW, callAt: 70.93 }));
    await expect(page.getByTestId("priced-at")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("updating-prices")).toHaveCount(0);
    expect(urls.filter((u) => u.includes("fresh=1"))).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ d: the Watchlist's stamp ---- */

const STARTER = [...STARTER_WATCHLIST];
const price = (page: Page, s: string) => page.getByTestId(`wl-price-${s}`);
const chg = (page: Page, s: string) => page.getByTestId(`wl-chg-${s}`);
const OPEN = Date.parse("2026-11-11T13:50:00+05:30"); // the page's clock in mockMarket

test.describe("a returning visitor's saved quotes", () => {
  test.use(phone(390, 844));

  const saved = (page: Page, q: Record<string, { price: number; changePct: number; at: number; feedAt?: number }>) =>
    page.addInitScript(
      ([k, v]) => {
        if (window.localStorage.getItem(k) === null) window.localStorage.setItem(k, v);
      },
      ["zx.last-quotes.v1", JSON.stringify(q)] as const
    );
  const hold = async (page: Page) => {
    await page.route("**/api/market-data?asset=equity", (r) => r.fulfill({ status: 502, json: {} }));
    await page.route("**/api/market-data?asset=crypto", (r) => r.fulfill({ status: 502, json: {} }));
  };

  test("d: an old quote says 'received' with the time this device got it, never 'last seen'", async ({ page }) => {
    await saved(page, { NIFTY50: { price: 25100, changePct: 0.3, at: Date.parse("2026-11-10T10:00:00Z") } });
    await openApp(page, "/app/watchlist", account({ watchlist: STARTER }), hold);
    await expect(price(page, "NIFTY50")).toHaveText("₹25,100.00");
    await expect(price(page, "NIFTY50")).toHaveAttribute("data-stale", "");
    await expect(chg(page, "NIFTY50")).toHaveText("received Tue 15:30");
    await expect(page.getByText(/last seen/)).toHaveCount(0);
  });

  test("d: when the feed gave its own time for the quote, the label says 'as of' with that time", async ({ page }) => {
    await saved(page, { NIFTY50: { price: 25100, changePct: 0.3, at: Date.parse("2026-11-10T10:05:00Z"), feedAt: Date.parse("2026-11-10T09:58:00Z") } });
    await openApp(page, "/app/watchlist", account({ watchlist: STARTER }), hold);
    await expect(chg(page, "NIFTY50")).toHaveText("as of Tue 15:28");
  });

  test("d: a quote only seconds old is the current price: no label, no grey", async ({ page }) => {
    await saved(page, { NIFTY50: { price: 25100, changePct: 0.3, at: OPEN - 10_000 } });
    await openApp(page, "/app/watchlist", account({ watchlist: STARTER }), hold);
    await expect(price(page, "NIFTY50")).toHaveText("₹25,100.00");
    await expect(price(page, "NIFTY50")).not.toHaveAttribute("data-stale", "");
    await expect(chg(page, "NIFTY50")).toHaveText(/^[+-]?[\d,]+\.\d\d \(\+0\.30%\)$/);
  });

  test("d: every answer renews the time a quote is stamped with, even when the price has not moved", async ({ page }) => {
    await openApp(page, "/app/watchlist", account({ watchlist: STARTER }), async (p) => {
      await p.route("**/api/market-data?asset=equity", (r) => r.fulfill({ json: { NIFTY50: { price: 25250, prevClose: 25200 } } })); // the same answer every time
    });
    await expect(price(page, "NIFTY50")).toHaveText("₹25,250.00");
    const at = () => page.evaluate(() => (JSON.parse(window.localStorage.getItem("zx.last-quotes.v1") ?? "{}") as Record<string, { at: number }>).NIFTY50?.at ?? 0);
    await expect.poll(at).toBeGreaterThan(0);
    const first = await at();
    await page.clock.runFor(20_000);
    await expect.poll(at, { message: "the stamp moved on with the clock though the price did not" }).toBeGreaterThan(first);
  });
});
