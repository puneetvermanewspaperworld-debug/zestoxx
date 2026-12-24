import { test, expect, type Page } from "@playwright/test";
import { fmtOiChange } from "../lib/helpers";
import { BAND, nearMoney, oiChangeChart } from "../lib/oi-change";
import { daysToExpiryAt } from "../lib/oi-levels";
import { buildupGrid, chainStats } from "../lib/options";
import { OPEN } from "./chart-helpers";
import { account, openApp, phone } from "./action-helpers";
import { windowFromBars } from "../lib/buildup-window";
import { ATM, SPOT, barsFor, chainFor } from "./buildup-fixtures";
import { legacyLook } from "./legacy-look";
import { withTheme } from "./theme-helpers";

/**
 * The Buildup page's open-interest change chart: vertical bars per strike (call left, put right, up where open interest was added, down where it was
 * shed), coloured by buildup state, with the spot, the ATM strike and the strikes with the most call and put open interest marked. The chart, its
 * overview and the table below follow the time window, all from the same rows. Phone first.
 */
type Bars = (url: string) => unknown | Promise<unknown>;
const live: Bars = () => barsFor();
/** the window the page must show for a query, worked out from the same bars with the library the page uses */
const winOf = (q: { back?: number; from?: number; to?: number }, bars = barsFor()) => windowFromBars(bars, q)!;

async function open(page: Page, o: { chain?: ReturnType<typeof chainFor> | null; bars?: Bars } = {}) {
  await openApp(page, "/app/buildup", account(), async (p) => {
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: o.chain === undefined ? chainFor() : (o.chain ?? { source: "unavailable" }) }));
    await p.route("**/api/buildup-bars**", async (r) => r.fulfill({ json: await (o.bars ?? live)(r.request().url()) }));
  });
  await page.getByTestId("oi-chart").waitFor();
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const box = async (page: Page, sel: string) => (await page.locator(sel).first().boundingBox())!;
const chip = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const text = (page: Page, id: string) => page.getByTestId(id).innerText();

/**
 * The rule the page reads the highest call and put OI by: the one Options Levels use, from the chain's ATM IV and the days to its expiry (counted from when the page
 * was opened: the clock starts at OPEN). "Since the previous close" reads the levels from the whole chain, a time window from the window's own rows.
 */
const ruleFor = (whole?: ReturnType<typeof chainFor>["rows"]) => ({ atmIv: chainStats(chainFor().rows, SPOT)?.atmIv ?? null, days: daysToExpiryAt(chainFor().expiry, OPEN.getTime() + 5000), rows: whole });
/** the numbers the page must show for a window, worked out from the same rows with the library the page uses */
const expected = (rows: ReturnType<typeof chainFor>["rows"]) => oiChangeChart(nearMoney(rows, SPOT), SPOT, BAND, ruleFor(rows))!;
const expectedWindow = (rows: ReturnType<typeof chainFor>["rows"]) => oiChangeChart(rows, SPOT, BAND, ruleFor())!;

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`${w}x${h}`, () => {
    test.use(phone(w, h));

    test("the chart sits above the time window: 25 strikes along the bottom, zero line, spot between 24,800 and 24,850, ATM on the axis, C and P labelled", async ({ page }) => {
      await open(page);
      const chart = await box(page, '[data-testid="oi-chart"]');
      const win = (await page.getByRole("region", { name: "Time window" }).boundingBox())!;
      expect(chart.y + chart.height, "above the time window").toBeLessThanOrEqual(win.y);
      expect(await page.locator('[data-testid^="oi-axis-"]').count()).toBeGreaterThanOrEqual(8); // a label under every strike where there is room, about every other one on a phone
      await expect(page.getByTestId("oi-axis-24800")).toHaveAttribute("data-atm", "1");
      await expect(page.locator('[data-atm="1"]')).toHaveCount(1);
      // the ATM label is on a filled tag, the others are not
      expect(await page.getByTestId("oi-axis-24800").locator("rect").count()).toBe(1);
      // the vertical axis and its zero line
      await expect(page.getByTestId("oi-zero")).toHaveCount(1);
      // the spot line: between the 24,800 and 24,850 strikes, a fifth of the way along (24,810); the ATM column is one strike wide
      const col = await box(page, '[data-testid="oi-atm-col"]');
      const s = await box(page, '[data-testid="oi-spot"] line');
      const ax = col.x + col.width / 2;
      expect((s.x - ax) / col.width, "a fifth of a strike to the right of the ATM strike").toBeGreaterThan(0.1);
      expect((s.x - ax) / col.width).toBeLessThan(0.3);
      await expect(page.getByTestId("oi-spot")).toContainText("Spot 24,810");
      // C and P, on the strikes with the highest call and put open interest among those drawn
      const exp = expected(chainFor().rows);
      await expect(page.getByTestId("oi-tag-call")).toHaveCount(1);
      await expect(page.getByTestId("oi-tag-put")).toHaveCount(1);
      await expect(page.getByTestId("oi-highest-call")).toContainText(String(exp.overview.mostCallOi!.strike));
      await expect(page.getByTestId("oi-highest-put")).toContainText(String(exp.overview.mostPutOi!.strike));
      const rx = await box(page, '[data-testid="oi-tag-call"] rect');
      const sx = await box(page, '[data-testid="oi-tag-put"] rect');
      expect(rx.x + rx.width <= sx.x + 0.5 || sx.x + sx.width <= rx.x + 0.5, "the C and P labels do not overlap").toBe(true);
      const rLabel = page.locator(`[data-testid="oi-axis-${exp.overview.mostCallOi!.strike}"] text`); // (on the narrowest phone a label that would touch the ATM's is left out)
      if (await rLabel.count()) {
        const rAxis = (await rLabel.boundingBox())!;
        expect(Math.abs(rx.x + rx.width / 2 - (rAxis.x + rAxis.width / 2))).toBeLessThan(10);
      }
    });

    test("each bar goes up where open interest was added and down where it was shed, is coloured by its state, and has the call on the left of its put", async ({ page }) => {
      await open(page);
      const zero = (await page.getByTestId("oi-zero").boundingBox())!.y;
      const exp = expected(chainFor().rows);
      let up = 0;
      let down = 0;
      const fills = new Map<string, string>();
      for (const s of exp.strikes) {
        for (const [side, b] of [["CE", s.call], ["PE", s.put]] as const) {
          const bar = page.getByTestId(`oi-bar-${s.strike}-${side}`);
          if (!b || b.oiChange === 0) {
            await expect(bar).toHaveCount(0);
            continue;
          }
          await expect(bar).toHaveAttribute("data-kind", b.kind ?? "none");
          await expect(bar).toHaveAttribute("data-dir", b.oiChange > 0 ? "up" : "down");
          const r = (await bar.boundingBox())!;
          if (b.oiChange > 0) {
            up += 1;
            expect(r.y + r.height, `${s.strike} ${side} sits on zero`).toBeLessThanOrEqual(zero + 1);
          } else {
            down += 1;
            expect(r.y, `${s.strike} ${side} hangs from zero`).toBeGreaterThanOrEqual(zero - 1);
          }
          fills.set(b.kind ?? "none", await bar.evaluate((e) => getComputedStyle(e).fill));
        }
        const c = await page.getByTestId(`oi-bar-${s.strike}-CE`).boundingBox();
        const p = await page.getByTestId(`oi-bar-${s.strike}-PE`).boundingBox();
        if (c && p) expect(c.x + c.width, `${s.strike}: call left of put`).toBeLessThanOrEqual(p.x + 0.5);
      }
      expect(up).toBeGreaterThan(5);
      expect(down).toBeGreaterThan(5);
      // the four states each have a colour of their own
      expect(new Set([...fills.entries()].filter(([k]) => k !== "none").map(([, v]) => v)).size).toBe(4);
      // size: the largest change is the tallest bar
      const tallest = exp.strikes.flatMap((s) => [["CE", s.call, s.strike], ["PE", s.put, s.strike]] as const).filter(([, b]) => b).sort((x, y) => Math.abs(y[1]!.oiChange) - Math.abs(x[1]!.oiChange))[0];
      const tb = (await page.getByTestId(`oi-bar-${tallest[2]}-${tallest[0]}`).boundingBox())!;
      for (const s of exp.strikes) for (const side of ["CE", "PE"]) {
        const bb = await page.getByTestId(`oi-bar-${s.strike}-${side}`).boundingBox();
        if (bb) expect(bb.height).toBeLessThanOrEqual(tb.height + 0.5);
      }
    });

    test("the strike labels are readable: rotated, at least 12 px, none on top of another, none outside the chart", async ({ page }) => {
      await open(page);
      const labels = await page.locator('[data-testid^="oi-axis-"] text').evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return { t: e.textContent, x: b.x, y: b.y, w: b.width, h: b.height, fs: parseFloat(getComputedStyle(e).fontSize) }; }));
      expect(labels.length).toBeGreaterThanOrEqual(8);
      const svg = (await page.getByTestId("oi-svg").boundingBox())!;
      for (const l of labels) {
        expect(l.fs, `${l.t} font size`).toBeGreaterThanOrEqual(12);
        expect(l.h, `${l.t} is rotated (taller than wide)`).toBeGreaterThan(l.w);
        expect(l.x).toBeGreaterThanOrEqual(svg.x - 0.5);
        expect(l.x + l.w).toBeLessThanOrEqual(svg.x + svg.width + 0.5);
        expect(l.y + l.h).toBeLessThanOrEqual(svg.y + svg.height + 0.5);
      }
      const sorted = [...labels].sort((a, b) => a.x - b.x);
      for (let i = 1; i < sorted.length; i++) expect(sorted[i].x, `${sorted[i - 1].t} and ${sorted[i].t} do not overlap`).toBeGreaterThanOrEqual(sorted[i - 1].x + sorted[i - 1].w - 0.5);
    });

    test("it says which day, which band and which window, and that it is educational data", async ({ page }) => {
      await open(page);
      await expect(page.getByTestId("oi-window")).toHaveText("Since the previous close");
      await expect(page.getByTestId("oi-band")).toHaveText("12 strikes each side of the money");
      await expect(page.getByTestId("oi-day")).toContainText(/(Mon|Tue|Wed|Thu|Fri) \d\d [A-Z][a-z]{2} 20\d\d session/);
      await expect(page.getByTestId("oi-chart")).toContainText("Educational data, not a recommendation.");
      const t = (await page.getByTestId("oi-chart").innerText()).replace(/\s+/g, " ");
      expect(t).not.toMatch(/\b(buy|sell|bullish|bearish|confidence|probability|signal|score|will rise|will fall)\b/i);
    });

    test("the chart, the overview and the table follow the time window, and agree with each other", async ({ page }) => {
      await open(page);
      // since the previous close: the full-chain figures, over the 25 strikes
      const prev = expected(chainFor().rows);
      await expect(page.getByTestId("oi-net-call")).toContainText(fmtOiChange(prev.overview.netCallOiChange));
      await expect(page.getByTestId("oi-net-put")).toContainText(fmtOiChange(prev.overview.netPutOiChange));
      // the last 30 minutes: all of it recomputes from the window's rows
      await chip(page, "30m").click();
      await expect(page.getByTestId("oi-window")).toHaveText("15:00 → 15:30 IST · 30 min");
      await expect(page.getByTestId("oi-day")).toHaveText("Fri 04 Dec 2026 · latest session with minute data");
      await expect(page.getByTestId("oi-band")).toHaveText("12 strikes each side of the money");
      await expect(page.getByTestId("oi-loading")).toHaveCount(0);
      const win = winOf({ back: 30 });
      const ex = expectedWindow(win.rows);
      await expect(page.getByTestId("oi-net-call")).toContainText(fmtOiChange(ex.overview.netCallOiChange));
      await expect(page.getByTestId("oi-net-put")).toContainText(fmtOiChange(ex.overview.netPutOiChange));
      expect(fmtOiChange(ex.overview.netCallOiChange)).not.toBe(fmtOiChange(prev.overview.netCallOiChange));
      for (const k of ["long-buildup", "short-covering", "short-buildup", "long-unwinding"] as const) {
        await expect(page.getByTestId(`oi-state-${k}-calls`)).toHaveText(String(ex.overview.calls[k]));
        await expect(page.getByTestId(`oi-state-${k}-puts`)).toHaveText(String(ex.overview.puts[k]));
      }
      await expect(page.getByTestId("oi-highest-call")).toContainText(String(ex.overview.mostCallOi!.strike));
      await expect(page.getByTestId("oi-highest-put")).toContainText(String(ex.overview.mostPutOi!.strike));
      // bars: every bar is the window's
      for (const s of ex.strikes) {
        const b = s.call;
        const bar = page.getByTestId(`oi-bar-${s.strike}-CE`);
        if (b && b.oiChange !== 0) await expect(bar).toHaveAttribute("data-kind", b.kind ?? "none");
      }
      // the summary line and the table below say the same window, and the table's figure for the ATM strike is the chart's
      await expect(page.getByText("liquid contracts within 12 strikes of the money · 15:00 → 15:30 IST · 30 min")).toBeVisible();
      const grid = buildupGrid(win.rows, ATM, 6).find((g) => g.strike === ATM)!;
      if (grid.call.kind) await expect(page.getByText(fmtOiChange(grid.call.oiChange)).first()).toBeVisible();
      // and back to the previous close: the first numbers return
      await chip(page, "Since prev close").click();
      await expect(page.getByTestId("oi-window")).toHaveText("Since the previous close");
      await expect(page.getByTestId("oi-net-call")).toContainText(fmtOiChange(prev.overview.netCallOiChange));
    });

    test("while a new window loads the earlier bars stay, dimmed, with a Loading… label; then the new window replaces them", async ({ page }) => {
      let release: () => void = () => {};
      const gate = new Promise<void>((r) => (release = r));
      await open(page, { bars: async (url) => { await gate; return live(url); } });
      const before = await text(page, "oi-net-call");
      await chip(page, "30m").click();
      await expect(page.getByTestId("oi-loading")).toBeVisible();
      await expect(page.getByTestId("oi-loading")).toHaveText("Loading…");
      // the bars that were on screen are still there, with the numbers they had, dimmed
      expect(await text(page, "oi-net-call")).toBe(before);
      await expect(page.getByTestId("oi-window")).toHaveText("Since the previous close");
      const card = page.getByTestId("oi-svg").locator("xpath=ancestor::div[contains(@class,'rounded-xl')][1]");
      await expect.poll(() => card.evaluate((e) => parseFloat(getComputedStyle(e).opacity))).toBeLessThan(0.7);
      expect(await page.locator('[data-testid^="oi-bar-"]').count()).toBeGreaterThan(10);
      release();
      await expect(page.getByTestId("oi-loading")).toHaveCount(0);
      await expect(page.getByTestId("oi-window")).toHaveText("15:00 → 15:30 IST · 30 min");
      await expect.poll(() => card.evaluate((e) => parseFloat(getComputedStyle(e).opacity))).toBe(1);
      expect(await text(page, "oi-net-call")).not.toBe(before);
    });

    test("the minute bars are read once; after that every window is worked out on the page: no more requests, no Loading…, and each window's own numbers", async ({ page }) => {
      const asked: string[] = [];
      page.on("request", (r) => { if (r.url().includes("/api/buildup-bars") || r.url().includes("/api/buildup-window")) asked.push(r.url()); });
      await open(page);
      await chip(page, "30m").click();
      await expect(page.getByTestId("oi-window")).toHaveText("15:00 → 15:30 IST · 30 min");
      expect(asked).toHaveLength(1);
      expect(asked[0]).toContain("/api/buildup-bars?underlying=NIFTY&expiry=2026-12-31");
      // from here on, watch for a Loading… label ever appearing
      await page.evaluate(() => {
        const w = window as unknown as { __loadings: number };
        w.__loadings = 0;
        new MutationObserver(() => { if (document.querySelector('[data-testid="oi-loading"]')) w.__loadings++; }).observe(document.body, { subtree: true, childList: true, attributes: true });
      });
      for (const [label, minutes, from] of [["5m", 5, "15:25"], ["1h", 60, "14:30"], ["100m", 100, "13:50"], ["10m", 10, "15:20"], ["1m", 1, "15:29"], ["30m", 30, "15:00"]] as const) {
        await chip(page, label).click();
        await expect(page.getByTestId("oi-window")).toHaveText(`${from} → 15:30 IST · ${minutes} min`);
        const ex = expectedWindow(winOf({ back: minutes }).rows);
        await expect(page.getByTestId("oi-net-call")).toContainText(fmtOiChange(ex.overview.netCallOiChange));
        await expect(page.getByTestId("oi-net-put")).toContainText(fmtOiChange(ex.overview.netPutOiChange));
        await expect(page.getByText(`liquid contracts within 12 strikes of the money · ${from} → 15:30 IST · ${minutes} min`)).toBeVisible();
      }
      // a window chosen by hand, and dragged: the same
      await chip(page, "Custom").click();
      const start = page.getByLabel("Start time", { exact: true }).first();
      await start.focus();
      for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowLeft");
      await expect(page.getByTestId("oi-window")).toHaveText(/^\d\d:\d\d → 15:30 IST · \d+ min$/);
      expect(asked, "no request after the first").toHaveLength(1);
      expect(await page.evaluate(() => (window as unknown as { __loadings: number }).__loadings), "Loading… never came back").toBe(0);
    });

    test("while the page sits on Since prev close the minute bars are fetched in the background, so the first window is already there", async ({ page }) => {
      const asked: string[] = [];
      page.on("request", (r) => { if (r.url().includes("/api/buildup-bars")) asked.push(r.url()); });
      await open(page);
      await expect.poll(() => asked.length, { timeout: 8_000 }).toBe(1);
      await page.waitForTimeout(500);
      await page.evaluate(() => {
        const w = window as unknown as { __loadings: number };
        w.__loadings = 0;
        new MutationObserver(() => { if (document.querySelector('[data-testid="oi-loading"]')) w.__loadings++; }).observe(document.body, { subtree: true, childList: true, attributes: true });
      });
      await chip(page, "30m").click();
      await expect(page.getByTestId("oi-window")).toHaveText("15:00 → 15:30 IST · 30 min");
      expect(await page.evaluate(() => (window as unknown as { __loadings: number }).__loadings)).toBe(0);
      expect(asked).toHaveLength(1);
    });

    test("a partial answer from Upstox is said so on the chart", async ({ page }) => {
      await open(page, { bars: () => barsFor({ partial: true }) });
      await expect(page.getByTestId("oi-partial")).toHaveCount(0);
      await chip(page, "30m").click();
      await expect(page.getByTestId("oi-partial")).toBeVisible();
      await expect(page.getByTestId("oi-partial")).toContainText("Partial");
      await expect(page.getByTestId("oi-partial")).toContainText("the strikes farthest from the money are missing");
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("touching or dragging across the chart reads a bar in the line below it: strike, side, open interest change, premium change and state", async ({ page }) => {
      await open(page);
      await expect(page.getByTestId("oi-readout")).toContainText("Touch or drag across the chart");
      await page.getByTestId("oi-svg").scrollIntoViewIfNeeded();
      const exp = expected(chainFor().rows);
      const at = exp.strikes.find((s) => s.strike === ATM)!;
      const bar = (await page.getByTestId(`oi-bar-${ATM}-CE`).boundingBox())!;
      const svg = (await page.getByTestId("oi-svg").boundingBox())!;
      // a tap on the ATM strike's call bar
      await page.touchscreen.tap(bar.x + bar.width / 2, svg.y + 120);
      const call = at.call!;
      await expect(page.getByTestId("oi-readout")).toContainText(`${ATM} · Call · OI ${fmtOiChange(call.oiChange)}`);
      await expect(page.getByTestId("oi-readout")).toContainText(`premium ${call.priceChangePct! >= 0 ? "+" : "−"}${Math.abs(call.priceChangePct!).toFixed(1)}%`);
      await expect(page.getByTestId("oi-readout")).toContainText(call.kind ? { "long-buildup": "Long Buildup", "short-covering": "Short Covering", "short-buildup": "Short Buildup", "long-unwinding": "Long Unwinding" }[call.kind] : "no state");
      // a drag to the right follows the finger: the put of the next strike
      const next = exp.strikes[exp.strikes.findIndex((s) => s.strike === ATM) + 2];
      const nextBar = (await page.getByTestId(`oi-bar-${next.strike}-PE`).boundingBox()) ?? (await page.getByTestId(`oi-bar-${next.strike}-CE`).boundingBox())!;
      await page.mouse.move(bar.x + bar.width / 2, svg.y + 120);
      await page.mouse.down();
      await page.mouse.move(nextBar.x + nextBar.width / 2, svg.y + 120, { steps: 6 });
      await page.mouse.up();
      await expect(page.getByTestId("oi-readout")).toContainText(String(next.strike));
      // the touched strike is marked on the chart, and the page did not move sideways
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("the arrow keys do the same without a screen: left and right move between the call and put of each strike", async ({ page }) => {
      await open(page);
      await page.getByRole("group", { name: /Chart of open interest change by strike/ }).focus();
      await page.keyboard.press("ArrowRight");
      const first = (await text(page, "oi-readout")).trim();
      expect(first).toMatch(/^\d{5} · Call · /);
      await page.keyboard.press("ArrowRight");
      expect((await text(page, "oi-readout")).trim()).toMatch(/^\d{5} · Put · /);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("oi-readout")).toContainText("Touch or drag");
    });

    test("nothing runs off the screen and the page does not scroll sideways, in every window", async ({ page }) => {
      await open(page);
      for (const name of ["Since prev close", "30m", "Custom"]) {
        await chip(page, name).click();
        await expect(page.getByTestId("oi-loading")).toHaveCount(0);
        expect(await sideways(page), name).toBeLessThanOrEqual(0);
        const c = (await page.getByTestId("oi-chart").boundingBox())!;
        expect(c.x).toBeGreaterThanOrEqual(0);
        expect(c.x + c.width).toBeLessThanOrEqual(w);
        const outside = await page.getByTestId("oi-chart").locator("*").evaluateAll((els, vw) => els.filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > (vw as number) + 0.5 || b.left < -0.5); }).map((e) => e.getAttribute("data-testid") ?? e.tagName), w);
        expect(outside, name).toEqual([]);
      }
    });

    test("the window control reaches an unavailable answer without a chart that does not belong to it", async ({ page }) => {
      await open(page, { bars: () => ({ source: "unavailable", reason: "not in this test" }) });
      await chip(page, "30m").click();
      await expect(page.getByText("Minute-level data isn't available for this window.")).toBeVisible();
      await expect(page.getByTestId("oi-chart")).toHaveCount(0);
      await page.getByRole("button", { name: "Back to since previous close" }).click();
      await expect(page.getByTestId("oi-chart")).toBeVisible();
      await expect(page.getByTestId("oi-window")).toHaveText("Since the previous close");
    });

    test("a simulated chain is labelled simulated and offers no time window", async ({ page }) => {
      await open(page, { chain: chainFor("simulated") });
      await expect(page.getByTestId("oi-chart")).toContainText(/Simulated chain/);
      await expect(chip(page, "30m")).toBeDisabled();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    for (const look of ["dark", "light", "colour-blind dark", "colour-blind light"] as const) {
      test(`${look}: the same chart reads, and nothing scrolls sideways`, async ({ page }, info) => {
        const cb = look.startsWith("colour-blind");
        const light = look.endsWith("light");
        if (cb) await withTheme(page, { colourBlind: true, mode: light ? "light" : "dark" });
        else if (light) await legacyLook(page);
        else await withTheme(page, { mode: "dark" }); // Light is what a device with nothing saved gets
        await open(page);
        await expect(page.locator("html")).toHaveAttribute("data-theme", light ? "light" : "dark");
        expect(await sideways(page)).toBeLessThanOrEqual(0);
        // the two main states take the theme's up and down colours: in the colour-blind look they are not green and red
        const lb = await page.locator('[data-kind="long-buildup"]').first().evaluate((e) => getComputedStyle(e).fill);
        const sb = await page.locator('[data-kind="short-buildup"]').first().evaluate((e) => getComputedStyle(e).fill);
        expect(lb).not.toBe(sb);
        info.annotations.push({ type: "fills", description: `${look}: long buildup ${lb}, short buildup ${sb}` });
        if (cb) expect([lb, sb].join(" ")).not.toMatch(/16 185 129|0.0627 0.725/); // not the default green
        // the strike labels stay readable against the card they are on: the text is not the colour of the card
        const [fg, bg] = await page.getByTestId("oi-svg").evaluate((svg) => [getComputedStyle(svg.querySelector('[data-testid^="oi-axis-"]:not([data-atm]) text')!).fill, getComputedStyle(svg.parentElement!.parentElement!.parentElement!).backgroundColor]);
        expect(fg).not.toBe(bg);
      });
    }
  });
}

test.describe("a wide screen", () => {
  test.use({ viewport: { width: 1280, height: 900 } });
  test("shows the same chart above the time window, with room for every label, and the page does not scroll sideways", async ({ page }) => {
    await open(page);
    const chart = await box(page, '[data-testid="oi-chart"]');
    const win = (await page.getByRole("region", { name: "Time window" }).boundingBox())!;
    expect(chart.y + chart.height).toBeLessThanOrEqual(win.y);
    expect(await page.locator('[data-testid^="oi-axis-"]').count()).toBe(25); // every strike has its label
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});

test.describe("Buildup and Options Levels name the same strikes", () => {
  test.use(phone(390, 844));

  test("the Highest call OI and Highest put OI cards under the chart are the Levels' strikes, with the same wording, window and source tag", async ({ page }) => {
    await open(page);
    const exp = expected(chainFor().rows);
    for (const kind of ["call", "put"] as const) {
      const levels = page.getByTestId(`strip-level-${kind}`); // the Levels at the top of the page (the Options page's component)
      const chart = page.getByTestId(`oi-highest-${kind}`); // the chart's overview
      const strike = String((kind === "call" ? exp.overview.mostCallOi : exp.overview.mostPutOi)!.strike);
      await expect(levels).toContainText(kind === "call" ? "Highest call OI" : "Highest put OI");
      await expect(chart).toContainText(kind === "call" ? "Highest call OI" : "Highest put OI");
      await expect(levels).toContainText(strike);
      await expect(chart).toContainText(strike);
      // the same read line ("OI 12.3L · 0.9% above") and the same source tag
      const read = (await levels.innerText()).match(/OI [\d.,]+ ?[A-Za-z]* · [^\n]+/)![0];
      expect(await chart.innerText()).toContain(read);
      const tag = (await levels.innerText()).split("\n").find((l) => /^(LIVE|SIMULATED|MARKET CLOSED|PRICES MAY BE OLD)$/i.test(l.trim()));
      await expect(page.getByTestId(`oi-highest-${kind}-tag`)).toHaveText(new RegExp(`^${tag!.trim()}$`, "i"));
    }
    // how the strikes are read is said once, in the Levels note at the top (the chart's footnote keeps one line and a Learn more to the FAQ answer)
    await expect(page.getByTestId("strip-levels-note")).toContainText("Read within");
    await expect(page.getByTestId("oi-legend-line").getByTestId("learn-more-oi-change-chart")).toBeVisible();
  });
});
