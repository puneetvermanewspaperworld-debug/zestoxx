import { test, expect, type Page } from "@playwright/test";
import { STARTER_WATCHLIST } from "../lib/watchlists";
import { account, openApp, phone } from "./action-helpers";

/**
 * How the starter Watchlist fills in: no row shows a price before its feed has answered (never a simulated one), the VIX arrives in the same answer as
 * Nifty 50, Bank Nifty and Sensex rather than after a request of its own, and a returning visitor's device may show the last real quote it saw, marked
 * with the time. The market and the server are mocked; the feeds are held back by hand.
 */
const STARTER = [...STARTER_WATCHLIST];
const ROWS = ["NIFTY50", "BANKNIFTY", "SENSEX", "BTC", "IDX INDIA VIX"];
const price = (page: Page, s: string) => page.getByTestId(`wl-price-${s}`);
const chg = (page: Page, s: string) => page.getByTestId(`wl-chg-${s}`);

interface Gates {
  equity: () => void;
  crypto: () => void;
  asked: string[];
}

/** the exchange and crypto feeds, each held until released; every call to /api/watchlist is recorded (the VIX must not need one) */
async function held(page: Page): Promise<Gates> {
  let eq: () => void = () => {};
  let cr: () => void = () => {};
  const eqGate = new Promise<void>((r) => (eq = r));
  const crGate = new Promise<void>((r) => (cr = r));
  const asked: string[] = [];
  await page.route("**/api/market-data?asset=equity", async (r) => {
    await eqGate;
    await r.fulfill({
      json: {
        NIFTY50: { price: 25250, prevClose: 25200 },
        BANKNIFTY: { price: 56000, prevClose: 55800 },
        SENSEX: { price: 82000, prevClose: 81500 },
        "IDX INDIA VIX": { price: 13.42, prevClose: 13.72 },
      },
    });
  });
  await page.route("**/api/market-data?asset=crypto", async (r) => {
    await crGate;
    await r.fulfill({ json: { BTC: { price: 91500, prevClose: 90500 } } });
  });
  await page.route("**/api/watchlist?symbols=**", (r) => {
    asked.push(r.request().url());
    return r.fulfill({ json: { source: "unavailable" } });
  });
  return { equity: eq, crypto: cr, asked };
}

async function open(page: Page, g: (p: Page) => Promise<Gates>) {
  let gates!: Gates;
  await openApp(page, "/app/watchlist", account({ watchlist: STARTER }), async (p) => {
    gates = await g(p);
  });
  return gates;
}

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`${w}x${h}`, () => {
    test.use(phone(w, h));

    test("until a feed answers no row shows a price or a change: a dash, never a simulated number", async ({ page }) => {
      const g = await open(page, held);
      for (const s of ROWS) {
        await expect(price(page, s), s).toHaveText("--");
        await expect(chg(page, s), s).toHaveText("--");
      }
      // not for a moment later either, with the app's own simulation ticking every 2 s
      await page.waitForTimeout(2500);
      for (const s of ROWS) await expect(price(page, s), s).toHaveText("--");
      g.equity();
      g.crypto();
      await expect(price(page, "NIFTY50")).toHaveText("₹25,250.00");
    });

    test("India VIX comes with Nifty 50, Bank Nifty and Sensex in the same answer, and /api/watchlist is not asked for it", async ({ page }) => {
      const g = await open(page, held);
      // the exchange feed answers; crypto is still out. Four rows are priced at once, the VIX among them, and only BTC waits for its own feed.
      g.equity();
      for (const s of ["NIFTY50", "BANKNIFTY", "SENSEX", "IDX INDIA VIX"]) await expect(price(page, s), s).not.toHaveText("--");
      await expect(price(page, "IDX INDIA VIX")).toHaveText("13.42");
      await expect(chg(page, "IDX INDIA VIX")).toHaveText(/^[+-]?[\d,]+\.\d\d \(-2\.19%\)$/);
      await expect(page.getByTestId("wl-open-IDX INDIA VIX")).toHaveAttribute("aria-label", /India VIX/); // the name is the row button's name; line two of the row says the exchange
      await expect(price(page, "BTC")).toHaveText("--");
      g.crypto();
      await expect(price(page, "BTC")).toHaveText("$91,500.00");
      expect(g.asked, "the starter list needs nothing from /api/watchlist").toEqual([]);
    });

    test("a returning visitor sees the last real quote this device had, marked with its time, and the live price replaces it", async ({ page }) => {
      const at = Date.parse("2026-11-10T10:00:00Z"); // 15:30 IST on Tuesday 10 Nov; the page's clock is the morning of Wednesday 11 Nov
      await page.addInitScript(
        ([k, v]) => {
          if (window.localStorage.getItem(k) === null) window.localStorage.setItem(k, v);
        },
        ["zx.last-quotes.v1", JSON.stringify({ NIFTY50: { price: 25100, changePct: 0.3, at }, "IDX INDIA VIX": { price: 14.1, changePct: -1, at }, FOO: "not a quote" })] as const
      );
      const g = await open(page, held);
      await expect(price(page, "NIFTY50")).toHaveText("₹25,100.00");
      await expect(price(page, "NIFTY50")).toHaveAttribute("data-stale", "");
      await expect(chg(page, "NIFTY50")).toHaveText("received Tue 15:30");
      await expect(chg(page, "IDX INDIA VIX")).toHaveText("received Tue 15:30");
      // a row the device has no quote for stays a dash
      await expect(price(page, "SENSEX")).toHaveText("--");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      g.equity();
      g.crypto();
      await expect(price(page, "NIFTY50")).toHaveText("₹25,250.00");
      await expect(price(page, "NIFTY50")).not.toHaveAttribute("data-stale", "");
      await expect(chg(page, "NIFTY50")).toHaveText(/^[+-]?[\d,]+\.\d\d \(\+0\.20%\)$/);
      await expect(price(page, "IDX INDIA VIX")).toHaveText("13.42");
      // and what was seen is remembered for next time
      const saved = await page.evaluate(() => JSON.parse(window.localStorage.getItem("zx.last-quotes.v1") ?? "{}") as Record<string, { price: number }>);
      expect(saved.NIFTY50.price).toBe(25250);
      expect(saved.SENSEX.price).toBe(82000);
      expect(saved.BTC.price).toBe(91500);
      expect(saved.FOO).toBeUndefined();
    });
  });
}
