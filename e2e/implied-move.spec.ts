import { test, expect, type Page } from "@playwright/test";
import { simulateChain, atmRow, type OptionChain } from "../lib/options";
import { impliedMove, impliedMoveBasis, impliedMoveFigure } from "../lib/implied-move";
import { fmtIsoDate } from "../lib/helpers";
import { account, openApp } from "./action-helpers";
import { withTheme } from "./theme-helpers";
import type { IvRankResponse } from "../lib/iv-rank-response";

/**
 * The implied move (the at-the-money straddle of the chosen expiry) and the IV rank, in the option chain's opened Summary. Each says what it is worked out from;
 * before there are enough stored days the rank says how many there are; a figure that cannot be given is "--" with the reason, never a stand-in.
 */
const EXPIRIES = ["2026-11-12", "2026-11-19"];
const chain = (source: "live" | "simulated" = "live", patch?: (rows: OptionChain["rows"], atm: number) => void): OptionChain => {
  const c = simulateChain("NIFTY50", 25250, EXPIRIES[0], new Date("2026-11-11T08:20:00Z"));
  c.rows.forEach((r) => {
    r.call.key = `NSE_FO|C${r.strike}`;
    r.put.key = `NSE_FO|P${r.strike}`;
  });
  patch?.(c.rows, atmRow(c.rows, c.spot)!.strike);
  return { ...c, source, expiry: EXPIRIES[0], expiries: EXPIRIES } as OptionChain;
};

async function open(page: Page, c: OptionChain, iv: IvRankResponse, asked: string[] = []) {
  await openApp(page, "/app/options", account(), async (p) => {
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: c }));
    await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: EXPIRIES, lot: 65 } }));
    await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    await p.route("**/api/iv-rank**", (r) => {
      asked.push(r.request().url());
      return r.fulfill({ json: iv });
    });
  });
  await page.getByTestId("chain-spot-row").waitFor();
  await page.getByTestId("chain-summary-toggle").click();
  await page.getByTestId("chain-summary").waitFor();
}

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`${w}x${h}`, () => {
    test.use({ viewport: { width: w, height: h } });

    test("the implied move is the ATM straddle of the chosen expiry, with its basis; the IV rank is the stored one, with its basis", async ({ page }) => {
      const c = chain();
      await open(page, c, { status: "ok", percentile: 72, rank: 61.4, days: 120, date: "2026-11-10", current: 13.26, low: 9.1, high: 18.9 });
      const m = impliedMove(c.rows, c.spot)!;
      await expect(page.getByTestId("chain-implied-move")).toHaveText(impliedMoveFigure(m));
      // what each is worked out from is behind the info button
      await expect(page.getByTestId("chain-implied-move-note")).toHaveCount(0);
      await page.getByTestId("chain-move-info-toggle").click();
      await expect(page.getByTestId("chain-implied-move-note")).toHaveText(impliedMoveBasis(m, fmtIsoDate(EXPIRIES[0])));
      await expect(page.getByTestId("chain-iv-rank")).toHaveText("61");
      await expect(page.getByTestId("chain-iv-rank")).toHaveAttribute("data-state", "ok");
      await expect(page.getByTestId("chain-iv-rank-note")).toContainText("lowest (9.10) and highest (18.90) of 120 stored days");
      // nothing sideways
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test("with too few stored days the rank says how many there are, and gives no number", async ({ page }) => {
      await open(page, chain(), { status: "not-enough-data", days: 7, needed: 20 });
      await expect(page.getByTestId("chain-iv-rank")).toHaveText("Building history: 7 days");
      await expect(page.getByTestId("chain-iv-rank")).toHaveAttribute("data-state", "building");
      await page.getByTestId("chain-move-info-toggle").click();
      await expect(page.getByTestId("chain-iv-rank-note")).toContainText("needs 20 stored days; 7 so far");
      await expect(page.getByTestId("chain-implied-move")).not.toHaveText("--"); // the implied move does not wait for history
    });

    test("no history to read: '--', never a stand-in", async ({ page }) => {
      await open(page, chain(), { status: "unavailable" });
      await expect(page.getByTestId("chain-iv-rank")).toHaveText("--");
      await page.getByTestId("chain-move-info-toggle").click();
      await expect(page.getByTestId("chain-iv-rank-note")).toContainText("No stored history");
    });

    test("a price missing from either at-the-money leg gives '--' and says what is needed", async ({ page }) => {
      const c = chain("live", (rows, atm) => {
        const r = rows.find((x) => x.strike === atm)!;
        r.put.ltp = 0;
      });
      await open(page, c, { status: "unavailable" });
      await expect(page.getByTestId("chain-implied-move")).toHaveText("--");
      await page.getByTestId("chain-move-info-toggle").click();
      await expect(page.getByTestId("chain-implied-move-note")).toHaveText(/Needs a price for both the call and the put|Available when the market is open/);
    });

    test("a simulated chain shows neither, and asks for no history", async ({ page }) => {
      const asked: string[] = [];
      await open(page, chain("simulated"), { status: "ok", percentile: 72, rank: 61.4, days: 120, date: "2026-11-10", current: 13.26, low: 9.1, high: 18.9 }, asked);
      await expect(page.getByTestId("chain-implied-move")).toHaveText("--");
      await expect(page.getByTestId("chain-iv-rank")).toHaveText("--");
      await page.getByTestId("chain-move-info-toggle").click();
      await expect(page.getByTestId("chain-implied-move-note")).toHaveText("Not shown for a simulated chain");
      expect(asked).toHaveLength(0);
    });
  });
}

/**
 * The info button that holds the basis of the implied move and the IV rank: a 44 px tap area, reachable by keyboard and named for a screen reader; and, with
 * Summary and Levels both open, the PCR / Max Pain / ATM IV bar stays fully on screen in every look.
 */
for (const [w, h] of [[360, 800], [390, 844]] as const) {
  for (const look of ["light", "dark", "colour-blind"] as const) {
    test(`${w}x${h}, ${look}: the info button is 44 px, named and keyboard-reachable; with Summary and Levels open the bottom bar is fully on screen`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: w, height: h });
      await withTheme(page, look === "light" ? { mode: "light" } : look === "dark" ? { mode: "dark" } : { mode: "light", colourBlind: true });
      await open(page, chain(), { status: "ok", percentile: 72, rank: 61.4, days: 120, date: "2026-11-10", current: 13.26, low: 9.1, high: 18.9 });
      await page.getByTestId("chain-levels-toggle").click();
      const btn = page.getByTestId("chain-move-info-toggle");
      const box = (await btn.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      await expect(btn).toHaveAttribute("aria-label", "How the implied move and the IV rank are worked out");
      await expect(btn).toHaveAttribute("aria-expanded", "false");
      // keyboard: focus it, Enter opens the basis, Enter closes it
      await btn.focus();
      await expect(btn).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(btn).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByTestId("chain-move-info")).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(btn).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("chain-move-info")).toHaveCount(0);
      // Summary (with the basis open, the tallest it gets) and Levels both open: the bar is at the bottom edge of the screen, on every view, nothing scrolls sideways
      await btn.click();
      for (const v of ["oi", "greeks", "buildup"]) {
        const tab = page.getByTestId(`chain-view-${v}`);
        if ((await tab.count()) === 0) continue;
        await tab.click();
        const b = (await page.getByTestId("chain-statbar").boundingBox())!;
        expect(Math.abs(b.y + b.height - h), `${v}: the bar is at the bottom edge`).toBeLessThanOrEqual(1);
        expect(b.y, `${v}: the bar is on screen`).toBeGreaterThan(0);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: testInfo.outputPath(`chain-summary-${look}-${w}.png`) }); // (the copies kept in docs/smaller-features/after/ are static)
    });
  }
}
