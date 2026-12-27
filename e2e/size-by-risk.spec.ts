import { test, expect, type Page } from "@playwright/test";
import { simulateChain } from "../lib/options";
import { account, lastPut, openApp, phone } from "./action-helpers";

/**
 * "Size by risk" in the order ticket: the amount the user is willing to lose and the stop-loss price give the quantity (whole lots for a contract), capped by cash,
 * and "Use this quantity" fills the stepper. RELIANCE's live price is 1,500 in these tests (the mocked market feed).
 */
const SHARE = "/app/watchlist?act=order&s=RELIANCE&side=buy";

const fold = (page: Page) => page.getByTestId("sbr");
async function openFold(page: Page) {
  await page.getByTestId("sbr-toggle").click();
  await expect(page.getByTestId("sbr-body")).toBeVisible();
}
async function size(page: Page, risk: string, stop: string) {
  await page.getByTestId("sbr-risk").fill(risk);
  await page.getByTestId("sbr-stop").fill(stop);
}

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`share ticket, ${w}x${h}`, () => {
    test.use(phone(w, h));

    test("a closed fold by default; the amount and the stop give the quantity, the loss and the money used; Use this quantity fills the stepper and the order fills at it", async ({ page }) => {
      const { puts } = await openApp(page, SHARE);
      await expect(fold(page)).toBeVisible();
      await expect(page.getByTestId("sbr-body")).toHaveCount(0);
      await openFold(page);
      await size(page, "1000", "1495"); // 5 lost per share: 200 shares
      await expect(page.getByTestId("sbr-qty")).toHaveText("200");
      await expect(page.getByTestId("sbr-loss")).toHaveText("₹1,000.00");
      await expect(page.getByTestId("sbr-money")).toHaveText("₹3,00,000.00");
      await expect(page.getByTestId("sbr-cash-cap")).toHaveCount(0);
      await expect(page.getByTestId("order-qty")).toHaveValue("1"); // nothing is filled in until it is asked for
      await page.getByTestId("sbr-use").click();
      await expect(page.getByTestId("order-qty")).toHaveValue("200");
      await expect(page.getByTestId("sbr-used")).toHaveText("Quantity set to 200.");
      await expect(page.getByTestId("action-submit")).toHaveText("Buy RELIANCE · 200");
      await page.getByTestId("action-submit").click();
      await expect(page.getByTestId("result-line")).toContainText("Bought 200 RELIANCE");
      await expect.poll(() => lastPut(puts)?.cash).toBeCloseTo(1_000_000 - 300_000, 1);
    });

    test("it rounds down, so the loss never passes the amount: 1000 at 7 a share is 142 shares, loss 994", async ({ page }) => {
      await openApp(page, SHARE);
      await openFold(page);
      await size(page, "1000", "1493");
      await expect(page.getByTestId("sbr-qty")).toHaveText("142");
      await expect(page.getByTestId("sbr-loss")).toHaveText("₹994.00");
    });

    test("a stop at or above the price is refused for a buy, with the reason, and nothing can be used", async ({ page }) => {
      await openApp(page, SHARE);
      await openFold(page);
      await size(page, "1000", "1500");
      await expect(page.getByTestId("sbr-refused")).toContainText("stop-loss has to be below the entry price (₹1,500.00)");
      await expect(page.getByTestId("sbr-use")).toHaveCount(0);
      await size(page, "1000", "1520");
      await expect(page.getByTestId("sbr-refused")).toContainText("below the entry price");
      await expect(page.getByTestId("order-qty")).toHaveValue("1");
    });

    test("an amount smaller than one share's loss says so; an empty field says what is missing", async ({ page }) => {
      await openApp(page, SHARE);
      await openFold(page);
      await page.getByTestId("sbr-risk").fill("3");
      await expect(page.getByTestId("sbr-waiting")).toContainText("stop-loss price");
      await page.getByTestId("sbr-stop").fill("1495");
      await expect(page.getByTestId("sbr-refused")).toContainText("₹3.00 is less than the loss on one share if the stop is hit (₹5.00)");
    });

    test("with a limit order the entry is the limit price, and the fold says so", async ({ page }) => {
      await openApp(page, SHARE);
      await page.getByTestId("mode-limit").click();
      await page.getByTestId("order-limit").fill("1400");
      await openFold(page);
      await expect(page.getByTestId("sbr-body")).toContainText("limit price ₹1,400.00");
      await size(page, "1000", "1390"); // 10 lost per share: 100 shares at 1,400
      await expect(page.getByTestId("sbr-qty")).toHaveText("100");
      await expect(page.getByTestId("sbr-money")).toHaveText("₹1,40,000.00");
      await page.getByTestId("sbr-use").click();
      await expect(page.getByTestId("action-submit")).toHaveText("Buy RELIANCE · 100");
    });

    test("cash caps it: 66 shares are all 1,00,000 covers, and the fold says what the amount alone would have allowed", async ({ page }) => {
      await openApp(page, SHARE, account({ cash: 100_000 }));
      await openFold(page);
      await size(page, "100000", "1495");
      await expect(page.getByTestId("sbr-qty")).toHaveText("66");
      await expect(page.getByTestId("sbr-money")).toHaveText("₹99,000.00");
      await expect(page.getByTestId("sbr-loss")).toHaveText("₹330.00");
      await expect(page.getByTestId("sbr-cash-cap")).toContainText("Limited by your virtual cash");
      await expect(page.getByTestId("sbr-cash-cap")).toContainText("20000 shares");
      await page.getByTestId("sbr-use").click();
      await page.getByTestId("action-submit").click();
      await expect(page.getByTestId("result-status")).toHaveText("Order filled"); // the ticket's own funds check agrees
    });

    test("a sale has no fold: paper trading cannot sell short, so there is nothing to size", async ({ page }) => {
      await openApp(page, "/app/watchlist?act=order&s=RELIANCE&side=sell", account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1400 } } }));
      await expect(page.getByTestId("order-qty")).toBeVisible();
      await expect(fold(page)).toHaveCount(0);
    });

    test("privacy mode masks the loss and the money used, and the page is not wider than the screen with the fold open", async ({ page }) => {
      await page.addInitScript(() => window.localStorage.setItem("zestoxx:privacy:v1", "1"));
      await openApp(page, SHARE);
      await openFold(page);
      await size(page, "1000", "1495");
      await expect(page.getByTestId("sbr-qty")).toHaveText("200"); // the quantity is not an amount of money
      await expect(page.getByTestId("sbr-loss")).toHaveText("***");
      await expect(page.getByTestId("sbr-money")).toHaveText("****");
      await expect(page.getByTestId("sbr-result")).not.toContainText("₹");
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(wide).toBe(false);
      for (const id of ["sbr-toggle", "sbr-use"]) {
        const box = (await page.getByTestId(id).boundingBox())!;
        expect(box.height, id).toBeGreaterThanOrEqual(44);
      }
    });
  });
}

test.describe("option ticket", () => {
  test.use(phone());
  const EXPIRY = "2026-11-26";
  const chain = { ...simulateChain("NIFTY50", 25250, EXPIRY, new Date("2026-11-11T08:20:00Z")), source: "live", expiry: EXPIRY, expiries: [EXPIRY] };
  const LOT = chain.lotSize;
  const address = (side: "buy" | "sell") => `/app/options?act=option&u=NIFTY50&x=${EXPIRY}&k=25250&t=CE&side=${side}`;
  const open = (page: Page, side: "buy" | "sell" = "buy") =>
    openApp(page, address(side), account({ cash: 10_000_000 }), async (p) => {
      await p.route("**/api/options-chain**", (r) => r.fulfill({ json: chain }));
      await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: [EXPIRY], lot: LOT } }));
      await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    });
  const premium = async (page: Page) => Number((await page.getByTestId("strip-price").innerText()).replace(/[^0-9.]/g, ""));

  test("the amount gives whole lots: a 10-point stop and the loss on 2.5 lots buys 2 lots, and Use this quantity fills the lots", async ({ page }) => {
    await open(page);
    const p = await premium(page);
    expect(p).toBeGreaterThan(20);
    await openFold(page);
    const stop = (Math.round(p * 100) - 1000) / 100; // 10 points below the premium
    await size(page, String(Math.round(2.5 * LOT * 10)), String(stop));
    await expect(page.getByTestId("sbr-qty")).toHaveText(`2 lots · ${2 * LOT} units`);
    await expect(page.getByTestId("sbr-loss")).toHaveText(`₹${(2 * LOT * 10).toLocaleString("en-IN")}.00`);
    await page.getByTestId("sbr-use").click();
    await expect(page.getByTestId("order-lots")).toHaveValue("2");
    await expect(page.getByTestId("order-qty-units")).toHaveText(String(2 * LOT));
    await expect(page.getByTestId("sbr-used")).toHaveText("Lots set to 2.");
  });

  test("an amount below the loss on one lot buys none, and says what one lot would lose", async ({ page }) => {
    await open(page);
    const p = await premium(page);
    await openFold(page);
    await size(page, String(LOT * 10 - 1), String((Math.round(p * 100) - 1000) / 100));
    await expect(page.getByTestId("sbr-refused")).toContainText(`less than the loss on one lot if the stop is hit (₹${(LOT * 10).toLocaleString("en-IN")}.00)`);
  });

  test("a stop above the premium is refused; a sale has no fold", async ({ page }) => {
    await open(page);
    const p = await premium(page);
    await openFold(page);
    await size(page, "5000", String(p + 5));
    await expect(page.getByTestId("sbr-refused")).toContainText("below the entry price");
    await open(page, "sell");
    await expect(fold(page)).toHaveCount(0);
  });
});

test.describe("desktop order panel", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test("the same fold sits under the quantity; the quantity box takes the result", async ({ page }) => {
    await openApp(page, "/app/trade/RELIANCE");
    await openFold(page);
    await size(page, "1000", "1495");
    await expect(page.getByTestId("sbr-qty")).toHaveText("200");
    await page.getByTestId("sbr-use").click();
    await expect(page.getByLabel("Quantity", { exact: true })).toHaveValue("200");
  });
});
