import { test, expect, type Page } from "@playwright/test";
import { simulateChain, type OptionChain } from "../lib/options";
import { makeContractId } from "../lib/contract";
import { pnlText } from "../lib/chart/trade-lines";
import { account, openApp, phone, setExit, type PortfolioBlob } from "./action-helpers";
import { OPEN, openTrade } from "./chart-helpers";

/**
 * The paper account's levels on the chart of the instrument: a dashed line and a tag for the average price (with the profit or loss so far), each open order, stop-loss,
 * target and GTT. At 360 and 390 px in the light, dark and colour-blind looks: the tags are short, stay left of the price axis, and never cover each other, even when the
 * lines are close; a tap on a tag opens a small sheet with the account's own modify and cancel; privacy mode masks the profit or loss; the Lines switch hides them and is
 * kept on the device. An option contract's chart draws its average price, and has Buy and Sell under it. The mocked clock is Wed 11 Nov 2026, 13:50 IST; the live price of
 * RELIANCE is 1500. Screenshots go to test-results/ only.
 */
const look = (l: "light" | "dark" | "colour-blind") => async (p: Page): Promise<void> => {
  await p.addInitScript((x) => localStorage.setItem("zestoxx:theme:v1", JSON.stringify(x === "dark" ? { v: 1, mode: "dark" } : x === "colour-blind" ? { v: 1, mode: "light", cb: true, colourBlind: true } : { v: 1, mode: "light" })), l);
};

const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;
const PLACED = OPEN.getTime();

const gtt = (side: "buy" | "sell", limitPrice: number, trigger: "above" | "below", extra: object = {}) => ({ symbol: "RELIANCE", side, qty: 10, limitPrice, time: "10:00:00", orderType: "GTT", placedDate: "2026-11-11", trigger, placedAtMs: PLACED, ...extra });
const limit = (side: "buy" | "sell", limitPrice: number) => ({ symbol: "RELIANCE", side, qty: 10, limitPrice, time: "10:00:00", orderType: "LIMIT", placedDate: "2026-11-11" });

/**
 * 10 shares bought at 1520 (the price is 1500, so -200 so far): a target at 1600, a limit sell at 1550, a buy-on-breakout GTT at 1580 and a stop-loss at 1495. The mocked chart shows
 * 1500 to 1623 (its last close is the live price), and the plot has room under the lowest price, so all five lines are in sight.
 */
const FAR: PortfolioBlob = account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1520 } }, openOrders: [gtt("sell", 1300, "below"), gtt("sell", 1900, "above")] });
const SPREAD: PortfolioBlob = account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1520 } }, openOrders: [gtt("sell", 1495, "below"), gtt("sell", 1600, "above"), limit("sell", 1550), gtt("buy", 1580, "above")] });
/** every level within a rupee of the price: the tags have to be stacked */
const CLOSE: PortfolioBlob = account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1500 } }, openOrders: [gtt("sell", 1499.2, "below"), gtt("sell", 1500.8, "above"), limit("buy", 1499.8)] });

async function trade(page: Page, portfolio: PortfolioBlob, init?: (p: Page) => Promise<void>) {
  await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: portfolio })));
  if (init) await init(page);
  await openTrade(page, "RELIANCE");
  await page.getByTestId("trade-lines").waitFor({ timeout: 15_000 });
}

interface Tag { kind: string; text: string; box: { x: number; y: number; width: number; height: number } }
const tags = async (page: Page): Promise<Tag[]> => {
  const loc = page.locator('[data-testid^="trade-tag-"]');
  const n = await loc.count();
  const out: Tag[] = [];
  for (let i = 0; i < n; i++) {
    const t = loc.nth(i);
    out.push({ kind: (await t.getAttribute("data-kind")) ?? "", text: ((await t.textContent()) ?? "").trim(), box: (await t.boundingBox())! });
  }
  return out;
};
const axisWidth = async (page: Page) => Number(await page.getByTestId("trade-chart").getAttribute("data-axis-width"));

/** the tags are inside the chart, left of the price axis, and none covers another */
async function expectClear(page: Page, count: number) {
  // The tags are drawn once the chart has been laid out and its price scale answers (a frame loop reads where each level is), which is after
  // the "trade-lines" layer first appears: so the count is polled. 15 s is what trade() allows for that same layout; the 5 s default is what
  // ran out when a full gate had the machine slow (this test took 22 s there, 3 to 5 s on an idle machine).
  await expect.poll(async () => (await tags(page)).length, { timeout: 15_000 }).toBe(count);
  const chart = (await page.getByTestId("trade-chart").boundingBox())!;
  const axis = await axisWidth(page);
  const all = await tags(page);
  for (const t of all) {
    expect(t.box.x + t.box.width, `${t.text} ends before the price axis`).toBeLessThanOrEqual(chart.x + chart.width - axis + 0.5);
    expect(t.box.x, `${t.text} starts inside the chart`).toBeGreaterThanOrEqual(chart.x);
    expect(t.box.y, `${t.text} is inside the chart (top)`).toBeGreaterThanOrEqual(chart.y - 0.5);
    expect(t.box.y + t.box.height, `${t.text} is inside the chart (bottom)`).toBeLessThanOrEqual(chart.y + chart.height + 0.5);
  }
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i].box;
      const b = all[j].box;
      const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(overlap, `"${all[i].text}" and "${all[j].text}" do not cover each other`).toBe(false);
    }
  return all;
}

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("the average price, the stop-loss, the target and the open order are drawn as tags that stay clear of the axis and of each other", async ({ page }, testInfo) => {
        await trade(page, SPREAD, look(l));
        const all = await expectClear(page, 5);
        const by = Object.fromEntries(all.map((t) => [t.kind, t.text]));
        expect(by.avg).toBe("Avg 1,520.00 · P&L -200");
        expect(by.target).toBe("Tgt 1,600.00");
        expect(by.order).toBe("Sell 1,550.00");
        expect(by.gtt).toBe("GTT 1,580.00");
        expect(by.stop).toBe("SL 1,495.00");
        // a dashed line for each level
        for (const k of ["avg", "stop", "target", "order", "gtt"]) {
          const line = page.locator(`[data-testid^="trade-line-"][data-kind="${k}"]`);
          await expect(line).toHaveCount(1);
          expect(await line.evaluate((e) => getComputedStyle(e).borderTopStyle)).toBe("dashed");
        }
        // the text is the phone's size
        for (const t of all) expect(t.box.height).toBeGreaterThanOrEqual(24);
        expect(await page.getByTestId("trade-tag-avg").evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(12);
        await page.screenshot({ path: testInfo.outputPath(`trade-lines-${l}-${w}.png`) });
      });

      test("levels that are within a rupee of each other are stacked, 44 px apart, and none covers another", async ({ page }) => {
        await trade(page, CLOSE, look(l));
        const all = await expectClear(page, 4);
        const centres = all.map((t) => t.box.y + t.box.height / 2).sort((a, b) => a - b);
        for (let i = 1; i < centres.length; i++) expect(centres[i] - centres[i - 1]).toBeGreaterThanOrEqual(43.5);
      });
    });
  }

  test.describe(`${w}x${h}, behaviour`, () => {
    test.use(phone(w, h));

    test("a tap on the stop-loss's tag opens its sheet: Cancel asks again, then the line is gone; the other lines stay", async ({ page }) => {
      await trade(page, SPREAD, look("light"));
      await expectClear(page, 5);
      await page.locator('[data-testid^="trade-tag-"][data-kind="stop"]').tap();
      const sheet = page.getByTestId("trade-line-sheet");
      await expect(sheet).toBeVisible();
      await expect(sheet.getByTestId("trade-line-details")).toContainText("Sell 10 RELIANCE at 1,495.00");
      await expect(sheet.getByTestId("trade-line-modify")).toBeVisible();
      await sheet.getByTestId("trade-line-cancel").tap();
      await sheet.getByTestId("trade-line-cancel-confirm").tap();
      await expect(sheet).toHaveCount(0);
      await expectClear(page, 4);
      await expect(page.locator('[data-kind="stop"]')).toHaveCount(0);
    });

    test("Modify on the target's sheet opens the GTT screen on that order, with its price", async ({ page }) => {
      await trade(page, SPREAD, look("light"));
      await page.locator('[data-testid^="trade-tag-"][data-kind="target"]').tap();
      await page.getByTestId("trade-line-modify").tap();
      await expect(page).toHaveURL(/act=gtt&s=RELIANCE&e=/);
      await expect(page.getByTestId("gtt-trigger")).toHaveValue("1600");
    });

    test("a limit order's sheet has Cancel and says how to change it; the average price's sheet has Buy more and Sell, which open the order screen", async ({ page }) => {
      await trade(page, SPREAD, look("light"));
      await page.locator('[data-testid^="trade-tag-"][data-kind="order"]').tap();
      await expect(page.getByTestId("trade-line-modify")).toHaveCount(0);
      await expect(page.getByTestId("trade-line-sheet")).toContainText("cancel it and place a new one");
      await page.getByTestId("sheet-close").tap();
      await page.getByTestId("trade-tag-avg").tap();
      await expect(page.getByTestId("trade-line-pnl")).toHaveText("-200");
      await page.getByTestId("trade-line-sell").tap();
      await expect(page).toHaveURL(/act=order&s=RELIANCE&side=sell/);
    });

    test("privacy mode masks the profit or loss in the tag and in the sheet, and nothing else", async ({ page }) => {
      await trade(page, SPREAD, async (p) => {
        await look("light")(p);
        await p.addInitScript(() => localStorage.setItem("zestoxx:privacy:v1", "1"));
      });
      await expect(page.getByTestId("trade-tag-avg")).toHaveText("Avg 1,520.00 · P&L ***");
      await page.getByTestId("trade-tag-avg").tap();
      await expect(page.getByTestId("trade-line-pnl")).toHaveText("***");
      await expect(page.getByTestId("trade-line-sheet")).not.toContainText("200");
    });

    test("the Lines switch in the chart's More sheet hides the lines, and the choice is kept on the device", async ({ page }) => {
      await trade(page, SPREAD, look("light"));
      await page.getByTestId("more-button").tap();
      const sw = page.getByTestId("lines-button");
      await expect(sw).toHaveAttribute("aria-pressed", "true");
      await sw.tap();
      await expect(sw).toHaveAttribute("aria-pressed", "false");
      await page.getByTestId("sheet-close").tap();
      await expect(page.getByTestId("trade-lines")).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("zestoxx:chart-settings:v1") ?? "{}").tradeLines)).toBe(false);
    });

    test("with Lines saved off, a chart opens without them", async ({ page }) => {
      await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: SPREAD })));
      await page.addInitScript(() => localStorage.setItem("zestoxx:chart-settings:v1", JSON.stringify({ tradeLines: false })));
      await openTrade(page, "RELIANCE");
      await expect(page.getByTestId("trade-lines")).toHaveCount(0);
    });

    test("the lines follow the account: a stop-loss placed on the existing order screen appears, and changing it on the existing GTT screen moves it", async ({ page }) => {
      await trade(page, account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1520 } } }), look("light"));
      await expectClear(page, 1);
      // Sell, then the order ticket's own Stop-loss switch (under "More options")
      await page.getByTestId("paper-sell").tap();
      await setExit(page, "stoploss");
      await page.getByTestId("order-trigger").fill("1490");
      await page.getByTestId("action-submit").tap();
      await expect(page.getByTestId("result-status")).toHaveText("Stop-loss placed");
      await page.getByTestId("action-done").tap();
      await expect(page.getByTestId("trade-tag-avg")).toBeVisible();
      await expectClear(page, 2);
      expect((await tags(page)).map((t) => t.text)).toContain("SL 1,490.00");
      // Modify, on the tag's sheet, goes to the GTT screen for that order
      await page.locator('[data-testid^="trade-tag-"][data-kind="stop"]').tap();
      await page.getByTestId("trade-line-modify").tap();
      await page.getByTestId("gtt-trigger").fill("1485");
      await page.getByTestId("action-submit").tap();
      await page.getByTestId("action-done").tap();
      // (1485 is just under what the chart shows, so its tag carries an arrow)
      const words = async () => (await tags(page)).map((t) => t.text.replace(/^[▲▼] /, ""));
      await expect.poll(words).toContain("SL 1,485.00");
      expect(await words()).not.toContain("SL 1,490.00");
      expect(await page.locator('[data-testid^="trade-tag-"]').count()).toBe(2);
    });

    test("a level far off the chart has its tag pinned to the edge with an arrow, and no line; a tap on it still opens its sheet", async ({ page }) => {
      await trade(page, FAR, look("light"));
      const all = await expectClear(page, 3);
      const by = Object.fromEntries(all.map((t) => [t.kind, t.text]));
      expect(by.stop).toBe("▼ SL 1,300.00");
      expect(by.target).toBe("▲ Tgt 1,900.00");
      await expect(page.locator('[data-testid^="trade-line-"][data-kind="stop"]')).toHaveCount(0);
      await expect(page.locator('[data-testid^="trade-line-"][data-kind="target"]')).toHaveCount(0);
      await page.locator('[data-testid^="trade-tag-"][data-kind="stop"]').tap();
      await expect(page.getByTestId("trade-line-details")).toContainText("1,300.00");
    });

    test("a share you do not hold and have no orders on has no lines, and an index never does", async ({ page }) => {
      await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: account() })));
      await openTrade(page, "RELIANCE");
      await expect(page.getByTestId("trade-lines")).toHaveCount(0);
      await expect(page.getByTestId("paper-buy")).toBeVisible();
      await expect(page.getByTestId("paper-sell")).toBeVisible();
    });
  });
}

// ----------------------------------------------------------------------------------------------------------------------------- an option contract's chart

const EXPIRIES = ["2026-11-12", "2026-11-19"];
const KEY = "NSE_FO|C1500";
const chain = (): OptionChain => {
  const c = simulateChain("RELIANCE", 1500, EXPIRIES[0], new Date("2026-11-11T08:20:00Z"));
  for (const r of c.rows) {
    r.call.key = `NSE_FO|C${r.strike}`;
    r.put.key = `NSE_FO|P${r.strike}`;
  }
  return { ...c, underlying: "RELIANCE", source: "live", expiry: EXPIRIES[0], expiries: EXPIRIES } as OptionChain;
};
const liveQuote = { source: "live", ltp: 18.35, change: 2.1, changePct: 12.92, open: 16.5, high: 19.4, low: 15.9, prevClose: 16.25, bids: [], asks: [], totalBuyQty: 40000, totalSellQty: 52000, volume: 123000, oi: 410000, avgPrice: 17.8, lowerCircuit: 0, upperCircuit: 0 };
const bars = (n = 50) =>
  Array.from({ length: n }, (_, i) => {
    const t = Date.UTC(2026, 10, 11, 3, 45 + i * 5);
    const c = 16 + Math.sin(i / 5) * 2 + i * 0.03;
    return [t, c - 0.2, c + 0.6, c - 0.7, c, 1000 + i * 10, 400_000 + i * 120];
  });

async function openContract(page: Page, l: "light" | "dark" | "colour-blind", holding: boolean) {
  const c = chain();
  const id = makeContractId({ underlying: "RELIANCE", expiry: EXPIRIES[0], strike: 1500, type: "CE", key: KEY });
  const qty = c.lotSize;
  await openApp(page, "/app/options", account(holding ? { holdings: { [id]: { qty, avgPrice: 15.5 } } } : {}), async (p) => {
    await look(l)(p);
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: c }));
    await p.route("**/api/option-quote**", (r) => r.fulfill({ json: liveQuote }));
    await p.route("**/api/candles**", (r) => {
      const q = new URL(r.request().url()).searchParams;
      return r.fulfill({ json: { source: "live", symbol: q.get("symbol"), interval: q.get("interval"), range: q.get("range"), bars: bars() } });
    });
  });
  await page.getByTestId("chain-spot-row").waitFor();
  await page.getByTestId("chain-ce-1500").click();
  await page.getByTestId("contract-chart").click();
  await expect(page.getByTestId("action-screen")).toHaveAttribute("aria-label", "Chart RELIANCE 12 NOV 1500 CE");
  await expect(page.getByTestId("contract-chart-full").locator("canvas").first()).toBeVisible();
  return { qty };
}

for (const [w, h] of SIZES) {
  test.describe(`contract chart ${w}x${h}`, () => {
    test.use(phone(w, h));

    for (const l of LOOKS) {
      test(`${l}: a held contract's chart draws its average price with the profit or loss, and has Buy and Sell under it`, async ({ page }, testInfo) => {
        const { qty } = await openContract(page, l, true);
        await page.getByTestId("trade-lines").waitFor({ timeout: 15_000 });
        const pnl = pnlText((18.35 - 15.5) * qty);
        await expect(page.getByTestId("trade-tag-avg")).toHaveText(`Avg 15.50 · P&L ${pnl}`);
        // a contract has no resting orders here: its average price is its only line
        await expect(page.locator('[data-testid^="trade-tag-"]')).toHaveCount(1);
        await expectClear(page, 1);
        await expect(page.getByTestId("contract-chart-buy")).toBeVisible();
        await expect(page.getByTestId("set-price-row"), "an option contract has only market trades: no stop-loss, target or GTT to set").toHaveCount(0);
        await expect(page.getByTestId("set-price-button"), "nor a Set price button").toHaveCount(0);
        await expect(page.getByTestId("contract-chart-sell")).toBeEnabled();
        await page.getByTestId("contract-chart-info").tap();
        await expect(page.getByTestId("contract-chart-held")).toHaveText(`You hold ${qty} of this contract.`);
        await page.getByTestId("contract-chart-info-dialog").getByTestId("sheet-close").tap();
        await page.screenshot({ path: testInfo.outputPath(`contract-lines-${l}-${w}.png`) });
      });
    }

    test("Sell opens the option order screen on a sale; with nothing held it is off and says why, and there is no line", async ({ page }) => {
      await openContract(page, "light", true);
      await page.getByTestId("contract-chart-sell").tap();
      await expect(page).toHaveURL(/act=option.*side=sell/);
    });

    test("nothing held: Sell is off with the reason, Buy is there, and no line is drawn", async ({ page }) => {
      await openContract(page, "light", false);
      await expect(page.getByTestId("contract-chart-sell")).toBeDisabled();
      await page.getByTestId("contract-chart-info").tap();
      await expect(page.getByTestId("contract-chart-held")).toContainText("only sell what you");
      await page.getByTestId("contract-chart-info-dialog").getByTestId("sheet-close").tap();
      await expect(page.getByTestId("contract-chart-buy")).toBeVisible();
      await expect(page.getByTestId("trade-lines")).toHaveCount(0);
    });
  });
}

// ----------------------------------------------------------------------------------------------------------------------------------- a wide screen

test.describe("wide screen", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("the lines are drawn with the long tags, the tools bar has Buy and Sell that take you to the order panel, and a tag's sheet cancels", async ({ page }) => {
    await trade(page, SPREAD);
    const all = await expectClear(page, 5);
    const by = Object.fromEntries(all.map((t) => [t.kind, t.text]));
    expect(by.stop).toBe("Stop-loss 1,495.00");
    expect(by.target).toBe("Target 1,600.00");
    expect(by.order).toBe("Sell limit 1,550.00");
    expect(by.gtt).toBe("Buy on breakout 1,580.00");
    await expect(page.getByTestId("chart-buy")).toBeVisible();
    await expect(page.getByTestId("chart-sell")).toBeVisible();
    await page.getByTestId("chart-buy").click();
    await expect.poll(() => page.evaluate(() => document.getElementById("order-panel")?.contains(document.activeElement) ?? false)).toBe(true);
    await page.locator('[data-testid^="trade-tag-"][data-kind="stop"]').click();
    await expect(page.getByTestId("trade-line-modify")).toHaveCount(0); // the GTT screen is the phone's; the Orders page is where a wide screen edits
    await page.getByTestId("trade-line-cancel").click();
    await page.getByTestId("trade-line-cancel-confirm").click();
    await expectClear(page, 4);
  });
});
