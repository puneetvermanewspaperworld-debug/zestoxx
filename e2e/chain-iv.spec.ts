import { test, expect, type Page } from "@playwright/test";
import { simulateChain, atmRow, chainStats, strikeIv, type OptionChain } from "../lib/options";
import { account, openApp } from "./action-helpers";

/**
 * One IV per strike, from the feed's own per-leg values: the put's below the at-the-money strike, the call's above it, the mean of the two at the
 * at-the-money strike. It is the same on the Greeks view (on both sides of the strike) and on the contract sheet of either leg, and the Greeks view says so.
 * The chain here has a different call IV and put IV at every strike (the call's higher, as the feed sends them), so a cell cannot read the wrong leg and pass.
 */
const EXPIRIES = ["2026-11-12", "2026-11-19"];
const chain = (): OptionChain => {
  const c = simulateChain("NIFTY50", 25250, EXPIRIES[0], new Date("2026-11-11T08:20:00Z"));
  c.rows.forEach((r, i) => {
    r.call.iv = 15 + i * 0.01; // 15.00, 15.01, ...
    r.put.iv = 12 + i * 0.01; // 12.00, 12.01, ...
    r.call.key = `NSE_FO|C${r.strike}`;
    r.put.key = `NSE_FO|P${r.strike}`;
  });
  return { ...c, source: "live", expiry: EXPIRIES[0], expiries: EXPIRIES } as OptionChain;
};
const c0 = chain();
const ATM = atmRow(c0.rows, c0.spot)!;
const BELOW = c0.rows[c0.rows.findIndex((r) => r.strike === ATM.strike) - 2];
const ABOVE = c0.rows[c0.rows.findIndex((r) => r.strike === ATM.strike) + 3];
const pct = (n: number, d: number) => `${n.toFixed(d)}%`;

async function open(page: Page, w: number, h: number, c: OptionChain = chain()) {
  await page.setViewportSize({ width: w, height: h });
  await openApp(page, "/app/options", account(), async (p) => {
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: c }));
    await p.route("**/api/watchlist-search**", (r) => r.fulfill({ json: { results: [{ symbol: "NIFTY50", name: "Nifty 50 Index", kind: "index", fno: true }] } }));
    await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: EXPIRIES, lot: 65 } }));
    await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    await p.route("**/api/iv-rank**", (r) => r.fulfill({ json: { status: "not-enough-data", days: 3, needed: 20 } }));
  });
  await page.getByTestId("chain-spot-row").waitFor();
  await page.getByTestId("chain-search-open").click();
  await page.getByTestId("chain-search-input").fill("nifty");
  await page.getByTestId("chain-result-NIFTY50").click();
  await page.getByTestId("chain-spot-row").waitFor();
  await page.getByTestId("chain-view-greeks").click();
  await page.waitForTimeout(400);
}
const cell = (page: Page, strike: number, type: "CE" | "PE") => page.locator(`[data-col="iv"][data-k="${strike}"][data-t="${type}"]`);

test("the chain has a different call IV and put IV at every strike (so the checks below tell the legs apart)", () => {
  for (const r of c0.rows) expect(r.call.iv).not.toBe(r.put.iv);
  expect(BELOW.strike).toBeLessThan(ATM.strike);
  expect(ABOVE.strike).toBeGreaterThan(ATM.strike);
});

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`${w}x${h}`, () => {
    test("below the at-the-money strike both IV cells are the put's, above it the call's, at it the mean of the two", async ({ page }) => {
      await open(page, w, h);
      for (const t of ["CE", "PE"] as const) {
        await expect(cell(page, BELOW.strike, t), `${BELOW.strike} ${t}: the put's IV`).toHaveText(pct(BELOW.put.iv, 1));
        await expect(cell(page, ABOVE.strike, t), `${ABOVE.strike} ${t}: the call's IV`).toHaveText(pct(ABOVE.call.iv, 1));
        await expect(cell(page, ATM.strike, t), `${ATM.strike} ${t}: the mean`).toHaveText(pct((ATM.call.iv + ATM.put.iv) / 2, 1));
      }
      // the at-the-money strike's figure is the ATM IV of the bar at the bottom
      await expect(page.getByTestId("chain-stat-atmiv")).toHaveText(chainStats(c0.rows, c0.spot)!.atmIv!.toFixed(2));
      expect(strikeIv(ATM, ATM.strike)).toBe(chainStats(c0.rows, c0.spot)!.atmIv);
    });

    test("the IV column header says where the IV is from, and so does the opened Summary: the first screen keeps its rows", async ({ page }) => {
      await open(page, w, h);
      // the header of both IV columns is titled with the note
      const heads = page.locator('[data-head="1"]', { hasText: /^IV$/ });
      await expect(heads).toHaveCount(2);
      for (let i = 0; i < 2; i++) await expect(heads.nth(i)).toHaveAttribute("title", "IV from the out-of-the-money side");
      // nothing is added to the first screen: the note is in the opened Summary
      await expect(page.getByTestId("chain-iv-note")).toHaveCount(0);
      await page.getByTestId("chain-summary-toggle").click();
      await expect(page.getByTestId("chain-iv-note")).toHaveText("IV from the out-of-the-money side");
      expect((await page.getByTestId("chain-iv-note").boundingBox())!.height, "one line").toBeLessThanOrEqual(18);
      // delta is each leg's own: the call's and the put's differ at a strike
      await page.getByTestId("chain-summary-toggle").click();
      await page.getByTestId("chain-columns").click();
      await expect(page.getByTestId("chain-col-delta")).toHaveAttribute("aria-pressed", "true");
      const d = (t: "CE" | "PE") => page.locator(`[data-col="delta"][data-k="${BELOW.strike}"][data-t="${t}"]`).textContent();
      expect(await d("CE")).toBe(BELOW.call.delta == null ? "" : BELOW.call.delta.toFixed(2));
      expect(await d("PE")).toBe(BELOW.put.delta == null ? "" : BELOW.put.delta.toFixed(2));
    });

    test("the Greeks view keeps as many strike rows as before the note: 14 at 390, 12 at 360", async ({ page }) => {
      await open(page, w, h);
      const n = await page.evaluate(() => {
        const sc = document.querySelector('[data-testid="chain-scroll"]') as HTMLElement;
        const top = sc.getBoundingClientRect();
        const head = sc.querySelector('[data-head="1"]') as HTMLElement;
        const floor = head.getBoundingClientRect().bottom;
        return Array.from(sc.querySelectorAll('[data-testid^="chain-strike-"]')).filter((e) => { const r = e.getBoundingClientRect(); return r.top >= floor - 1 && r.bottom <= top.bottom + 1; }).length;
      });
      expect(n).toBeGreaterThanOrEqual(w === 390 ? 14 : 12);
    });

    test("the contract sheet shows the same one IV for the call and for the put of a strike", async ({ page }) => {
      await open(page, w, h);
      for (const [row, want] of [[BELOW, BELOW.put.iv], [ABOVE, ABOVE.call.iv], [ATM, (ATM.call.iv + ATM.put.iv) / 2]] as const) {
        for (const t of ["ce", "pe"] as const) {
          await page.getByTestId(`chain-${t}-${row.strike}`).scrollIntoViewIfNeeded();
          await page.getByTestId(`chain-${t}-${row.strike}`).click();
          await expect(page.getByTestId("contract-data-iv"), `${row.strike} ${t}`).toHaveText(pct(want, 2));
          await page.keyboard.press("Escape");
          await expect(page.getByTestId("contract-sheet")).toHaveCount(0);
        }
      }
    });

    test("when the leg to read has no IV from the feed, the strike has none: the other leg's is not put in its place", async ({ page }) => {
      const c = chain();
      const iBelow = c.rows.findIndex((r) => r.strike === BELOW.strike);
      const iAbove = c.rows.findIndex((r) => r.strike === ABOVE.strike);
      c.rows[iBelow].put.iv = 0;
      c.rows[iAbove].call.iv = 0;
      await open(page, w, h, c);
      for (const t of ["CE", "PE"] as const) {
        await expect(cell(page, BELOW.strike, t)).toHaveText("");
        await expect(cell(page, ABOVE.strike, t)).toHaveText("");
      }
      await page.getByTestId(`chain-pe-${BELOW.strike}`).scrollIntoViewIfNeeded();
      await page.getByTestId(`chain-pe-${BELOW.strike}`).click();
      await expect(page.getByTestId("contract-sheet")).toBeVisible();
      await expect(page.getByTestId("contract-data-iv")).toHaveCount(0);
    });
  });
}
