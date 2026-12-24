import { test, expect, type Page } from "@playwright/test";
import { simulateChain, type OptionChain } from "../lib/options";
import { account, openApp, phone } from "./action-helpers";
import { candleRows, mockMarket } from "./chart-helpers";
import { gotoHydrated } from "./hydrate";
import { CHART_LINES, DIRECTION } from "../lib/theme/tokens";
import { PIVOT_DISCLAIMER, fmtLevel, pivotFormula, pivotLevels, type PivotPeriod, type PivotType } from "../lib/chart/pivot-points";

/**
 * Pivot points on the chart: a "Pivot points" section at the top of the Studies sheet (on or off, Classic / Fibonacci / Camarilla, Daily / Weekly / Monthly), a chip on the
 * chart, seven labelled lines (PP thin and solid, R dotted, S dashed, in the direction colours), saved on this device, hidden on weekly and monthly charts with a note, and
 * on an option contract when its candles allow. The levels are worked out from the DAILY candles by our own /api/candles (one read, three months). The mocked clock is Wed
 * 11 Nov 2026, 13:50 IST: the market is open, so the levels come from Tuesday 10 Nov (Daily), the week of 2 Nov (Weekly) and October (Monthly). Screenshots go to test-results/.
 */
// (the colour-blind look is both attributes the app reads: cb for the page before it starts, colourBlind for the React store, which draws the chart's lines)
const look = (l: "light" | "dark" | "colour-blind") => (p: Page) =>
  p.addInitScript((x) => localStorage.setItem("zestoxx:theme:v1", JSON.stringify(x === "dark" ? { v: 1, mode: "dark" } : x === "colour-blind" ? { v: 1, mode: "light", cb: true, colourBlind: true } : { v: 1, mode: "light" })), l);

const istDate = (ms: number) => new Date(ms + 19_800_000).toISOString().slice(0, 10);
/** the daily candles of RELIANCE for three months: the last 66 of the year's the chart itself is drawn from, so the levels lie among the candles (the mocked three months stand apart from the year) */
const daily3M = () => candleRows("RELIANCE", "1D", "1Y").slice(-66);
/** the High, Low and Close of the days from `from` to `to` (inclusive) */
const hlc = (from: string, to: string) => {
  const rows = daily3M().filter((r) => istDate(r[0]) >= from && istDate(r[0]) <= to);
  return { high: Math.max(...rows.map((r) => r[2])), low: Math.min(...rows.map((r) => r[3])), close: rows[rows.length - 1][4] };
};
const PERIOD: Record<PivotPeriod, [string, string]> = { daily: ["2026-11-10", "2026-11-10"], weekly: ["2026-11-02", "2026-11-06"], monthly: ["2026-10-01", "2026-10-31"] };
const expected = (type: PivotType, period: PivotPeriod) => {
  const b = hlc(...PERIOD[period]);
  return pivotLevels(type, b.high, b.low, b.close)!;
};
interface Drawn {
  name: string;
  price: number;
  style: string;
  color: string;
}
const drawn = async (page: Page): Promise<Drawn[]> => JSON.parse((await page.getByTestId("trade-chart").getAttribute("data-pivots")) ?? "[]");
/** the tags written on the chart ("PP 1,449.90 · R1 +5": the first tag of a group carries its own price, the names folded into it, and a count when there are more than three) */
const tags = async (page: Page): Promise<string[]> => ((await page.getByTestId("trade-chart").getAttribute("data-pivot-tags")) ?? "").split("|").filter(Boolean);
/** how many levels the tags speak for: each name, and the "+n" of a long group */
const levelsNamed = (shown: string[]): number =>
  shown.reduce((n, t) => n + t.split(" · ").reduce((m, part) => { const g = /^([PRS][P123])(?: [\d,.]+)?(?: \+(\d+))?$/.exec(part); return m + (g ? 1 + Number(g[2] ?? 0) : 0); }, 0), 0);
const sheet = (page: Page) => page.getByTestId("studies-sheet");
const openSheet = async (page: Page) => {
  await page.getByTestId("studies-button").click();
  await expect(sheet(page)).toBeVisible();
};
const closeSheet = (page: Page) => sheet(page).getByTestId("sheet-close").click();
/**
 * The Trade page on RELIANCE with the mocked market (the clock is 11 Nov 2026, 13:50 IST), its three months of daily candles drawn from the same year as the chart, and every
 * /api/candles request noted. `quiet`: Tuesday 10 Nov, the day the levels come from, was a very quiet one.
 */
async function openChart(page: Page, o: { seen?: string[]; quiet?: boolean } = {}) {
  await mockMarket(page, { seen: o.seen });
  // (a route added after the mocked market's own is asked first)
  await page.route("**/api/candles**", async (r) => {
    const q = new URL(r.request().url()).searchParams;
    if (q.get("interval") !== "1D" || q.get("range") !== "3M") return r.fallback();
    o.seen?.push(new URL(r.request().url()).search);
    const rows = daily3M().map((x) => (o.quiet && istDate(x[0]) === "2026-11-10" ? [x[0], 1500.1, 1500.4, 1499.9, 1500.1, x[5]] : x));
    return r.fulfill({ json: { source: "live", symbol: q.get("symbol"), bars: rows } });
  });
  await gotoHydrated(page, "/app/trade/RELIANCE");
  await page.getByTestId("trade-chart").waitFor({ timeout: 30_000 });
  await expect.poll(async () => JSON.parse((await page.getByTestId("trade-chart").getAttribute("data-series")) ?? "{}").bars ?? 0, { timeout: 20_000 }).toBeGreaterThan(200);
  await page.getByTestId("drawing-layer").waitFor({ timeout: 10_000 });
  await page.waitForTimeout(500);
}
const overflowFree = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`${w}x${h}`, () => {
    test.use(phone(w, h));

    for (const l of ["light", "dark", "colour-blind"] as const) {
      test(`${l}: off until switched on; the section is at the top of Studies; seven labelled lines in the direction colours; the type and the period change them; saved on this device`, async ({ page }, testInfo) => {
        await look(l)(page);
        const seen: string[] = [];
        await openChart(page, { seen });
        // off by default: no chip, no lines
        await expect(page.getByTestId("pivot-chip")).toHaveCount(0);
        expect(await page.getByTestId("trade-chart").getAttribute("data-pivots")).toBeNull();

        await openSheet(page);
        // the section is the first thing in the sheet, above the studies
        await expect(sheet(page).locator("section").first()).toHaveAttribute("data-testid", "pivot-section");
        await expect(sheet(page).getByRole("heading", { name: "Pivot points" })).toBeVisible();
        const toggle = sheet(page).getByTestId("pivot-toggle");
        await expect(toggle).toHaveAttribute("aria-checked", "false");
        await expect(sheet(page).getByTestId("pivot-type-classic")).toHaveAttribute("aria-checked", "true");
        await expect(sheet(page).getByTestId("pivot-period-daily")).toHaveAttribute("aria-checked", "true");
        for (const id of ["pivot-toggle", "pivot-type-classic", "pivot-type-fibonacci", "pivot-type-camarilla", "pivot-period-daily", "pivot-period-weekly", "pivot-period-monthly"]) {
          const b = (await sheet(page).getByTestId(id).boundingBox())!;
          expect(b.height, `${id} is 44px tall`).toBeGreaterThanOrEqual(43.5);
        }
        // the formula is named, and the levels are not a recommendation
        await expect(sheet(page).getByTestId("pivot-formula")).toContainText("Classic pivots");
        await expect(sheet(page).getByTestId("pivot-formula").getByTestId("learn-more-pivots")).toBeVisible();
        await expect(sheet(page).getByTestId("pivot-disclaimer")).toHaveText(`${PIVOT_DISCLAIMER}.`);
        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-checked", "true");
        await expect(sheet(page).getByTestId("pivot-basis")).toHaveText("Levels for today's session, from 10 Nov 2026.");
        expect(await overflowFree(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`pivots-sheet-${l}-${w}.png`) });
        await closeSheet(page);

        // seven lines, worked from Tuesday 10 Nov's high, low and close
        await expect.poll(async () => (await drawn(page)).length).toBe(7);
        const e = expected("classic", "daily");
        const lines = await drawn(page);
        const by = Object.fromEntries(lines.map((x) => [x.name, x]));
        for (const n of ["PP", "R1", "R2", "R3", "S1", "S2", "S3"] as const) expect(by[n].price, n).toBe(e[n]);
        // PP thin and solid and grey, R dotted, S dashed: never colour alone
        expect(by.PP.style).toBe("solid");
        for (const n of ["R1", "R2", "R3"]) expect(by[n].style).toBe("dotted");
        for (const n of ["S1", "S2", "S3"]) expect(by[n].style).toBe("dashed");
        // the colours are the chart's direction colours: blue and wine in the colour-blind look
        const theme = (await page.getByTestId("trade-chart").getAttribute("data-theme")) as "light" | "dark";
        const dir = DIRECTION[l === "colour-blind" ? "cb" : "normal"][theme];
        expect(by.PP.color).toBe(CHART_LINES.level);
        for (const n of ["R1", "R2", "R3"]) expect(by[n].color).toBe(dir.up);
        for (const n of ["S1", "S2", "S3"]) expect(by[n].color).toBe(dir.down);
        // each line is tagged with its name (a tag that sits on a neighbour's is folded into it: every name is still on the chart) and its own price when it has its own tag
        const shown = await tags(page);
        expect(shown.length).toBeGreaterThan(0);
        expect(levelsNamed(shown)).toBe(7);
        expect(shown[0]).toMatch(/^[PRS][P123] [\d,]+\.\d\d/);
        // the chip, and the words for a screen reader
        const chip = page.getByTestId("pivot-chip");
        await expect(chip).toHaveText("Pivots · Classic · Daily");
        const label = (await chip.getAttribute("aria-label"))!;
        expect(label).toContain(PIVOT_DISCLAIMER);
        expect(label).toContain(pivotFormula("classic"));
        expect(label).toContain(`R1 ${fmtLevel(e.R1)}`);
        expect(label).toContain("Levels for today's session, from 10 Nov 2026");
        expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
        expect(await overflowFree(page)).toBe(true);
        // one read of the daily candles for three months, from our own endpoint
        expect(seen.filter((s) => /interval=1D&range=3M/.test(s) || (/interval=1D/.test(s) && /range=3M/.test(s))).length).toBeLessThanOrEqual(1);
        await page.screenshot({ path: testInfo.outputPath(`pivots-${l}-${w}.png`) });

        // the type and the period change the lines
        await openSheet(page);
        await sheet(page).getByTestId("pivot-type-fibonacci").click();
        await sheet(page).getByTestId("pivot-period-weekly").click();
        await expect(sheet(page).getByTestId("pivot-basis")).toHaveText("Levels for this week, from the week of 2 Nov 2026.");
        await expect(sheet(page).getByTestId("pivot-formula")).toContainText("Fibonacci pivots");
        await closeSheet(page);
        const f = expected("fibonacci", "weekly");
        await expect.poll(async () => (await drawn(page)).find((x) => x.name === "R1")?.price).toBe(f.R1);
        for (const x of await drawn(page)) expect(x.price, x.name).toBe(f[x.name as keyof typeof f]);
        await expect(chip).toHaveText("Pivots · Fibonacci · Weekly");
        await openSheet(page);
        await sheet(page).getByTestId("pivot-type-camarilla").click();
        await sheet(page).getByTestId("pivot-period-monthly").click();
        await expect(sheet(page).getByTestId("pivot-basis")).toHaveText("Levels for this month, from October 2026.");
        await closeSheet(page);
        const c = expected("camarilla", "monthly");
        await expect.poll(async () => (await drawn(page)).find((x) => x.name === "R3")?.price).toBe(c.R3);
        expect((await drawn(page)).length).toBe(7); // R1 to R3 and S1 to S3: no R4, no S4
        await page.screenshot({ path: testInfo.outputPath(`pivots-camarilla-monthly-${l}-${w}.png`) });

        // saved on this device, with the chart's other settings, and still there after a reload
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("zestoxx:chart-settings:v1") ?? "{}"));
        expect(saved.pivots).toEqual({ on: true, type: "camarilla", period: "monthly" });
        await page.reload();
        await page.getByTestId("trade-chart").waitFor({ timeout: 30_000 });
        await expect.poll(async () => (await drawn(page)).length).toBe(7);
        await expect(page.getByTestId("pivot-chip")).toHaveText("Pivots · Camarilla · Monthly");
        // and switched off again: the lines and the chip go
        await openSheet(page);
        await sheet(page).getByTestId("pivot-toggle").click();
        await closeSheet(page);
        await expect(page.getByTestId("pivot-chip")).toHaveCount(0);
        await expect.poll(() => page.getByTestId("trade-chart").getAttribute("data-pivots")).toBeNull();
      });
    }

    test("an intraday chart reads the daily candles once; weekly and monthly charts hide them with a note; going back brings them back", async ({ page }) => {
      const seen: string[] = [];
      await page.addInitScript(() => localStorage.setItem("zestoxx:chart-settings:v1", JSON.stringify({ pivots: { on: true, type: "classic", period: "daily" } })));
      await openChart(page, { seen });
      await expect.poll(async () => (await drawn(page)).length).toBe(7);
      await page.getByTestId("ibar-5m").click();
      await expect(page.getByTestId("ibar-5m")).toHaveAttribute("aria-checked", "true");
      await expect.poll(() => page.getByTestId("trade-chart").getAttribute("data-intraday")).toBe("1");
      expect((await drawn(page)).length).toBe(7);
      await expect(page.getByTestId("pivot-chip")).toHaveText("Pivots · Classic · Daily");
      const e = expected("classic", "daily");
      expect((await drawn(page)).find((x) => x.name === "PP")?.price).toBe(e.PP); // the same levels on a 5-minute chart: the day before, not the forming day
      // weekly and monthly charts: hidden, with a note
      await page.getByTestId("interval-button").click();
      await page.getByTestId("interval-1W").click();
      await expect(page.getByTestId("pivot-chip")).toHaveText("Pivots hidden here");
      await expect.poll(() => page.getByTestId("trade-chart").getAttribute("data-pivots")).toBeNull();
      await openSheet(page);
      await expect(sheet(page).getByTestId("pivot-note")).toContainText("hidden on weekly and monthly charts");
      await closeSheet(page);
      expect(await overflowFree(page)).toBe(true);
      await page.getByTestId("interval-button").click();
      await page.getByTestId("interval-1D").click();
      await expect.poll(async () => (await drawn(page)).length).toBe(7);
      // the daily candles for three months were asked for once, whatever the interval
      const asked = seen.map((s) => new URLSearchParams(s)).filter((p) => p.get("interval") === "1D" && p.get("range") === "3M");
      expect(asked.length).toBe(1);
      expect(asked[0].get("symbol")).toBe("RELIANCE");
    });

    test("levels that sit close together share a tag: every line is still drawn, and the first tag carries every name", async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("zestoxx:chart-settings:v1", JSON.stringify({ pivots: { on: true, type: "classic", period: "daily" } })));
      // the day before is a very quiet one: its seven levels lie within a couple of rupees of each other
      await openChart(page, { quiet: true });
      await expect.poll(async () => (await drawn(page)).length).toBe(7);
      await expect.poll(async () => (await tags(page)).length).toBeLessThan(7);
      const shown = await tags(page);
      expect(shown[0]).toMatch(/^PP [\d,]+\.\d\d · /); // the first tag: its own name and price, then the names folded into it
      expect(levelsNamed(shown)).toBe(7);
    });

    test("a save from before pivot points existed still loads: the chart type and the grid are kept, pivots are off, and switching them on keeps the rest", async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("zestoxx:chart-settings:v1", JSON.stringify({ type: "line", grid: false, scale: "log", studies: [], favTools: [], favStudies: [] })));
      await openChart(page);
      await expect(page.getByTestId("trade-chart")).toHaveAttribute("data-chart-type", "line");
      await expect(page.getByTestId("trade-chart")).toHaveAttribute("data-grid", "0");
      await expect(page.getByTestId("pivot-chip")).toHaveCount(0);
      await openSheet(page);
      await expect(sheet(page).getByTestId("pivot-toggle")).toHaveAttribute("aria-checked", "false");
      await sheet(page).getByTestId("pivot-toggle").click();
      await closeSheet(page);
      await expect.poll(async () => (await drawn(page)).length).toBe(7); // on a line chart too
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("zestoxx:chart-settings:v1") ?? "{}"));
      expect(saved).toMatchObject({ type: "line", grid: false, scale: "log", pivots: { on: true, type: "classic", period: "daily" } });
    });
  });
}

/* --------------------------------------------------------------------------- an option contract -- */

const EXPIRIES = ["2026-11-12", "2026-11-19"];
const chain = (): OptionChain => {
  const c = simulateChain("RELIANCE", 1500, EXPIRIES[0], new Date("2026-11-11T08:20:00Z"));
  for (const r of c.rows) {
    r.call.key = `NSE_FO|C${r.strike}`;
    r.put.key = `NSE_FO|P${r.strike}`;
  }
  return { ...c, underlying: "RELIANCE", source: "live", expiry: EXPIRIES[0], expiries: EXPIRIES } as OptionChain;
};
const liveQuote = { source: "live", ltp: 18.35, change: 2.1, changePct: 12.92, open: 16.5, high: 19.4, low: 15.9, prevClose: 16.25, bids: [], asks: [], totalBuyQty: 40000, totalSellQty: 52000, volume: 123000, oi: 410000, avgPrice: 17.8, lowerCircuit: 0, upperCircuit: 0 };
const fiveMin = Array.from({ length: 50 }, (_, i) => {
  const c = 16 + Math.sin(i / 5) * 2 + i * 0.03;
  return [Date.UTC(2026, 10, 11, 3, 45 + i * 5), c - 0.2, c + 0.6, c - 0.7, c, 1000 + i * 10, 400_000 + i * 120];
});
/** the contract's daily candles: Mon 9 and Tue 10 Nov (a contract that did not trade on the 6th has no candle for it) */
const contractDaily = [
  [Date.parse("2026-11-09T00:00:00+05:30"), 14, 17, 13, 16, 9000, 300000],
  [Date.parse("2026-11-10T00:00:00+05:30"), 16, 20, 15, 19, 12000, 350000],
];

async function openContract(page: Page, daily: "rows" | "none") {
  await openApp(page, "/app/options", account(), async (p) => {
    await look("light")(p);
    await p.addInitScript(() => localStorage.setItem("zestoxx:chart-settings:v1", JSON.stringify({ pivots: { on: true, type: "classic", period: "daily" } })));
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: chain() }));
    await p.route("**/api/option-quote**", (r) => r.fulfill({ json: liveQuote }));
    await p.route("**/api/candles**", (r) => {
      const q = new URL(r.request().url()).searchParams;
      if (q.get("interval") === "1D" && q.get("range") === "3M") return daily === "rows" ? r.fulfill({ json: { source: "live", symbol: q.get("symbol"), bars: contractDaily } }) : r.fulfill({ status: 502, json: { source: "unavailable", reason: "no candles" } });
      return r.fulfill({ json: { source: "live", symbol: q.get("symbol"), bars: fiveMin } });
    });
  });
  await page.getByTestId("chain-spot-row").waitFor();
  await page.getByTestId("chain-ce-1500").click();
  await page.getByTestId("contract-chart").click();
  await expect(page.getByTestId("contract-chart-full")).toBeVisible();
}

test.describe("an option contract at 390x844", () => {
  test.use(phone(390, 844));
  test("its own daily candles give the levels (premium), named by their date", async ({ page }, testInfo) => {
    await openContract(page, "rows");
    await expect.poll(async () => (await drawn(page)).length).toBe(7);
    const e = pivotLevels("classic", 20, 15, 19)!; // Tuesday's high, low and close
    for (const x of await drawn(page)) expect(x.price, x.name).toBe(e[x.name as keyof typeof e]);
    await expect(page.getByTestId("pivot-chip")).toHaveText("Pivots · Classic · Daily");
    expect(await page.getByTestId("pivot-chip").getAttribute("aria-label")).toContain("from 10 Nov 2026");
    await expect(page.getByTestId("contract-chart-buy")).toBeVisible(); // Buy still reachable
    await page.screenshot({ path: testInfo.outputPath("pivots-contract-390.png") });
  });
  test("a contract whose daily candles do not come: hidden, with a plain note, and the chart works", async ({ page }) => {
    await openContract(page, "none");
    await expect(page.getByTestId("pivot-chip")).toHaveText("Pivots hidden here");
    expect(await page.getByTestId("trade-chart").getAttribute("data-pivots")).toBeNull();
    await openSheet(page);
    await expect(sheet(page).getByTestId("pivot-note")).toHaveText("The daily candles did not load, so the pivot points are hidden.");
    await closeSheet(page);
    await expect(page.getByTestId("contract-chart-buy")).toBeVisible();
  });
});
