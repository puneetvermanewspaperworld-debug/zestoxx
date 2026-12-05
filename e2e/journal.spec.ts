import { test, expect, type Page } from "@playwright/test";
import { mockMarket } from "./chart-helpers";
import { hydrated } from "./hydrate";
import fs from "node:fs";

/**
 * The trade journal, with the saved portfolio mocked at the network. The account is the hand-worked one of lib/journal.test.ts:
 *   TCS +100 (10 Nov), INFY -40, RELIANCE -50 (two buys at 100 and 120, average 110, sold 5 at 130 and 15 at 100), SBIN 0, HDFCBANK still open.
 */
type Fill = { id: number; symbol: string; side: "buy" | "sell"; qty: number; price: number; mode: "market"; time: string; orderType: "MARKET"; status: "filled"; date: string };
let n = 0;
const f = (symbol: string, side: "buy" | "sell", qty: number, price: number, date: string): Fill => ({ id: ++n, symbol, side, qty, price, mode: "market", time: `10:00:${String(10 + n).padStart(2, "0")} AM`, orderType: "MARKET", status: "filled", date });
const OLDEST_FIRST = [
  f("TCS", "buy", 10, 50, "2026-11-02"), f("TCS", "sell", 10, 60, "2026-11-03"),
  f("INFY", "buy", 4, 100, "2026-11-04"), f("INFY", "sell", 4, 90, "2026-11-05"),
  f("RELIANCE", "buy", 10, 100, "2026-11-06"), f("RELIANCE", "buy", 10, 120, "2026-11-09"), f("RELIANCE", "sell", 5, 130, "2026-11-11"), f("RELIANCE", "sell", 15, 100, "2026-11-12"),
  f("SBIN", "buy", 5, 10, "2026-11-13"), f("SBIN", "sell", 5, 10, "2026-11-13"),
  f("HDFCBANK", "buy", 3, 200, "2026-11-16"),
];
const LOG = [...OLDEST_FIRST].reverse();
const TCS_KEY = `TCS|2026-11-02|${OLDEST_FIRST[0].time}|10`;

type Portfolio = { watchlist: string[]; cash: number; holdings: Record<string, { qty: number; avgPrice: number }>; orderLog: Fill[]; alerts: unknown[]; journal?: unknown };
const account = (extra: Partial<Portfolio> = {}): Portfolio => ({ watchlist: ["RELIANCE"], cash: 900_000, holdings: { HDFCBANK: { qty: 3, avgPrice: 200 } }, orderLog: LOG, alerts: [], ...extra });

async function open(page: Page, p: Portfolio = account(), o: { privacy?: boolean } = {}) {
  const puts: Portfolio[] = [];
  await mockMarket(page);
  await page.route("**/api/portfolio", (r) => {
    if (r.request().method() === "PUT") {
      puts.push(JSON.parse(r.request().postData() ?? "{}"));
      return r.fulfill({ json: { ok: true } });
    }
    return r.fulfill({ json: p });
  });
  if (o.privacy) await page.addInitScript(() => window.localStorage.setItem("zestoxx:privacy:v1", "1"));
  await page.goto("/app/journal", { waitUntil: "domcontentloaded" });
  await hydrated(page.getByTestId("app-content"));
  const x = page.getByTestId("guest-notice-dismiss");
  if (await x.isVisible()) await x.click();
  return puts;
}
const val = (page: Page, id: string) => page.getByTestId(`j-${id}-value`);
const money = (s: string) => Number(s.replace(/[^0-9.]/g, ""));

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("the numbers are the hand-worked ones: 4 closed trades, win rate 25%, average win 100, average loss 45, expectancy 2.50, drawdown 90, profit 10", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("j-closed")).toContainText("1 won · 2 lost · 1 flat");
    await expect(val(page, "closed")).toHaveText("4");
    await expect(val(page, "winrate")).toHaveText("25.0%");
    await expect(val(page, "avgwin")).toHaveText("+₹100.00");
    await expect(val(page, "avgloss")).toHaveText("−₹45.00");
    await expect(val(page, "expectancy")).toHaveText("+₹2.50");
    await expect(val(page, "drawdown")).toHaveText("₹90.00");
    await expect(val(page, "pnl")).toHaveText("+₹10.00");
    await expect(page.getByTestId("j-basis")).toContainText("last 11 filled orders");
  });

  test("charges are an estimate, labelled as one, and the brokerage field changes them", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("j-charges-note")).toContainText("the paper account charged nothing");
    await expect(page.getByTestId("j-charges-note")).toContainText("6 Dec 2026");
    const c0 = money((await val(page, "charges").innerText()));
    expect(c0).toBeGreaterThan(60); // four trades, each with a depository charge of 15.34
    // gross 10, after charges is gross minus the estimate
    const after0 = (await val(page, "after").innerText()).replace("−", "-").replace(/[^0-9.+-]/g, "");
    expect(Math.abs(Number(after0) - (10 - c0))).toBeLessThan(0.011);
    await page.getByTestId("j-brokerage").fill("20");
    // 8 orders on the four trades... the estimate rises by more than the 20 x 7 orders it is entered on
    await expect.poll(async () => money(await val(page, "charges").innerText())).toBeGreaterThan(c0 + 140);
  });

  test("each trade is listed, open ones first, with its profit and percentage", async ({ page }) => {
    await open(page);
    const rows = page.getByTestId("j-trade");
    await expect(rows).toHaveCount(5);
    await expect(rows.nth(0)).toHaveAttribute("data-symbol", "HDFCBANK");
    await expect(rows.nth(0)).toHaveAttribute("data-status", "open");
    await expect(rows.nth(0).getByTestId("j-trade-pnl")).toHaveText("--");
    const rel = page.locator('[data-testid="j-trade"][data-symbol="RELIANCE"]');
    await expect(rel.getByTestId("j-trade-pnl")).toHaveText("−₹50.00");
    await expect(rel).toContainText("−2.27%");
    await expect(rel).toContainText("Closed · Fri 6 Nov to Thu 12 Nov · 20 @ ₹110.00");
  });

  test("a note and tags are written, saved with the portfolio, listed under profit by tag, and filterable", async ({ page }) => {
    const puts = await open(page);
    const tcs = page.locator('[data-testid="j-trade"][data-symbol="TCS"]');
    await tcs.getByTestId("j-trade-toggle").click();
    await tcs.getByTestId("j-note").fill("Bought the dip at support");
    await tcs.getByTestId("j-tag-input").fill("Breakout");
    await tcs.getByTestId("j-tag-input").press("Enter");
    await tcs.getByTestId("j-tag-input").fill("swing");
    await tcs.getByTestId("j-tag-add").click();
    await expect(tcs.getByTestId("j-tag-list")).toContainText("breakout ×");
    await expect(tcs.getByTestId("j-tag-list")).toContainText("swing ×");
    await tcs.getByTestId("j-save").click();
    await expect(tcs.getByTestId("j-saved")).toHaveText("Saved");
    await expect(tcs.getByTestId("j-trade-tags")).toHaveText(/breakout\s*swing/);
    // saved with the portfolio, under the trade's stable key
    await expect.poll(() => puts.at(-1)?.journal).toMatchObject({ [TCS_KEY]: { note: "Bought the dip at support", tags: ["breakout", "swing"] } });
    // profit by tag: the trade counts under both, and the others are untagged
    await expect(page.getByTestId("j-tag-breakout")).toContainText("1");
    await expect(page.getByTestId("j-tag-breakout")).toContainText("100%");
    await expect(page.getByTestId("j-tag-breakout")).toContainText("+₹100.00");
    await expect(page.getByTestId("j-tag-swing")).toContainText("+₹100.00");
    await expect(page.getByTestId("j-tag-untagged")).toContainText("−₹90.00"); // INFY -40, RELIANCE -50, SBIN 0
    // filter
    await page.getByTestId("j-filter-breakout").click();
    await expect(page.getByTestId("j-trade")).toHaveCount(1);
    await page.getByTestId("j-filter-all").click();
    await expect(page.getByTestId("j-trade")).toHaveCount(5);
  });

  test("a saved note and tags come back after a reload, and tags can be removed", async ({ page }) => {
    await open(page, account({ journal: { [TCS_KEY]: { note: "from a past visit", tags: ["earnings"], at: 1 } } }));
    const tcs = page.locator('[data-testid="j-trade"][data-symbol="TCS"]');
    await expect(tcs.getByTestId("j-trade-tags")).toHaveText("earnings");
    await tcs.getByTestId("j-trade-toggle").click();
    await expect(tcs.getByTestId("j-note")).toHaveValue("from a past visit");
    await tcs.getByRole("button", { name: "Remove tag earnings" }).click();
    await tcs.getByTestId("j-save").click();
    await expect(tcs.getByTestId("j-trade-tags")).toHaveCount(0);
  });

  test("Export CSV downloads one row per trade with the note and tags, and a note cannot run as a formula", async ({ page }) => {
    await open(page, account({ journal: { [TCS_KEY]: { note: "=1+1", tags: ["breakout"], at: 1 } } }));
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("j-export").click()]);
    expect(dl.suggestedFilename()).toMatch(/^zestoxx-journal-\d{4}-\d{2}-\d{2}\.csv$/);
    const text = fs.readFileSync((await dl.path())!, "utf8").replace(/^﻿/, "");
    const lines = text.trimEnd().split("\r\n");
    expect(lines[0]).toBe("Symbol,Status,Entry date,Exit date,Quantity,Average entry,Average exit,P&L (gross),P&L %,Estimated charges,P&L after estimated charges,Tags,Note");
    expect(lines).toHaveLength(6);
    const tcsRow = lines.find((l) => l.startsWith("TCS,"))!;
    expect(tcsRow).toMatch(/^TCS,closed,2026-11-02,2026-11-03,10,50\.00,60\.00,100\.00,20\.00,[0-9.]+,[0-9.]+,breakout,'=1\+1$/);
    expect(lines.find((l) => l.startsWith("RELIANCE,"))).toContain(",-50.00,-2.27,");
    expect(lines.find((l) => l.startsWith("HDFCBANK,"))).toMatch(/^HDFCBANK,open,2026-11-16,,3,200\.00,,0\.00,,,,,$/);
  });

  test("with no orders the page says there are no trades yet", async ({ page }) => {
    await open(page, account({ orderLog: [], holdings: {} }));
    await expect(page.getByTestId("j-empty")).toContainText("No trades yet");
    await expect(page.getByTestId("j-export")).toHaveCount(0);
  });

  test("a sale with no purchase in the kept history is left out, and the page says so", async ({ page }) => {
    await open(page, account({ orderLog: [f("TCS", "sell", 10, 60, "2026-11-03"), f("INFY", "buy", 4, 100, "2026-11-04")].reverse() }));
    await expect(page.getByTestId("j-basis")).toContainText("1 sale has no purchase in that history and is left out");
    await expect(page.getByTestId("j-trade")).toHaveCount(1);
  });

  test("privacy mode hides profit and loss as ***, and leaves counts and rates", async ({ page }) => {
    await open(page, account(), { privacy: true });
    await expect(val(page, "pnl")).toHaveText("***");
    await expect(val(page, "avgwin")).toHaveText("***");
    await expect(val(page, "expectancy")).toHaveText("***");
    await expect(page.locator('[data-testid="j-trade"][data-symbol="TCS"]').getByTestId("j-trade-pnl")).toHaveText("***");
    await expect(val(page, "closed")).toHaveText("4");
    await expect(val(page, "winrate")).toHaveText("25.0%");
  });

  test("nothing scrolls sideways, and every control is 44px", async ({ page }) => {
    await open(page);
    const tcs = page.locator('[data-testid="j-trade"][data-symbol="TCS"]');
    await tcs.getByTestId("j-trade-toggle").click();
    await tcs.getByTestId("j-tag-input").fill("breakout");
    await tcs.getByTestId("j-tag-add").click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    for (const id of ["j-export", "j-brokerage", "j-trade-toggle", "j-note", "j-tag-input", "j-tag-add", "j-save"]) {
      const box = await page.getByTestId(id).first().boundingBox();
      expect(box!.height, id).toBeGreaterThanOrEqual(43.5);
    }
    for (const b of await tcs.getByTestId("j-tag-list").getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  });
});

test.describe("on a wide screen", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("the sidebar has the Journal, and the results sit in four columns", async ({ page }) => {
    await mockMarket(page);
    await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: account() })));
    await page.goto("/app/dashboard", { waitUntil: "domcontentloaded" });
    await hydrated(page.getByTestId("app-content"));
    await page.getByRole("link", { name: "Journal", exact: true }).click();
    await expect(page).toHaveURL(/\/app\/journal$/);
    await expect(val(page, "closed")).toHaveText("4");
    const a = (await page.getByTestId("j-closed").boundingBox())!;
    const b = (await page.getByTestId("j-avgloss").boundingBox())!;
    expect(Math.abs(a.y - b.y)).toBeLessThan(2); // first four cards on one row
  });
});
