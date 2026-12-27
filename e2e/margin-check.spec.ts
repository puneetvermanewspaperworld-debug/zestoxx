import { test, expect, type Page } from "@playwright/test";
import { simulateChain } from "../lib/options";
import { makeContractId } from "../lib/contract";
import { account, lastPut, openApp, phone } from "./action-helpers";

/**
 * Before a paper order is placed the ticket says what it would block, from real numbers only: a share's price x quantity, a long option's premium x
 * quantity, against the virtual cash. A sale of something not held (a short) would need margin, which paper trading does not have: the ticket says
 * so, and for an option it shows Upstox's own calculator figure when that answered, never an estimate of ours.
 */
const EXPIRY = "2026-11-26";
const KEY = "NSE_FO|53750";
const base = simulateChain("NIFTY50", 25250, EXPIRY, new Date("2026-11-11T08:20:00Z"));
const chain = { ...base, source: "live", expiry: EXPIRY, expiries: [EXPIRY], rows: base.rows.map((r) => (r.strike === 25250 ? { ...r, call: { ...r.call, key: KEY } } : r)) };
const row = chain.rows.find((r) => r.strike === 25250)!;
const LOT = chain.lotSize;
const PREMIUM = row.call.ltp;
const callId = makeContractId({ underlying: chain.underlying, expiry: EXPIRY, strike: 25250, type: "CE", key: KEY });
const share = (side: "buy" | "sell", q = 1) => `/app/watchlist?act=order&s=RELIANCE&side=${side}&q=${q}`;
const option = (side: "buy" | "sell") => `/app/options?act=option&u=NIFTY50&x=${EXPIRY}&k=25250&t=CE&side=${side}`;
const inr = (n: number) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function openShare(page: Page, path: string, blob = account(), hide = false) {
  if (hide) await page.addInitScript(() => window.localStorage.setItem("zestoxx:privacy:v1", "1"));
  return openApp(page, path, blob);
}
async function openOption(page: Page, path: string, blob = account(), margin: unknown = { source: "unavailable" }, hide = false) {
  const asked: string[] = [];
  if (hide) await page.addInitScript(() => window.localStorage.setItem("zestoxx:privacy:v1", "1"));
  const mocked = await openApp(page, path, blob, async (p) => {
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: chain }));
    await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: [EXPIRY], lot: LOT } }));
    await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    await p.route("**/api/margin**", (r) => {
      asked.push(r.request().url());
      return r.fulfill({ json: margin });
    });
  });
  return { ...mocked, asked };
}

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`at ${w}x${h}`, () => {
    test.use(phone(w, h));

    test("a share purchase shows what it blocks, the cash, and what is left", async ({ page }) => {
      await openShare(page, share("buy", 10), account({ cash: 100_000 }));
      await expect(page.getByTestId("funds-required")).toHaveText(inr(15_000));
      await expect(page.getByTestId("funds-available")).toHaveText(inr(100_000));
      await expect(page.getByTestId("funds-after")).toContainText(`Virtual cash left after it: ${inr(85_000)}`);
      await expect(page.getByTestId("funds-short")).toHaveCount(0);
      await expect(page.getByTestId("margin-line")).toHaveCount(0);
    });

    test("a purchase over the cash is refused with the funds message, and shows no cash left", async ({ page }) => {
      const { puts } = await openShare(page, share("buy", 10), account({ cash: 10_000 }));
      await expect(page.getByTestId("funds-short")).toContainText("Not enough virtual cash");
      await expect(page.getByTestId("funds-after")).toHaveCount(0);
      await page.getByTestId("action-submit").click();
      await expect(page.getByTestId("order-error")).toContainText(`Not enough virtual cash: this needs ${inr(15_000)} and you have ${inr(10_000)}.`);
      expect(lastPut(puts)?.holdings ?? {}).toEqual({});
    });

    test("spending exactly the cash is allowed and leaves nothing", async ({ page }) => {
      await openShare(page, share("buy", 10), account({ cash: 15_000 }));
      await expect(page.getByTestId("funds-after")).toContainText(`Virtual cash left after it: ${inr(0)}`);
      await expect(page.getByTestId("funds-short")).toHaveCount(0);
    });

    test("privacy mode masks the cash left", async ({ page }) => {
      await openShare(page, share("buy", 10), account({ cash: 100_000 }), true);
      await expect(page.getByTestId("funds-after")).toContainText("Virtual cash left after it: ****");
      await expect(page.getByTestId("funds-after")).not.toContainText("85,000");
    });

    test("selling shares that are not held says margin is not available, and nothing is placed", async ({ page }) => {
      const { puts } = await openShare(page, share("sell"), account());
      await expect(page.getByTestId("margin-line")).toHaveText("Margin for this is not available in paper trading.");
      await expect(page.getByTestId("sell-not-held")).toBeVisible();
      await page.getByTestId("action-submit").click();
      await expect(page.getByTestId("order-error")).toContainText("You only hold 0");
      expect(lastPut(puts)?.holdings ?? {}).toEqual({});
    });

    test("selling shares that are held closes them: no margin line", async ({ page }) => {
      await openShare(page, share("sell", 5), account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1400 } } }));
      await expect(page.getByTestId("funds-required")).toHaveText("5");
      await expect(page.getByTestId("margin-line")).toHaveCount(0);
      await expect(page.getByTestId("funds-after")).toHaveCount(0);
    });

    test("a long option shows the premium it blocks and the cash left", async ({ page }) => {
      await openOption(page, option("buy"), account({ cash: 1_000_000 }));
      await expect(page.getByTestId("funds-required")).toHaveText(inr(LOT * PREMIUM));
      await expect(page.getByTestId("funds-after")).toContainText(`Virtual cash left after it: ${inr(1_000_000 - LOT * PREMIUM)}`);
      await expect(page.getByTestId("margin-line")).toHaveCount(0);
    });

    test("a long option over the cash is refused with the funds message", async ({ page }) => {
      const { asked } = await openOption(page, option("buy"), account({ cash: 100 }));
      await expect(page.getByTestId("funds-short")).toHaveText("Not enough virtual cash for this order.");
      await expect(page.getByTestId("funds-after")).toHaveCount(0);
      await page.getByTestId("action-submit").click();
      await expect(page.getByTestId("order-error")).toContainText("Not enough virtual cash");
      expect(asked).toHaveLength(0); // a purchase never asks Upstox for a margin
    });

    test("selling an option that is not held shows Upstox's own margin figure, labelled, and blocks nothing", async ({ page }) => {
      const { asked, puts } = await openOption(page, option("sell"), account(), { source: "live", required: 115_000, span: 90_000, exposure: 25_000 });
      await expect(page.getByTestId("margin-line")).toContainText("Upstox's margin calculator puts a short sale of this at ₹1,15,000.00");
      await expect(page.getByTestId("margin-line")).toContainText("nothing is blocked here");
      expect(asked).toHaveLength(1);
      expect(new URL(asked[0]).searchParams.get("key")).toBe(KEY);
      expect(new URL(asked[0]).searchParams.get("qty")).toBe(String(LOT));
      await page.getByTestId("action-submit").click();
      await expect(page.getByTestId("order-error")).toContainText("short selling isn't supported");
      expect(lastPut(puts)?.holdings ?? {}).toEqual({});
      expect(lastPut(puts)?.cash ?? 1_000_000).toBe(1_000_000);
    });

    test("with no answer from Upstox the line says margin is not available, and shows no number", async ({ page }) => {
      await openOption(page, option("sell"), account(), { source: "unavailable" });
      await expect(page.getByTestId("margin-line")).toHaveText("Margin for this is not available in paper trading.");
    });

    test("privacy mode masks Upstox's figure", async ({ page }) => {
      await openOption(page, option("sell"), account(), { source: "live", required: 115_000, span: null, exposure: null }, true);
      await expect(page.getByTestId("margin-line")).toContainText("puts a short sale of this at ****.");
      await expect(page.getByTestId("margin-line")).not.toContainText("1,15,000");
    });

    test("a held contract is sold without asking for a margin", async ({ page }) => {
      const { asked } = await openOption(page, option("sell"), account({ holdings: { [callId]: { qty: 2 * LOT, avgPrice: 50 } } }));
      await expect(page.getByTestId("funds-available")).toHaveText(String(2 * LOT));
      await expect(page.getByTestId("margin-line")).toHaveCount(0);
      expect(asked).toHaveLength(0);
    });
  });
}

/** The desktop: the order panel on the Trade page (Market, Limit, GTD) and the option form on the Options page carry the same lines as the phone's tickets. */
test.describe("on a desktop (1280 wide)", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("Market: the panel shows what a purchase blocks and the cash left", async ({ page }) => {
    await openShare(page, "/app/trade/RELIANCE", account({ cash: 100_000 }));
    await expect(page.getByTestId("funds-after")).toContainText(`Virtual cash left after it: ${inr(98_500)}`); // qty 1 at the live 1,500
    await page.getByLabel("Quantity", { exact: true }).fill("10");
    await expect(page.getByTestId("funds-after")).toContainText(`Virtual cash left after it: ${inr(85_000)}`);
    await expect(page.getByTestId("funds-short")).toHaveCount(0);
  });

  test("Limit and GTD: the line follows the limit price, not the live price", async ({ page }) => {
    await openShare(page, "/app/trade/RELIANCE", account({ cash: 100_000 }));
    await page.getByLabel("Quantity", { exact: true }).fill("10");
    for (const tab of ["Limit", "GTD"]) {
      await page.getByRole("button", { name: tab, exact: true }).click();
      const limit = page.locator("input[type=number]").nth(1);
      await limit.fill("1400");
      await expect(page.getByTestId("funds-after")).toContainText(`Virtual cash left after it: ${inr(86_000)}`); // 10 x 1,400
      await limit.fill("1600");
      await expect(page.getByTestId("funds-after")).toContainText(`Virtual cash left after it: ${inr(84_000)}`);
    }
  });

  test("a purchase over the cash shows the funds message and no cash left, on every tab", async ({ page }) => {
    await openShare(page, "/app/trade/RELIANCE", account({ cash: 10_000 }));
    await page.getByLabel("Quantity", { exact: true }).fill("10");
    for (const tab of ["Market", "Limit", "GTD"]) {
      await page.getByRole("button", { name: tab, exact: true }).click();
      await expect(page.getByTestId("funds-short")).toHaveText("Not enough virtual cash for this order.");
      await expect(page.getByTestId("funds-after")).toHaveCount(0);
    }
  });

  test("shares not held: the margin line says it is not available; held shares have none", async ({ page }) => {
    await openShare(page, "/app/trade/RELIANCE", account());
    for (const tab of ["Market", "Limit", "GTD"]) {
      await page.getByRole("button", { name: tab, exact: true }).click();
      await expect(page.getByTestId("margin-line")).toHaveText("Selling shares you do not hold: Margin for this is not available in paper trading.");
    }
  });

  test("shares held: no margin line", async ({ page }) => {
    await openShare(page, "/app/trade/RELIANCE", account({ holdings: { RELIANCE: { qty: 5, avgPrice: 1400 } } }));
    await expect(page.getByTestId("margin-line")).toHaveCount(0);
    await expect(page.getByTestId("funds-after")).toBeVisible();
  });

  test("privacy mode masks the cash left on the panel", async ({ page }) => {
    await openShare(page, "/app/trade/RELIANCE", account({ cash: 100_000 }), true);
    await expect(page.getByTestId("funds-after")).toContainText("Virtual cash left after it: ****");
    await expect(page.getByTestId("funds-after")).not.toContainText("98,500");
  });

  test("the option form shows the premium it blocks and the cash left; a sale not held shows Upstox's figure", async ({ page }) => {
    const { asked } = await openOption(page, "/app/options", account({ cash: 1_000_000 }), { source: "live", required: 115_000, span: null, exposure: null });
    await page.getByRole("button", { name: /Sell Call/i }).first().click();
    await expect(page.getByTestId("funds-after")).toContainText(`Virtual cash left after it: ${inr(1_000_000 - LOT * PREMIUM)}`);
    await expect(page.getByTestId("margin-line")).toContainText("Selling a contract you do not hold: Upstox's margin calculator puts a short sale of this at ₹1,15,000.00");
    expect(asked).toHaveLength(1);
    expect(new URL(asked[0]).searchParams.get("qty")).toBe(String(LOT));
  });

  test("the option form: no figure from Upstox says not available; over the cash shows the funds message; privacy masks", async ({ page }) => {
    await openOption(page, "/app/options", account({ cash: 100 }), { source: "unavailable" });
    await page.getByRole("button", { name: /Sell Call/i }).first().click();
    await expect(page.getByTestId("margin-line")).toHaveText("Selling a contract you do not hold: Margin for this is not available in paper trading.");
    await expect(page.getByTestId("funds-short")).toHaveText("Not enough virtual cash for this order.");
    await expect(page.getByTestId("funds-after")).toHaveCount(0);
  });

  test("the option form masks the cash left and Upstox's figure in privacy mode", async ({ page }) => {
    await openOption(page, "/app/options", account({ cash: 1_000_000 }), { source: "live", required: 115_000, span: null, exposure: null }, true);
    await page.getByRole("button", { name: /Sell Call/i }).first().click();
    await expect(page.getByTestId("funds-after")).toContainText("Virtual cash left after it: ****");
    await expect(page.getByTestId("margin-line")).toContainText("at ****.");
    await expect(page.getByTestId("margin-line")).not.toContainText("1,15,000");
  });
});
