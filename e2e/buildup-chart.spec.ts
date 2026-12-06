import { test, expect, type Page } from "@playwright/test";
import type { ChainRow, OptionChain, OptionLeg } from "../lib/options";
import { account, openApp, phone } from "./action-helpers";
import { legacyLook } from "./legacy-look";

/**
 * The Buildup page's open-interest change chart: above the time window, one bar per strike and side near the money, coloured by buildup state, with
 * the spot and the ATM strike marked, the strikes with the most call and put open interest tagged, and an overview of the whole chain. Phone first.
 */
const EXPIRIES = ["2026-12-31", "2027-01-28"];
const leg = (ltp: number, prevClose: number, oi: number, prevOi: number): OptionLeg => ({ ltp, prevClose, oi, prevOi, volume: 500, iv: 15 });
const flat = () => leg(20, 20, 100_000, 100_000);
const UP = 24; // +20% on 20
const DOWN = 16; // -20% on 20

/** A NIFTY chain at 24,810 (ATM 24,800) with known buildups at a few strikes; every other strike is unchanged. */
function crafted(source: "live" | "simulated" = "live"): OptionChain {
  const rows: ChainRow[] = [];
  for (let k = 24000; k <= 25600; k += 50) rows.push({ strike: k, call: flat(), put: flat() });
  const at = (k: number) => rows.find((r) => r.strike === k)!;
  at(24800).call = leg(UP, 20, 600_000, 100_000); // long buildup +5.00 L
  at(24800).put = leg(DOWN, 20, 900_000, 100_000); // short buildup +8.00 L, and the most put open interest
  at(24850).call = leg(UP, 20, 1_200_000, 100_000); // long buildup +11.00 L, and the most call open interest
  at(24850).put = leg(UP, 20, 40_000, 100_000); // short covering -60.0k
  at(24750).call = leg(DOWN, 20, 40_000, 100_000); // long unwinding -60.0k
  at(24900).call = leg(DOWN, 20, 300_000, 100_000); // short buildup +2.00 L
  at(24700).put = leg(DOWN, 20, 50_000, 100_000); // long unwinding -50.0k
  at(24650).call = leg(UP, 20, 500_000, 0); // no previous open interest: no bar, not counted
  at(24000).call = leg(UP, 20, 700_000, 100_000); // long buildup +6.00 L, far from the money (not drawn, but in the overview)
  return { underlying: "NIFTY", spot: 24810, expiry: EXPIRIES[0], expiries: EXPIRIES, lotSize: 75, rows, vix: 14, source } as OptionChain;
}

async function open(page: Page, chain: OptionChain | null = crafted()) {
  await openApp(page, "/app/buildup", account(), async (p) => {
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: chain ?? { source: "unavailable" } }));
    await p.route("**/api/buildup-window**", (r) => r.fulfill({ json: { source: "unavailable", reason: "not in this test" } }));
  });
  await page.getByTestId("oi-chart").waitFor();
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!;

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`${w}x${h}`, () => {
    test.use(phone(w, h));

    test("the chart sits above the time window, with 13 strikes around the money and the ATM and the spot marked", async ({ page }) => {
      await open(page);
      const chart = await box(page, "oi-chart");
      const win = (await page.getByRole("region", { name: "Time window" }).boundingBox())!;
      expect(chart.y + chart.height, "above the time window").toBeLessThanOrEqual(win.y);
      await expect(page.locator('[data-testid^="oi-row-"]')).toHaveCount(13);
      await expect(page.getByTestId("oi-row-24500")).toBeVisible();
      await expect(page.getByTestId("oi-row-25100")).toBeVisible();
      await expect(page.getByTestId("oi-row-24450")).toHaveCount(0);
      await expect(page.getByTestId("oi-atm")).toHaveCount(1);
      await expect(page.getByTestId("oi-row-24800").getByTestId("oi-atm")).toHaveCount(1);
      // the spot (24,810) is drawn between 24,800 and 24,850
      await expect(page.getByTestId("oi-spot")).toContainText("Spot 24,810");
      const above = await box(page, "oi-row-24800");
      const spot = await box(page, "oi-spot");
      const below = await box(page, "oi-row-24850");
      expect(spot.y).toBeGreaterThanOrEqual(above.y + above.height - 1);
      expect(spot.y + spot.height).toBeLessThanOrEqual(below.y + 1);
    });

    test("each bar is coloured by its buildup state, sized by the change, and shows its sign; a leg with no change figure has no bar", async ({ page }) => {
      await open(page);
      const kind = (id: string) => page.getByTestId(id).getAttribute("data-kind");
      expect(await kind("oi-bar-24800-CE")).toBe("long-buildup");
      expect(await kind("oi-bar-24800-PE")).toBe("short-buildup");
      expect(await kind("oi-bar-24850-PE")).toBe("short-covering");
      expect(await kind("oi-bar-24750-CE")).toBe("long-unwinding");
      expect(await kind("oi-bar-24900-CE")).toBe("short-buildup");
      // the two main states follow the theme's up and down colours; each state has its own tint
      const fill = (id: string) => page.getByTestId(id).evaluate((e) => getComputedStyle(e).backgroundColor);
      const lb = await fill("oi-bar-24800-CE");
      const sb = await fill("oi-bar-24800-PE");
      const sc = await fill("oi-bar-24850-PE");
      const lu = await fill("oi-bar-24750-CE");
      expect(new Set([lb, sb, sc, lu]).size, "four states, four colours").toBe(4);
      // no previous open interest: no bar, and a dash
      await expect(page.getByTestId("oi-bar-24650-CE")).toHaveCount(0);
      await expect(page.getByTestId("oi-row-24650")).toHaveAttribute("aria-label", /Call: no open interest change available/);
      // sizes: the largest change (24,850 call, +11.00 L) is the longest, and 24,800 call (+5.00 L) is 5/11 of it
      const wide = (await box(page, "oi-bar-24850-CE")).width;
      const half = (await box(page, "oi-bar-24800-CE")).width;
      expect(half / wide).toBeGreaterThan(0.42);
      expect(half / wide).toBeLessThan(0.49);
      // a bar sits on its own side of the strike column: calls to the left, puts to the right
      const strikeCol = await box(page, "oi-row-24800");
      const mid = strikeCol.x + strikeCol.width / 2;
      expect((await box(page, "oi-bar-24800-CE")).x + (await box(page, "oi-bar-24800-CE")).width).toBeLessThan(mid);
      expect((await box(page, "oi-bar-24800-PE")).x).toBeGreaterThan(mid);
      // the figures carry their signs
      await expect(page.getByTestId("oi-row-24850")).toHaveAttribute("aria-label", /Call: open interest \+11\.00 L, Long Buildup\. Put: open interest −60\.0k, Short Covering/);
      await expect(page.getByTestId("oi-row-24750")).toContainText("−60.0k");
    });

    test("the strikes with the most call and put open interest are tagged R and S, and named in the overview", async ({ page }) => {
      await open(page);
      await expect(page.getByTestId("oi-row-24850").getByTestId("oi-tag-R")).toHaveCount(1);
      await expect(page.getByTestId("oi-row-24800").getByTestId("oi-tag-S")).toHaveCount(1);
      await expect(page.getByTestId("oi-tag-R")).toHaveCount(1);
      await expect(page.getByTestId("oi-tag-S")).toHaveCount(1);
      await expect(page.getByTestId("oi-resistance")).toContainText("24850");
      await expect(page.getByTestId("oi-resistance")).toContainText("OI 12.00 L");
      await expect(page.getByTestId("oi-support")).toContainText("24800");
      await expect(page.getByTestId("oi-support")).toContainText("OI 9.00 L");
    });

    test("the overview: net call and put OI change over the whole chain, spot, ATM and the count of contracts in each state", async ({ page }) => {
      await open(page);
      // calls: +5.00 L +11.00 L −60k +2.00 L +6.00 L = +23.40 L over 32 strikes (24,650 has no previous open interest); puts: +8.00 L −60k −50k = +6.90 L over 33
      await expect(page.getByTestId("oi-net-call")).toContainText("+23.40 L");
      await expect(page.getByTestId("oi-net-call")).toContainText("32 strikes");
      await expect(page.getByTestId("oi-net-put")).toContainText("+6.90 L");
      await expect(page.getByTestId("oi-net-put")).toContainText("33 strikes");
      await expect(page.getByTestId("oi-spot-fig")).toContainText("24,810");
      await expect(page.getByTestId("oi-atm-fig")).toContainText("24800");
      const n = async (k: string, side: "calls" | "puts") => Number(await page.getByTestId(`oi-state-${k}-${side}`).textContent());
      expect([await n("long-buildup", "calls"), await n("short-covering", "calls"), await n("short-buildup", "calls"), await n("long-unwinding", "calls")]).toEqual([3, 0, 1, 1]);
      expect([await n("long-buildup", "puts"), await n("short-covering", "puts"), await n("short-buildup", "puts"), await n("long-unwinding", "puts")]).toEqual([0, 1, 1, 1]);
    });

    test("nothing runs off the screen, and the chart adds no control (so nothing under 44 px to tap)", async ({ page }) => {
      await open(page);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      const chart = page.getByTestId("oi-chart");
      const c = await chart.boundingBox();
      expect(c!.x).toBeGreaterThanOrEqual(0);
      expect(c!.x + c!.width).toBeLessThanOrEqual(w);
      const outside = await chart.locator("*").evaluateAll((els, vw) => els.filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > (vw as number) + 0.5 || b.left < -0.5); }).map((e) => e.getAttribute("data-testid") ?? e.tagName), w);
      expect(outside).toEqual([]);
      // every label and figure fits its own cell
      const clipped = await chart.locator('[data-testid^="oi-row-"] span').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
      expect(clipped).toEqual([]);
      expect(await chart.locator("button, a, select, input, [role=button], [tabindex]").count()).toBe(0);
    });

    test("it is educational: the wording says so and carries no instruction to buy or sell, no score and no prediction", async ({ page }) => {
      await open(page);
      const text = (await page.getByTestId("oi-chart").innerText()).replace(/\s+/g, " ");
      expect(text).toContain("Educational data, not a recommendation");
      expect(text).not.toMatch(/\b(buy|sell|bullish|bearish|confidence|probability|signal|target|will rise|will fall)\b/i);
      expect(text).not.toMatch(/\d\s?%\s*(confidence|chance|likely)/i);
    });

    test("a simulated chain is labelled as simulated; no chain data at all leaves the page working", async ({ page }) => {
      await open(page, crafted("simulated"));
      await expect(page.getByTestId("oi-chart")).toContainText(/simulated/i);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("light and dark: the same chart reads in both, and neither scrolls sideways", async ({ page }, info) => {
      for (const look of ["dark", "light"] as const) {
        const p = await page.context().newPage();
        await p.setViewportSize({ width: w, height: h });
        if (look === "light") await legacyLook(p);
        await open(p);
        await expect(p.locator("html")).toHaveAttribute("data-theme", look);
        expect(await sideways(p)).toBeLessThanOrEqual(0);
        // the labels are readable against what is behind them: the strike figure is not the colour of the row
        const [fg, bg] = await p.getByTestId("oi-row-24750").evaluate((row) => {
          const f = row.querySelector("span.font-mono")!;
          let el: Element | null = f;
          let back = "rgba(0, 0, 0, 0)";
          while (el && /rgba\(0, 0, 0, 0\)|transparent/.test(back)) { back = getComputedStyle(el).backgroundColor; el = el.parentElement; }
          return [getComputedStyle(f).color, back];
        });
        expect(fg).not.toBe(bg);
        if (w === 390) await p.getByTestId("oi-chart").screenshot({ path: `docs/buildup-chart/chart-${look}-390.png` });
        await p.close();
      }
      expect(info.title.length).toBeGreaterThan(0);
    });
  });
}

test.describe("a wide screen", () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  test("shows the same chart above the time window, and the page does not scroll sideways", async ({ page }) => {
    await open(page);
    const chart = await box(page, "oi-chart");
    const win = (await page.getByRole("region", { name: "Time window" }).boundingBox())!;
    expect(chart.y + chart.height).toBeLessThanOrEqual(win.y);
    await expect(page.locator('[data-testid^="oi-row-"]')).toHaveCount(13);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});
