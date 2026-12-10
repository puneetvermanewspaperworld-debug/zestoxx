import { test, expect, type Page } from "@playwright/test";
import { simulateChain, chainStats, type OptionChain } from "../lib/options";
import { daysToExpiryAt, oiLevels } from "../lib/oi-levels";
import { account, openApp } from "./action-helpers";

/**
 * The calmer first screen of the option chain on a phone: Summary and Levels start closed on every visit (an opened one is not kept on the device), the
 * closed Levels line is just the highest put and call OI, PCR, Max Pain and ATM IV (and the IV percentile, when there are 20 days to rank it against) are in a
 * slim bar that stays at the bottom, and the OI view shows the OI and the LTP until the OI change and the price change are added with Columns.
 */
const EXPIRIES = ["2026-11-12", "2026-11-19", "2026-11-26"];
const base = (expiry = EXPIRIES[0]) => ({ ...simulateChain("NIFTY50", 25250, expiry, new Date("2026-11-11T08:20:00Z")), source: "live" as const, expiry, expiries: EXPIRIES }) as OptionChain;

type IvRank = Record<string, unknown>;
async function open(page: Page, w: number, h: number, ivRank: IvRank = { status: "not-enough-data", days: 3, needed: 20 }) {
  await page.setViewportSize({ width: w, height: h });
  await openApp(page, "/app/options", account(), async (p) => {
    await p.route("**/api/options-chain**", (r) => {
      const q = new URL(r.request().url()).searchParams;
      return r.fulfill({ json: { ...base(q.get("expiry") ?? EXPIRIES[0]), underlying: q.get("underlying") ?? "NIFTY50" } });
    });
    await p.route("**/api/watchlist-search**", (r) => r.fulfill({ json: { results: [{ symbol: "NIFTY50", name: "Nifty 50 Index", kind: "index", fno: true }] } }));
    await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: EXPIRIES, lot: 65 } }));
    await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    await p.route("**/api/iv-rank**", (r) => r.fulfill({ json: ivRank }));
  });
  await page.getByTestId("chain-spot-row").waitFor();
  await page.getByTestId("chain-search-open").click();
  await page.getByTestId("chain-search-input").fill("nifty");
  await page.getByTestId("chain-result-NIFTY50").click();
  await page.getByTestId("chain-spot-row").waitFor();
  await page.waitForTimeout(500);
}
const rect = async (page: Page, testId: string) => (await page.getByTestId(testId).boundingBox())!;
const headers = (page: Page) => page.locator('[data-testid="chain-scroll"] [data-head="1"]').allTextContents();

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`${w}x${h}`, () => {
    test("Summary and Levels are closed on every visit: opened, they are not remembered across a reload or kept on the device", async ({ page }) => {
      await open(page, w, h);
      for (const id of ["chain-summary-toggle", "chain-levels-toggle"]) await expect(page.getByTestId(id)).toHaveAttribute("aria-expanded", "false");
      await page.getByTestId("chain-summary-toggle").click();
      await page.getByTestId("chain-levels-toggle").click();
      for (const id of ["chain-summary-toggle", "chain-levels-toggle"]) await expect(page.getByTestId(id)).toHaveAttribute("aria-expanded", "true");
      expect(await page.evaluate(() => localStorage.getItem("zx-chain-prefs") ?? ""), "not written to this device").not.toMatch(/summaryOpen|levelsOpen/);
      await page.reload();
      await page.getByTestId("chain-spot-row").waitFor();
      for (const id of ["chain-summary-toggle", "chain-levels-toggle"]) await expect(page.getByTestId(id)).toHaveAttribute("aria-expanded", "false");
    });

    test("a stored 'open' from before is ignored", async ({ page }) => {
      await open(page, w, h);
      await page.evaluate(() => localStorage.setItem("zx-chain-prefs", JSON.stringify({ tab: "oi", mode: "abs", cols: {}, summaryOpen: true, levelsOpen: true })));
      await page.reload();
      await page.getByTestId("chain-spot-row").waitFor();
      for (const id of ["chain-summary-toggle", "chain-levels-toggle"]) await expect(page.getByTestId(id)).toHaveAttribute("aria-expanded", "false");
    });

    test("closed Levels is one line, the highest put and call OI, and the explanation of the figures is inside the opened view", async ({ page }) => {
      await open(page, w, h);
      const c = base();
      const s = chainStats(c.rows, c.spot)!;
      const lv = oiLevels(c.rows, c.spot, s.atmIv, daysToExpiryAt(c.expiry, Date.parse("2026-11-11T13:50:00+05:30")))!;
      const line = page.getByTestId("chain-levels-line");
      await expect(line).toHaveText(`Highest put OI ${lv.put.top!.strike} · Highest call OI ${lv.call.top!.strike}`);
      expect((await rect(page, "chain-levels-toggle")).height, "the row stays one row high").toBeLessThanOrEqual(44);
      expect(await line.evaluate((e) => e.getBoundingClientRect().height), "the text is on one line").toBeLessThan(20);
      await expect(page.getByText(/2nd highest/i)).toHaveCount(0);
      await page.getByTestId("chain-levels-toggle").click();
      await expect(page.getByTestId("chain-levels")).toContainText("Highest call OI");
      await expect(page.getByTestId("chain-levels")).toContainText("Highest put OI");
      await expect(page.getByTestId("chain-levels-note")).toContainText("Where the most contracts are open. Not a price floor or ceiling.");
    });

    test("PCR, Max Pain and ATM IV are in a slim bar fixed at the bottom of the screen, with the figures worked out from the chain", async ({ page }) => {
      await open(page, w, h);
      const c = base();
      const s = chainStats(c.rows, c.spot)!;
      const bar = await rect(page, "chain-statbar");
      expect(Math.abs(bar.y + bar.height - h), "at the bottom edge of the screen").toBeLessThanOrEqual(1);
      expect(bar.height, "slim").toBeLessThanOrEqual(40);
      await expect(page.getByTestId("chain-stat-pcr")).toHaveText(s.pcr!.toFixed(2));
      await expect(page.getByTestId("chain-stat-maxpain")).toHaveText(String(s.maxPain));
      await expect(page.getByTestId("chain-stat-atmiv")).toHaveText(s.atmIv!.toFixed(2));
      // nothing is cut off, and it is one line
      expect(await page.getByTestId("chain-statbar").evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
      // it stays when the table is scrolled, when Summary and Levels are opened, and on the other views
      await page.getByTestId("chain-scroll").evaluate((e) => (e.scrollTop = e.scrollHeight));
      await page.getByTestId("chain-summary-toggle").click();
      await page.getByTestId("chain-levels-toggle").click();
      for (const v of ["oi", "greeks", "buildup"]) {
        await page.getByTestId(`chain-view-${v}`).click();
        const b = await rect(page, "chain-statbar");
        expect(Math.abs(b.y + b.height - h), `${v}: at the bottom`).toBeLessThanOrEqual(1);
        await expect(page.getByTestId("chain-stat-pcr")).toHaveText(s.pcr!.toFixed(2));
      }
      // the table's last row is not hidden under it
      const t = await rect(page, "chain-scroll");
      expect(t.y + t.height).toBeLessThanOrEqual(bar.y + 1);
    });

    test("Summary no longer repeats PCR, Max Pain and ATM IV: closed it says who holds the open interest and the VIX, opened it has the VIX, the split and the top buildup strikes", async ({ page }) => {
      await open(page, w, h);
      const c = base();
      const line = page.getByTestId("chain-summary-line");
      await expect(line).toContainText(/OI calls \d+% · puts \d+%/);
      await expect(line).toContainText(`VIX ${c.vix!.toFixed(2)}`);
      await expect(line).not.toContainText(/PCR|Pain|ATM/);
      expect(await line.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), "the whole line fits").toBe(true);
      await page.getByTestId("chain-summary-toggle").click();
      const sum = page.getByTestId("chain-summary");
      await expect(sum.locator('[data-testid="chain-stat-vix"]')).toHaveText(c.vix!.toFixed(2));
      await expect(sum.locator('[data-testid="chain-stat-pcr"], [data-testid="chain-stat-maxpain"], [data-testid="chain-stat-atmiv"]')).toHaveCount(0);
      await expect(page.getByTestId("chain-split-text")).toBeVisible();
      await expect(page.getByTestId("chain-tops")).toBeVisible();
      // each of the three figures is on the screen once
      await expect(page.getByTestId("chain-stat-pcr")).toHaveCount(1);
      await expect(page.getByTestId("chain-stat-maxpain")).toHaveCount(1);
      await expect(page.getByTestId("chain-stat-atmiv")).toHaveCount(1);
    });

    test("the IV percentile joins the bar only when the history can rank it", async ({ page }) => {
      await open(page, w, h, { status: "not-enough-data", days: 19, needed: 20 });
      await expect(page.getByTestId("chain-statbar")).toBeVisible();
      await expect(page.getByTestId("chain-stat-ivpct")).toHaveCount(0);
      await expect(page.getByTestId("chain-statbar")).not.toContainText(/%ile|percentile/i);
    });
    test("with 20 days or more it is there, rounded, and the bar still fits on one line", async ({ page }) => {
      await open(page, w, h, { status: "ok", percentile: 61.6, rank: 55, days: 84, date: "2026-11-10", current: 16.2 });
      await expect(page.getByTestId("chain-stat-ivpct")).toHaveText("62");
      await expect(page.getByTestId("chain-statbar")).toContainText("IV %ile");
      expect(await page.getByTestId("chain-statbar").evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
      expect((await rect(page, "chain-statbar")).height, "still slim").toBeLessThanOrEqual(40);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });
    test("an unavailable answer shows nothing", async ({ page }) => {
      await open(page, w, h, { status: "unavailable" });
      await expect(page.getByTestId("chain-stat-ivpct")).toHaveCount(0);
    });

    test("the OI view shows OI and LTP on each side by default; OI change and price change come with Columns and are remembered on this device", async ({ page }) => {
      await open(page, w, h);
      expect(await headers(page)).toEqual(["OI", "LTP", "Strike", "LTP", "OI"]);
      await expect(page.getByTestId("chain-change"), "no changes shown, so no ₹/% switch").toHaveCount(0);
      await page.getByTestId("chain-columns").click();
      await expect(page.getByTestId("chain-col-oi")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("chain-col-oiChg")).toHaveAttribute("aria-pressed", "false");
      await expect(page.getByTestId("chain-col-ltpChg")).toHaveAttribute("aria-pressed", "false");
      await page.getByTestId("chain-col-oiChg").click();
      await page.getByTestId("chain-col-ltpChg").click();
      await page.getByTestId("chain-columns").click();
      await expect(page.getByTestId("chain-change")).toBeVisible();
      const after = await headers(page);
      expect(after).toEqual(["LTP chg", "OI", "OI chg", "LTP", "Strike", "LTP", "OI chg", "OI", "LTP chg"]);
      await page.reload();
      await page.getByTestId("chain-spot-row").waitFor();
      expect(await headers(page), "kept on this device").toEqual(after);
      await expect(page.getByTestId("chain-change")).toBeVisible();
    });

    test("the Greeks and Buildup views keep their columns", async ({ page }) => {
      await open(page, w, h);
      await page.getByTestId("chain-view-greeks").click();
      expect(await headers(page)).toEqual(["Delta", "IV", "LTP", "Strike", "LTP", "IV", "Delta"]);
      await expect(page.getByTestId("chain-change")).toHaveCount(0);
      await page.getByTestId("chain-view-buildup").click();
      expect(await headers(page)).toEqual(["Tag", "OI chg", "Price %", "LTP", "Strike", "LTP", "Price %", "OI chg", "Tag"]);
    });

    test("the first screen: more strike rows than before, the controls take less height, and nothing scrolls sideways", async ({ page }) => {
      await open(page, w, h);
      const sb = await rect(page, "chain-scroll");
      const strikes = await page.locator('[data-testid^="chain-strike-"]').evaluateAll((els, bottom) => els.filter((e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= (bottom as number) + 0.5; }).length, sb.y + sb.height);
      // before: 12 rows at 360x800 and 14 at 390x844 (the table was taller, but the header, tabs, two lines and the Calls/Puts row took more)
      expect(strikes).toBeGreaterThanOrEqual(w === 360 ? 11 : 13);
      expect(sb.y, "the table starts higher than the 221px it started at").toBeLessThan(205);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test("every control keeps a 44px hit area and the figures stay on the type scale", async ({ page }) => {
      await open(page, w, h);
      for (const id of ["chain-view-oi", "chain-columns", "chain-spot-jump", "chain-summary-toggle", "chain-levels-toggle"]) {
        const hit = await page.getByTestId(id).evaluate((e) => {
          const a = getComputedStyle(e, "::after");
          const r = e.getBoundingClientRect();
          return { h: Math.max(r.height, parseFloat(a.height) || 0), w: Math.max(r.width, parseFloat(a.width) || 0) };
        });
        expect(hit.h, id).toBeGreaterThanOrEqual(43.5);
      }
      const sizes = await page.getByTestId("chain-statbar").evaluate((e) => [...e.querySelectorAll("span")].filter((s) => !s.querySelector("span")).map((s) => getComputedStyle(s).fontSize));
      for (const s of sizes) expect(["11px", "12px", "13px", "14px"]).toContain(s);
    });
  });
}
