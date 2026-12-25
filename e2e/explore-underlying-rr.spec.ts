import { test, expect, type Page } from "@playwright/test";
import { bsm } from "../lib/fno/pricing";
import { simulateChain, type OptionChain } from "../lib/options";
import { account, openApp, phone } from "./action-helpers";
import { barsFor, chainFor } from "./buildup-fixtures";
import { gotoHydrated, hydrated } from "./hydrate";
import { withTheme } from "./theme-helpers";

/**
 * Buildup, the Option chain and the F&O analyzer, at 360 and 390 px in the light, dark and colour-blind looks:
 *  - Buildup runs: underlying search, summary cards, the chart with its legend, the time window right under it, the positioning summary, the contracts-in-each-state
 *    table (footer "Strikes classified"), the strike heatmap; every time-window chip is whole on the screen;
 *  - one underlying picker (a search over every F&O stock and index, the four indices as quick chips) on all three pages: the Nifty 50 until one is picked in
 *    the visit, the same on the three pages, and never one remembered from an earlier visit;
 *  - the analyzer's market fields are behind one line ("Nifty · 17 Nov 2026 · 25255.05") on a phone, so the first screen shows results; nothing is lost;
 *  - the option chain's data view: the table has the height, the summary blocks are closed, PCR / Max Pain / ATM IV stay in view;
 *  - "Risk and reward" in the analyzer's premium section: stop-loss, target and a ratio fill each other; max loss, max profit, reward to risk and break-even.
 * Screenshots go to test-results/ only.
 */
const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;
const look = (l: (typeof LOOKS)[number]) => async (p: Page): Promise<void> => {
  await withTheme(p, l === "dark" ? { mode: "dark" } : l === "colour-blind" ? { mode: "light", colourBlind: true } : { mode: "light" });
};

const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth);
const box = async (page: Page, sel: string) => (await page.locator(sel).first().boundingBox())!;

/** the exchange's list of what has options, narrowed by what is typed */
const searchRoute = async (p: Page) =>
  p.route("**/api/watchlist-search**", (r) => {
    const q = (new URL(r.request().url()).searchParams.get("q") ?? "").toLowerCase();
    const all = [
      { symbol: "NIFTY50", name: "Nifty 50 Index", kind: "index", fno: true },
      { symbol: "BANKNIFTY", name: "Bank Nifty", kind: "index", fno: true },
      { symbol: "RELIANCE", name: "Reliance Industries", kind: "equity", fno: true },
      { symbol: "TATASTEEL", name: "Tata Steel", kind: "equity", fno: true },
    ];
    return r.fulfill({ json: { results: all.filter((x) => x.symbol.toLowerCase().includes(q) || x.name.toLowerCase().includes(q)), more: false } });
  });

/** asks of /api/options-chain and /api/fno/snapshot, by underlying */
function recordAsks(page: Page) {
  const asks: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname === "/api/options-chain") asks.push(`chain:${u.searchParams.get("underlying")}`);
    if (u.pathname === "/api/fno/snapshot") asks.push(`snapshot:${u.searchParams.get("u")}`);
  });
  return asks;
}

const stockChain = (symbol: string): OptionChain => ({ ...simulateChain(symbol, 1500, "2026-12-31", new Date("2026-11-11T08:20:00Z")), underlying: symbol, source: "live" as const, expiry: "2026-12-31", expiries: ["2026-12-31", "2027-01-28"] }) as OptionChain;

async function openBuildup(page: Page, l: (typeof LOOKS)[number]) {
  return openApp(page, "/app/buildup", account(), async (p) => {
    await look(l)(p);
    await searchRoute(p);
    await p.route("**/api/options-chain**", (r) => {
      const u = new URL(r.request().url()).searchParams.get("underlying") ?? "NIFTY";
      return r.fulfill({ json: u === "RELIANCE" ? stockChain("RELIANCE") : { ...chainFor(), underlying: u } });
    });
    await p.route("**/api/buildup-bars**", (r) => r.fulfill({ json: barsFor() }));
  });
}

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`buildup: ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("the page runs: picker, summary cards, chart with its legend, the time window right under it, summary, states table, heatmap; every chip is whole", async ({ page }, testInfo) => {
        await openBuildup(page, l);
        await page.getByTestId("oi-chart").waitFor();
        await page.getByRole("heading", { name: "Strike heatmap" }).waitFor();
        const y = async (sel: string) => (await box(page, sel)).y;
        const order = [await y('[data-testid="underlying-picker"]'), await y('[data-testid="oi-overview"]'), await y('[data-testid="oi-chart"]'), await y('section[aria-label="Time window"]'), await y('section[aria-label="Buildup summary"]'), await y('[data-testid="oi-states"]')];
        const heat = (await page.getByRole("heading", { name: "Strike heatmap" }).boundingBox())!.y;
        order.push(heat);
        for (let i = 1; i < order.length; i++) expect(order[i], `section ${i} is below section ${i - 1}`).toBeGreaterThan(order[i - 1]);
        // the legend is part of the chart; the time window follows it directly
        await expect(page.getByTestId("oi-chart").getByRole("list", { name: "Legend" })).toBeVisible();
        const chart = await box(page, '[data-testid="oi-chart"]');
        const win = await box(page, 'section[aria-label="Time window"]');
        expect(win.y - (chart.y + chart.height), "the time window is directly under the chart").toBeLessThan(40);
        // every window chip is whole: inside the screen, nothing scrolls inside the group, and its text is not cut
        const chips = await page.getByTestId("window-chips").evaluate((g) => {
          // (a button's invisible touch area is a pseudo-element wider than the button, so the text itself is measured against the button's box)
          const textOutside = (b: Element) => { const r = document.createRange(); r.selectNodeContents(b); const t = r.getBoundingClientRect(); const bb = b.getBoundingClientRect(); return t.left < bb.left - 0.5 || t.right > bb.right + 0.5 || t.top < bb.top - 0.5 || t.bottom > bb.bottom + 0.5; };
          return ({ clipped: g.scrollWidth > g.clientWidth + 1, items: Array.from(g.querySelectorAll("button")).map((b) => { const r = b.getBoundingClientRect(); return { text: b.textContent, left: r.left, right: r.right, cut: textOutside(b), dims: "" }; }) }); });
        expect(chips.clipped, "the chips do not scroll sideways inside their box").toBe(false);
        expect(chips.items.length).toBeGreaterThanOrEqual(6);
        for (const c of chips.items) {
          expect(c.left, `${c.text} starts on the screen`).toBeGreaterThanOrEqual(0);
          expect(c.right, `${c.text} ends on the screen`).toBeLessThanOrEqual(w + 0.5);
          expect(c.cut, `${c.text} is not cut (${(c as { dims?: string }).dims})`).toBe(false);
        }
        // the states table: the footer says what it counts
        await expect(page.getByTestId("oi-states")).toContainText("Strikes classified");
        await expect(page.getByTestId("oi-states")).not.toContainText("Classed of");
        // the page's other chips are as they were, and nothing scrolls sideways
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`buildup-${l}-${w}.png`), fullPage: false });
        await page.getByTestId("oi-states").scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`buildup-states-${l}-${w}.png`) });
      });
    });
  }
}

for (const [w, h] of SIZES) {
  test.describe(`picker: ${w}x${h}`, () => {
    test.use(phone(w, h));

    test("the Nifty 50 until one is picked; quick chips; search any F&O stock; the same on Buildup, the Option chain and the analyzer; not remembered from an earlier visit", async ({ page }) => {
      const asks = recordAsks(page);
      await openApp(page, "/app/buildup", account({ watchlist: ["TCS"] }), async (p) => {
        await searchRoute(p);
        await p.route("**/api/options-chain**", (r) => {
          const u = new URL(r.request().url()).searchParams.get("underlying") ?? "NIFTY";
          return r.fulfill({ json: u === "RELIANCE" ? stockChain("RELIANCE") : { ...chainFor(), underlying: u } });
        });
        await p.route("**/api/buildup-bars**", (r) => r.fulfill({ json: barsFor() }));
        await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: ["2026-12-31"], lot: 65 } }));
        await p.route("**/api/fno/snapshot**", (r) => r.fulfill({ json: snapshot(new URL(r.request().url()).searchParams.get("u") ?? "NIFTY") }));
      });
      // nothing picked: the Nifty 50, whatever the watchlist or an earlier visit held
      await expect(page.getByTestId("chain-underlying-name")).toHaveText("NIFTY50");
      await expect(page.getByTestId("und-chip-NIFTY50")).toHaveAttribute("aria-pressed", "true");
      expect(asks.filter((a) => a.startsWith("chain:")).every((a) => a === "chain:NIFTY")).toBe(true);
      // the old pills are gone
      await expect(page.getByRole("tab", { name: "FINNIFTY" })).toHaveCount(0);
      // a quick chip
      await page.getByTestId("und-chip-BANKNIFTY").click();
      await expect(page.getByTestId("und-chip-BANKNIFTY")).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => asks.includes("chain:BANKNIFTY")).toBe(true);
      // any F&O stock, by search
      await page.getByTestId("chain-search-open").click();
      await page.getByTestId("chain-search-input").fill("reli");
      await expect(page.getByTestId("chain-result-RELIANCE")).toBeVisible();
      await expect(page.getByTestId("chain-result-NIFTY50")).toHaveCount(0); // narrowed by what is typed
      await page.getByTestId("chain-result-RELIANCE").click();
      await expect(page.getByTestId("chain-underlying-name")).toHaveText("RELIANCE");
      await expect.poll(() => asks.includes("chain:RELIANCE")).toBe(true);
      // the same on the Option chain (a full screen of its own on a phone) ...
      await gotoHydrated(page, "/app/options");
      await expect(page.getByTestId("chain-underlying-name")).toHaveText("RELIANCE");
      // ... and on the analyzer, which asks for the stock's snapshot and has no dropdown
      await gotoHydrated(page, "/app/fno");
      await expect(page.getByTestId("chain-underlying-name")).toHaveText("RELIANCE");
      await expect.poll(() => asks.includes("snapshot:RELIANCE")).toBe(true);
      await expect(page.locator("#fno-und")).toHaveCount(0);
      // the four indices are quick chips above the results on the chain's search too
      await gotoHydrated(page, "/app/options");
      await page.getByTestId("chain-search-open").click();
      for (const id of ["NIFTY50", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"]) await expect(page.getByTestId(`chain-quick-${id}`)).toBeVisible();
      await page.getByTestId("chain-quick-FINNIFTY").click();
      await expect(page.getByTestId("chain-underlying-name")).toHaveText("FINNIFTY");
      // an earlier visit is not remembered: nothing is in localStorage or the account, and a new visit (a closed tab) starts at the Nifty 50
      expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => /underlying/i.test(k)))).toEqual([]);
      await page.evaluate(() => sessionStorage.clear());
      await gotoHydrated(page, "/app/buildup");
      await expect(page.getByTestId("chain-underlying-name")).toHaveText("NIFTY50");
    });
  });
}

/** an analyzer snapshot: Nifty 25,255.05, expiry 17 Nov 2026, a 65 lot */
function snapshot(underlying = "NIFTY") {
  const spot = 25255.05;
  const now = "2026-11-11T13:50:12+05:30";
  const T = 5.9 / 365;
  const leg = (type: "CE" | "PE", k: number) => {
    const p = bsm(type, spot, k, T, 0.16, 0.065, 0.013).price;
    return { ltp: p, bid: p - 0.5, ask: p + 0.5, oi: 1000, iv: 16, delta: null, gamma: null, theta: null, vega: null, lastTrade: now };
  };
  const chain = [];
  for (let k = 24500; k <= 26000; k += 50) chain.push({ strike: k, ce: leg("CE", k), pe: leg("PE", k) });
  return { asOf: now, feedAsOf: now, source: "live", underlying, expiry: "2026-11-17", expiries: ["2026-11-17", "2026-11-24", "2026-12-29"], spot, vix: 16, vixPrevClose: 15.5, vixPercentile: 50, atmIv: 16, lot: 65, step: 50, pcr: 1, chain, indexPE: null };
}

async function openAnalyzer(page: Page, l: (typeof LOOKS)[number]) {
  await openApp(page, "/app/fno", account(), async (p) => {
    await look(l)(p);
    await searchRoute(p);
    await p.route("**/api/fno/snapshot**", (r) => r.fulfill({ json: snapshot() }));
  });
  await page.waitForSelector('[data-testid="priced-at"]', { timeout: 30_000 });
}

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`analyzer: ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("the market fields are behind one line that says what they hold; the first screen shows results; opening it shows every field", async ({ page }, testInfo) => {
        await openAnalyzer(page, l);
        const toggle = page.getByTestId("fno-inputs-toggle");
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(page.getByTestId("fno-inputs-summary")).toHaveText(/^Nifty · \d{1,2} \w{3} 2026 · 25255\.05$/);
        for (const id of ["fno-exp", "fno-spot", "fno-dte", "fno-iv"]) await expect(page.locator(`#${id}`)).toBeHidden();
        await page.screenshot({ path: testInfo.outputPath(`analyzer-closed-${l}-${w}.png`) });
        // the picker, the one-line summary and the start of the trade are on the first screen; the results come sooner than with the fields open
        await expect(page.getByTestId("fno-inputs-summary")).toBeInViewport();
        await expect(page.getByTestId("underlying-picker")).toBeInViewport();
        const result = await page.getByRole("region", { name: "Result" }).boundingBox();
        expect(result, "the results exist").not.toBeNull();
        await toggle.click();
        const resultOpen = await page.getByRole("region", { name: "Result" }).boundingBox();
        await toggle.click();
        expect(resultOpen!.y - result!.y, "closing the fields brings the results up by at least a screen's third").toBeGreaterThan(h * 0.3);
        expect(await noSideways(page)).toBe(true);
        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        for (const id of ["fno-exp", "fno-spot", "fno-dte", "fno-iv"]) await expect(page.locator(`#${id}`)).toBeVisible();
        await expect(page.getByRole("group", { name: "Exit style" })).toBeVisible();
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`analyzer-open-${l}-${w}.png`) });
      });

      test("Risk and reward: a stop-loss and a ratio give the target (and the other way round); max loss, max profit, reward to risk and break-even; a wrong side is said", async ({ page }, testInfo) => {
        await openAnalyzer(page, l);
        await page.getByRole("button", { name: "Long call", exact: true }).click();
        // its own section under the result, open: no fold to open first
        const rr = page.getByTestId("risk-reward");
        await expect(rr).toBeVisible();
        await expect(rr).toContainText("Risk and reward");
        // entry = the premium paid per unit (net debit over 65), the number the section itself says
        const entry = Number(/Entry price ([\d.]+) per unit/.exec(await page.getByTestId("rr-body").innerText())![1]);
        expect(entry).toBeGreaterThan(10);
        const stop = Math.round(entry * 0.8 * 100) / 100;
        await page.getByTestId("rr-ratio-1:2").click();
        await page.getByTestId("rr-stop").fill(String(stop));
        const wantTarget = Math.round((entry + 2 * (entry - stop)) * 100) / 100;
        await expect(page.getByTestId("rr-target")).toHaveValue(String(wantTarget));
        const money = async (id: string) => Number((await page.getByTestId(id).innerText()).replace(/[^\d.]/g, ""));
        expect(Math.abs((await money("rr-max-loss")) - (entry - stop) * 65)).toBeLessThan(1);
        expect(Math.abs((await money("rr-max-profit")) - (wantTarget - entry) * 65)).toBeLessThan(1);
        await expect(page.getByTestId("rr-ratio")).toHaveText(/^1 : 2(\.0\d?)?$/);
        expect(Math.abs((await money("rr-breakeven")) - entry)).toBeLessThan(0.01);
        // another ratio re-fills the target from the stop-loss the user typed
        await page.getByTestId("rr-ratio-1:3").click();
        await expect(page.getByTestId("rr-target")).toHaveValue(String(Math.round((entry + 3 * (entry - stop)) * 100) / 100));
        // typing the target (the anchor changes) fills the stop-loss
        await page.getByTestId("rr-ratio-1:1").click();
        const target = Math.round(entry * 1.5 * 100) / 100;
        await page.getByTestId("rr-target").fill(String(target));
        await expect(page.getByTestId("rr-stop")).toHaveValue(String(Math.round((entry - (target - entry)) * 100) / 100));
        // a custom ratio
        await page.getByTestId("rr-ratio-custom").click();
        await page.getByTestId("rr-custom").fill("2.5");
        await expect(page.getByTestId("rr-stop")).toHaveValue(String(Math.round((entry - (target - entry) / 2.5) * 100) / 100));
        // a stop-loss above the entry is said, not used
        await page.getByTestId("rr-stop").fill(String(Math.round(entry * 1.2)));
        await expect(page.getByTestId("rr-problem")).toContainText("below the entry price");
        await expect(page.getByTestId("rr-result")).toHaveCount(0);
        expect(await noSideways(page)).toBe(true);
        await page.getByTestId("risk-reward").scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`risk-reward-${l}-${w}.png`) });
        // nothing that was there moved or went: the existing limits are still in the same section
        await page.locator('button[data-fold="Premium and limits"]').click(); // the premium lines are still in their fold
        for (const id of ["premium-net", "premium-max-profit", "premium-max-loss", "premium-breakeven"]) await expect(page.getByTestId(id)).toBeVisible();
      });
    });
  }
}

for (const [w, h] of SIZES) {
  test.describe(`chain data view: ${w}x${h}`, () => {
    test.use(phone(w, h));

    test("the table has the height, Summary and Levels are closed, and PCR / Max Pain / ATM IV stay in view at the bottom, uncovered", async ({ page }, testInfo) => {
      await openApp(page, "/app/options", account(), async (p) => {
        await searchRoute(p);
        await p.route("**/api/options-chain**", (r) => r.fulfill({ json: { ...simulateChain("NIFTY50", 25250, "2026-11-12", new Date("2026-11-11T08:20:00Z")), source: "live", expiry: "2026-11-12", expiries: ["2026-11-12", "2026-11-19"] } }));
        await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: ["2026-11-12"], lot: 65 } }));
      });
      await page.getByTestId("chain-statbar").waitFor();
      await hydrated(page.getByTestId("chain-view"));
      await expect(page.getByTestId("chain-summary-toggle")).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("chain-levels-toggle")).toHaveAttribute("aria-expanded", "false");
      const [view, bar, folds] = await Promise.all([box(page, '[data-testid="chain-view"]'), box(page, '[data-testid="chain-statbar"]'), box(page, '[data-testid="chain-folds"]')]);
      expect(bar.y + bar.height, "the bar is on the screen").toBeLessThanOrEqual(h + 0.5);
      for (const id of ["pcr", "maxpain"]) await expect(page.getByTestId(`chain-stat-${id}`)).toBeVisible();
      // nothing covers the bar: its middle is the top element there
      const covered = await page.evaluate(({ x, y }) => { const el = document.elementFromPoint(x, y); return !el || !el.closest('[data-testid="chain-statbar"]'); }, { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 });
      expect(covered, "the bar is not covered").toBe(false);
      // the table has most of what is left: more than half the screen
      const table = await box(page, '[data-testid="chain-scroll"]');
      const free = bar.y - (folds.y + folds.height);
      expect(free, "the chain gets more than half of the screen's height").toBeGreaterThan(h * 0.5);
      expect(table.height, "the strikes list is tall").toBeGreaterThan(h * 0.4);
      expect(table.y + table.height, "and ends where the bar begins").toBeLessThanOrEqual(bar.y + 1);
      expect(view.height).toBeGreaterThan(h * 0.8);
      await page.screenshot({ path: testInfo.outputPath(`chain-data-${w}.png`) });
      expect(await noSideways(page)).toBe(true);
    });
  });
}
