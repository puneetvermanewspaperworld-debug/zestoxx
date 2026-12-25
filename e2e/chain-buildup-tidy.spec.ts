import { test, expect, type Page } from "@playwright/test";
import { simulateChain, type OptionChain } from "../lib/options";
import { account, openApp, phone, visitUnderlying } from "./action-helpers";
import { withTheme } from "./theme-helpers";

/**
 * The option chain's Buildup view on a phone, with real-sized figures (open interest in lakhs and crores), at 360 and 390 px in the light, dark and
 * colour-blind looks: seven columns (tag, OI change and LTP of the call; the strike; the put's LTP, OI change and tag) that fit the screen with no sideways
 * scroll and no cut header or figure; a tap on a row opens that strike's sheet; the at-the-money row is marked and near the top; PCR / Max Pain / ATM IV stay
 * in view; the legend is one row with a "?"; Summary and Levels scroll with the table (they are not stuck over its rows), only the header row sticks. The OI
 * and Greeks views, with their default columns, fit too. Screenshots go to test-results/ only.
 */
const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;
const look = (l: (typeof LOOKS)[number]) => async (p: Page): Promise<void> => {
  await withTheme(p, l === "dark" ? { mode: "dark" } : l === "colour-blind" ? { mode: "light", colourBlind: true } : { mode: "light" });
};

/** a Nifty chain with the open interest of the real thing: tens of lakhs to crores, so a figure like "−90.1L" or "2.20Cr" is in the cells */
const big = (): OptionChain => {
  const c = simulateChain("NIFTY", 25255, "2026-11-17", new Date("2026-11-11T08:20:00Z")) as OptionChain;
  const k = 30;
  return { ...c, source: "live", expiry: "2026-11-17", expiries: ["2026-11-17", "2026-11-24"], vix: 16, rows: c.rows.map((r) => ({ strike: r.strike, call: { ...r.call, oi: r.call.oi * k, prevOi: r.call.prevOi * k, volume: r.call.volume * k }, put: { ...r.put, oi: r.put.oi * k, prevOi: r.put.prevOi * k, volume: r.put.volume * k } })) } as OptionChain;
};

async function open(page: Page, l: (typeof LOOKS)[number], tab: "oi" | "greeks" | "buildup") {
  await visitUnderlying(page, "NIFTY");
  await openApp(page, "/app/options", account(), async (p) => {
    await look(l)(p);
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: big() }));
    await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  });
  await page.getByTestId("chain-spot-row").waitFor();
  await page.getByTestId(`chain-view-${tab}`).click();
  await page.waitForTimeout(500);
}
const sideways = (page: Page) => page.evaluate(() => ({ page: document.documentElement.scrollWidth - window.innerWidth, table: (() => { const e = document.querySelector<HTMLElement>('[data-testid="chain-scroll"]')!; return e.scrollWidth - e.clientWidth; })() }));
const headers = (page: Page) => page.locator('[data-head="1"]').evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()));

/** every header and every figure in the table is whole: its text is not wider than its cell, and the cell is inside the screen */
async function nothingCut(page: Page, w: number) {
  const bad = await page.locator('[data-testid="chain-scroll"] .grid > div').evaluateAll((els, width) => {
    const out: string[] = [];
    for (const e of els as HTMLElement[]) {
      const r = e.getBoundingClientRect();
      const inner = e.querySelector("span, button") as HTMLElement | null;
      const t = inner ?? e;
      if (!(e.textContent ?? "").trim()) continue;
      if (e.scrollWidth > e.clientWidth + 0.5) out.push("clipped: " + (e.textContent ?? "").trim());
      if (r.right > (width as number) + 0.5 || r.left < -0.5) out.push("off screen: " + (e.textContent ?? "").trim() + " " + Math.round(r.left) + ".." + Math.round(r.right));
      const tr = t.getBoundingClientRect();
      if (tr.right > r.right + 0.5 || tr.left < r.left - 0.5) out.push("sticks out: " + (e.textContent ?? "").trim());
    }
    return out.slice(0, 5);
  }, w);
  expect(bad).toEqual([]);
}

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`chain buildup tidy: ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("Buildup: seven columns that fit, no sideways scroll, nothing cut; the LTP carries the price colour", async ({ page }, testInfo) => {
        await open(page, l, "buildup");
        expect(await headers(page)).toEqual(["Tag", "OI chg", "LTP", "Strike", "LTP", "OI chg", "Tag"]);
        expect(await sideways(page)).toEqual({ page: 0, table: 0 });
        await nothingCut(page, w);
        // the columns in order, left to right, in a row: call tag, call OI chg, call LTP, strike, put LTP, put OI chg, put tag
        const strike = 25300;
        const xs: number[] = [];
        for (const id of [`bu-tag-${strike}-CE`, `bu-oi-${strike}-CE`, `chain-ce-${strike}`, `chain-strike-${strike}`, `chain-pe-${strike}`, `bu-oi-${strike}-PE`, `bu-tag-${strike}-PE`]) {
          const loc = page.getByTestId(id);
          if (await loc.count()) xs.push((await loc.boundingBox())!.x);
        }
        expect(xs.length).toBeGreaterThanOrEqual(5);
        expect(xs, "left to right").toEqual([...xs].sort((a, b) => a - b));
        // a price up is green and a price down red, in the LTP
        const colours = await page.locator('[data-testid^="chain-ce-"]').evaluateAll((els) => els.map((e) => getComputedStyle(e).color));
        expect(new Set(colours).size, "up and down are two colours").toBeGreaterThanOrEqual(2);
        await page.screenshot({ path: testInfo.outputPath(`buildup-${l}-${w}.png`) });
      });

      test("the at-the-money row is marked and the table opens with it near the top; PCR, Max Pain and ATM IV stay in view and nothing covers them", async ({ page }) => {
        await open(page, l, "buildup");
        const atm = page.locator('[data-testid^="chain-strike-"][data-atm="1"]');
        await expect(atm).toHaveCount(1);
        const head = (await page.locator('[data-head="1"]').first().boundingBox())!;
        const row = (await atm.boundingBox())!;
        expect(row.y, "under the header").toBeGreaterThanOrEqual(head.y + head.height - 1);
        expect(row.y - (head.y + head.height), "near the top").toBeLessThan(140);
        const bar = page.getByTestId("chain-statbar");
        await expect(bar).toBeInViewport({ ratio: 1 });
        const table = (await page.getByTestId("chain-scroll").boundingBox())!;
        const b = (await bar.boundingBox())!;
        expect(b.y, "the bar is under the table, not over it").toBeGreaterThanOrEqual(table.y + table.height - 1);
        for (const id of ["chain-stat-pcr", "chain-stat-maxpain", "chain-stat-atmiv"]) await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
        // scrolled to the end, it is still there
        await page.getByTestId("chain-scroll").evaluate((e) => (e.scrollTop = e.scrollHeight));
        await expect(bar).toBeInViewport({ ratio: 1 });
      });

      test("a tap on a row opens that strike's sheet with both sides; it is whole on the screen", async ({ page }, testInfo) => {
        await open(page, l, "buildup");
        await page.getByTestId("chain-strike-25300").click();
        const sheet = page.getByRole("dialog", { name: "Strike 25300" });
        await expect(sheet).toBeVisible();
        for (const id of ["ltp", "px", "oi", "oichg", "tag"]) for (const t of ["ce", "pe"]) await expect(sheet.getByTestId(`strike-${t}-${id}`)).toBeVisible();
        const panel = (await sheet.locator("> div").last().boundingBox())!;
        expect(panel.x).toBeGreaterThanOrEqual(0);
        expect(panel.x + panel.width).toBeLessThanOrEqual(w + 0.5);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
        await page.screenshot({ path: testInfo.outputPath(`strike-sheet-${l}-${w}.png`) });
        await sheet.getByTestId("strike-ce-more").click();
        await expect(page.getByRole("dialog", { name: /NIFTY .* 25300 CE/ })).toBeVisible();
      });

      test("the legend is one row with a small ?, which opens the colour rule", async ({ page }, testInfo) => {
        await open(page, l, "buildup");
        await page.getByTestId("chain-scroll").evaluate((e) => (e.scrollTop = 0));
        const ys = await Promise.all(["LB", "SB", "SC", "LU"].map(async (c) => Math.round((await page.getByTestId(`legend-${c}`).boundingBox())!.y)));
        expect(new Set(ys).size).toBe(1);
        await expect(page.getByTestId("chain-legend-key")).toHaveCount(0);
        await page.getByTestId("chain-legend-help").click();
        await expect(page.getByTestId("chain-legend-key")).toContainText("Green: price up · Red: price down · Bold: OI up");
        await page.screenshot({ path: testInfo.outputPath(`legend-open-${l}-${w}.png`) });
      });

      test("Summary and Levels are not stuck: they scroll away with the table, only the header row stays, and nothing sits over a row", async ({ page }, testInfo) => {
        await open(page, l, "buildup");
        await page.getByTestId("chain-summary-toggle").click();
        await page.getByTestId("chain-levels-toggle").click();
        const scroll = page.getByTestId("chain-scroll");
        await scroll.evaluate((e) => (e.scrollTop = 0));
        await page.screenshot({ path: testInfo.outputPath(`folds-open-${l}-${w}.png`) });
        const sb = (await scroll.boundingBox())!;
        const leadH = (await page.getByTestId("chain-lead").boundingBox())!.height;
        expect(leadH, "the legend, Summary and Levels opened are tall: more than a third of the screen").toBeGreaterThan(h / 3);
        for (const top of [0, 150, leadH + 10, leadH + 300, leadH + 800]) {
          await scroll.evaluate((e, t) => (e.scrollTop = t), top);
          await page.waitForTimeout(80);
          const stuck = await page.evaluate(([x, y]) => {
            const out: string[] = [];
            // what is on top at a few points just under the header: only table cells, never the legend, Summary or Levels
            for (const dx of [20, 60, 120, 200]) {
              const e = document.elementFromPoint(dx, y);
              if (e?.closest('[data-testid="chain-lead"]')) out.push("lead at " + dx);
            }
            return out;
          }, [0, sb.y + 24 + 32 + 6] as const);
          // (while the folds are still on the screen they are part of the page, above the header: nothing is under it but table cells once they have scrolled past it)
          if (top > leadH) expect(stuck, `scrolled to ${top}`).toEqual([]);
        }
        await scroll.evaluate((e, t) => (e.scrollTop = t), leadH + 300);
        const lead = (await page.getByTestId("chain-lead").boundingBox())!;
        expect(lead.y + lead.height, "the folds have scrolled off the top").toBeLessThan(sb.y + 1);
        const head = (await page.locator('[data-head="1"]').first().boundingBox())!;
        expect(head.y, "the header row is still at the top").toBeLessThan(sb.y + 24 + 2);
      });

      test("the OI and Greeks views, with their columns, fit the screen too", async ({ page }) => {
        await open(page, l, "greeks");
        expect(await sideways(page)).toEqual({ page: 0, table: 0 });
        await nothingCut(page, w);
        await page.getByTestId("chain-view-oi").click();
        await page.waitForTimeout(400);
        expect(await sideways(page)).toEqual({ page: 0, table: 0 });
        await nothingCut(page, w);
        // with three columns a side chosen (Columns) there is more than a phone can hold: the table scrolls sideways under the pinned LTP and strike, the page itself never does,
        // and a tap on any cell opens the contract's sheet with every figure
        await page.getByTestId("chain-columns").click();
        for (const c of ["oiChg", "ltpChg"]) if ((await page.getByTestId(`chain-col-${c}`).getAttribute("aria-pressed")) !== "true") await page.getByTestId(`chain-col-${c}`).click();
        await page.getByTestId("chain-columns").click();
        await page.waitForTimeout(400);
        expect((await sideways(page)).page).toBe(0);
        const strikeBox = (await page.locator('[data-testid^="chain-strike-"]').first().boundingBox())!;
        expect(strikeBox.x, "the pinned strike is on the screen").toBeGreaterThanOrEqual(0);
        expect(strikeBox.x + strikeBox.width).toBeLessThanOrEqual(w);
      });
    });
  }
}
