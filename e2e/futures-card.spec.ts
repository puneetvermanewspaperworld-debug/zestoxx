import { test, expect, type Page } from "@playwright/test";
import { simulateChain, type OptionChain } from "../lib/options";
import type { FuturesResponse } from "../lib/futures";
import { account, openApp, phone, visitUnderlying } from "./action-helpers";
import { withTheme } from "./theme-helpers";

/**
 * The futures card on the Buildup screen: a view-only card under the ATM IV / PCR / India VIX / Max pain tiles, for the Nifty 50 and Bank Nifty
 * only. One line when closed (near-month price, premium or discount, buildup tag); opened, the price, the spot, the premium, the open interest and its
 * change against the previous close, the buildup state, the rollover, the data time and "Educational data, not a recommendation". A figure the feed
 * does not give, or an old one, reads "Unavailable". No order button.
 */
const NOW = "2026-12-30T10:20:00+05:30"; // a Wednesday, the market is open
const NOW_MS = new Date(NOW).getTime();
const SIZES = [[360, 800], [390, 844], [1280, 900]] as const;

const chain = (): OptionChain => {
  const c = simulateChain("NIFTY", 25112, "2027-01-06", new Date("2026-12-29T08:20:00Z")) as OptionChain;
  return { ...c, source: "live", expiry: "2027-01-06", expiries: ["2027-01-06"], vix: 14.2 };
};

/** the figures of the 30 Dec read of NIFTY: near month 25,260 (down 144.60 from 25,404.60) with open interest up from 11,392,030 to 12,020,645 */
const live = (o: Partial<FuturesResponse> & { months?: FuturesResponse["months"] } = {}): FuturesResponse => ({
  source: "live",
  underlying: "NIFTY",
  spot: 25112.35,
  months: [
    { expiry: "2027-01-25", price: 25260, change: 144.6, oi: 12_020_645, lastTradeAt: NOW_MS - 20_000 },
    { expiry: "2027-02-23", price: 25395, change: 149.3, oi: 771_550, lastTradeAt: NOW_MS - 30_000 },
    { expiry: "2027-03-30", price: 25549.7, change: 187.4, oi: 63_440, lastTradeAt: NOW_MS - 40_000 },
  ],
  prevOi: 11_392_030,
  prevOiDate: "2026-12-29",
  at: NOW_MS,
  ...o,
});

async function open(page: Page, futures: FuturesResponse, id = "NIFTY", look: "light" | "dark" | "colour-blind" = "light") {
  await visitUnderlying(page, id);
  const asked: string[] = [];
  await openApp(page, "/app/buildup", account(), async (p) => {
    await withTheme(p, look === "dark" ? { mode: "dark" } : look === "colour-blind" ? { mode: "light", colourBlind: true } : { mode: "light" });
    await p.clock.setSystemTime(new Date(NOW));
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: { ...chain(), underlying: id } }));
    await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    await p.route("**/api/buildup-window**", (r) => r.fulfill({ json: { source: "unavailable", reason: "test" } }));
    await p.route("**/api/futures**", (r) => {
      asked.push(r.request().url());
      return r.fulfill({ json: futures });
    });
  });
  return asked;
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

for (const [w, h] of SIZES) {
  test.describe(`at ${w}x${h}`, () => {
    test.use(w < 600 ? phone(w, h) : { viewport: { width: w, height: h } });

    test("the closed line says the near-month price, the premium and the buildup state", async ({ page }) => {
      const asked = await open(page, live());
      const card = page.getByTestId("futures-card");
      await expect(card).toBeVisible();
      await expect(card).toContainText("Nifty 50 Jan futures");
      await expect(page.getByTestId("futures-line-price")).toHaveText("25,260.00");
      await expect(page.getByTestId("futures-line-premium")).toHaveText("premium +147.65");
      await expect(page.getByTestId("futures-tag")).toHaveText("Long Buildup");
      await expect(page.getByTestId("futures-details")).toHaveCount(0);
      expect(asked[0]).toContain("u=NIFTY");
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("opened, it shows every figure, the formula, the data time and the disclaimer", async ({ page }) => {
      await open(page, live());
      const toggle = page.getByTestId("futures-toggle");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByTestId("futures-price")).toHaveText("25,260.00");
      await expect(page.getByTestId("futures-spot")).toHaveText("25,112.35");
      await expect(page.getByTestId("futures-premium")).toHaveText("+147.65 pts (+0.59%)");
      await expect(page.getByTestId("futures-oi")).toHaveText("1,20,20,645");
      await expect(page.getByTestId("futures-oi-change")).toHaveText("+6,28,615 (+5.52%)");
      await expect(page.getByTestId("futures-buildup")).toContainText("Long Buildup");
      await expect(page.getByTestId("futures-buildup")).toContainText("Price is up and open interest is up.");
      // (12,020,645 + 771,550 + 63,440 = 12,855,635 in all; the next two months hold 834,990 of it)
      await expect(page.getByTestId("futures-rollover")).toHaveText("6.5%");
      await expect(page.getByTestId("futures-rollover-avg")).toHaveText("Not enough history");
      await expect(page.getByTestId("futures-notes")).toContainText("(next month's OI + far month's OI) ÷ (near + next + far OI) × 100");
      await expect(page.getByTestId("futures-time")).toContainText("Last trade 30 Dec, 10:19 IST");
      await expect(page.getByTestId("futures-time")).toContainText("Educational data, not a recommendation.");
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("it is view only: no buying or selling inside it", async ({ page }) => {
      await open(page, live());
      await page.getByTestId("futures-toggle").click();
      await expect(page.getByTestId("futures-card").getByRole("button")).toHaveCount(1);
      await expect(page.getByTestId("futures-card")).not.toContainText(/\b(buy|sell|order)\b/i);
    });

    test("a futures price under the spot is a discount", async ({ page }) => {
      const f = live();
      f.months![0] = { ...f.months![0], price: 25000, change: -50 };
      await open(page, f);
      await expect(page.getByTestId("futures-line-premium")).toHaveText("discount −112.35");
      await expect(page.getByTestId("futures-tag")).toHaveText("Short Buildup");
      await page.getByTestId("futures-toggle").click();
      await expect(page.getByTestId("futures-premium")).toHaveText("−112.35 pts (−0.45%)");
      await expect(page.getByTestId("futures-card")).toContainText("Discount");
    });

    for (const [change, prev, tag] of [
      [10, 13_000_000, "Short Covering"],
      [-10, 11_000_000, "Short Buildup"],
      [-10, 13_000_000, "Long Unwinding"],
    ] as const) {
      test(`price ${change > 0 ? "up" : "down"} with open interest ${prev > 12_020_645 ? "down" : "up"} is ${tag}`, async ({ page }) => {
        const f = live();
        f.months![0] = { ...f.months![0], change };
        await open(page, { ...f, prevOi: prev });
        await expect(page.getByTestId("futures-tag")).toHaveText(tag);
      });
    }

    test("without a previous open interest the change is unavailable and there is no state", async ({ page }) => {
      await open(page, live({ prevOi: null, prevOiDate: null }));
      await expect(page.getByTestId("futures-tag")).toHaveText("No state");
      await page.getByTestId("futures-toggle").click();
      await expect(page.getByTestId("futures-oi-change")).toHaveText("Unavailable");
      await expect(page.getByTestId("futures-oi")).toHaveText("1,20,20,645");
    });

    test("a price that has not changed from the previous close has no state", async ({ page }) => {
      const f = live();
      f.months![0] = { ...f.months![0], change: 0 };
      await open(page, f);
      await expect(page.getByTestId("futures-tag")).toHaveText("No state");
    });

    test("a missing month leaves the rollover unavailable", async ({ page }) => {
      const f = live();
      f.months![2] = { ...f.months![2], oi: null };
      await open(page, f);
      await page.getByTestId("futures-toggle").click();
      await expect(page.getByTestId("futures-rollover")).toHaveText("Unavailable");
    });

    test("an answer that is not available says Unavailable, and shows no number", async ({ page }) => {
      await open(page, { source: "unavailable", reason: "test" });
      await expect(page.getByTestId("futures-line-unavailable")).toHaveText("Unavailable");
      await expect(page.getByTestId("futures-line-price")).toHaveCount(0);
      await page.getByTestId("futures-toggle").click();
      for (const id of ["futures-price", "futures-spot", "futures-premium", "futures-oi", "futures-oi-change", "futures-rollover"]) await expect(page.getByTestId(id)).toHaveText("Unavailable");
    });

    test("a trade older than ten minutes while the market is open is too old to show", async ({ page }) => {
      const f = live();
      f.months = f.months!.map((m) => ({ ...m, lastTradeAt: NOW_MS - 30 * 60_000 }));
      await open(page, f);
      await expect(page.getByTestId("futures-line-unavailable")).toHaveText("Unavailable");
      await page.getByTestId("futures-toggle").click();
      await expect(page.getByTestId("futures-time")).toContainText("too old to show");
    });

    test("Bank Nifty has its own card", async ({ page }) => {
      await open(page, live({ underlying: "BANKNIFTY" }), "BANKNIFTY");
      await expect(page.getByTestId("futures-card")).toContainText("Bank Nifty Jan futures");
    });
  });
}

test.describe("other underlyings", () => {
  test.use(phone(390, 844));
  for (const id of ["FINNIFTY", "RELIANCE"]) {
    test(`${id}: no card and no futures request`, async ({ page }) => {
      const asked = await open(page, live(), id);
      await expect(page.getByText("PCR (OI)")).toBeVisible();
      await expect(page.getByTestId("futures-card")).toHaveCount(0);
      expect(asked).toEqual([]);
    });
  }
});
