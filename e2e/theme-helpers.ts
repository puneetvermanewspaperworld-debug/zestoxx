import { expect, type Page } from "@playwright/test";
import { bsm } from "../lib/fno/pricing";
import { simulateChain, type OptionChain } from "../lib/options";
import { DEFAULT_PREFS, THEME_KEY, serialize, type ThemePrefs } from "../lib/theme/prefs";
import { account, openApp, openSheet } from "./action-helpers";
import { gotoHydrated, hydrated } from "./hydrate";
import { candlesFor, dailyScenario } from "./technicals-fixtures";

/** Start a page with a theme already chosen, as if it had been picked on an earlier visit (set before any page script runs). */
export async function withTheme(page: Page, prefs: Partial<ThemePrefs>): Promise<void> {
  const raw = serialize({ ...DEFAULT_PREFS, ...prefs });
  await page.addInitScript(([k, v]) => window.localStorage.setItem(k, v), [THEME_KEY, raw] as const);
}

export const EXPIRIES = ["2026-11-12", "2026-11-19", "2026-11-26"];
const chain = (): OptionChain => ({ ...simulateChain("NIFTY50", 25250, EXPIRIES[0], new Date("2026-11-11T08:20:00Z")), source: "live" as const, expiry: EXPIRIES[0], expiries: EXPIRIES }) as OptionChain;

function fnoSnapshot() {
  const spot = 25255.05;
  const now = "2026-11-11T13:50:12+05:30";
  const T = 5.9 / 365;
  const leg = (type: "CE" | "PE", k: number) => {
    const p = bsm(type, spot, k, T, 0.16, 0.065, 0.013).price;
    return { ltp: p, bid: p - 0.5, ask: p + 0.5, oi: 1000, iv: 16, delta: null, gamma: null, theta: null, vega: null, lastTrade: now };
  };
  const rows = [];
  for (let k = 24500; k <= 26000; k += 50) rows.push({ strike: k, ce: leg("CE", k), pe: leg("PE", k) });
  return { asOf: now, feedAsOf: now, source: "live", underlying: "NIFTY", expiry: "2026-11-17", expiries: ["2026-11-17", "2026-11-24", "2026-12-29"], spot, vix: 16, vixPrevClose: 15.5, vixPercentile: 50, atmIv: 16, lot: 65, step: 50, pcr: 1, chain: rows, indexPE: null };
}

/** Alerts of this device, one in each state, and the record of a price alert of the account that fired, put in storage before the page loads (the list of them is a screen too). */
const ALERT_SEED = JSON.stringify([
  { id: "acct-9", symbol: "INFY", createdAt: 4, status: "triggered", seen: true, via: "account", spec: { kind: "level", side: "below", level: 1400 }, fired: { at: Date.UTC(2026, 10, 11, 9, 5), price: 1395.5, text: "Your alert fired: INFY is below ₹1,400.00, at ₹1,395.50." } },
  { id: "w1", symbol: "RELIANCE", createdAt: 1, status: "active", seen: true, spec: { kind: "level", side: "above", level: 1600 } },
  { id: "p1", symbol: "TCS", createdAt: 2, status: "paused", seen: true, spec: { kind: "sma", pair: "50-200", side: "below", frame: "15m", armedT: null } },
  { id: "t1", symbol: "RELIANCE", createdAt: 3, status: "triggered", seen: true, spec: { kind: "breakout", dir: "up", frame: "1D", armedT: 1 }, fired: { at: Date.UTC(2026, 10, 11, 8, 30), price: 1040, text: "Your alert fired: on RELIANCE, a bar closed above the prior 20-bar high (₹1,024.00) on the 11 Nov 2026 bar (close ₹1,040.00).", barT: 2 } },
]);

/** Screens a test or a screenshot run visits, each opened on the data the app's own tests use, so what is seen is the same everywhere. */
export interface Screen {
  id: string;
  name: string;
  open(page: Page): Promise<void>;
}

const holdings = { RELIANCE: { qty: 10, avgPrice: 1400 }, TCS: { qty: 4, avgPrice: 4300 } };
const orderLog = [
  { id: "t1", symbol: "RELIANCE", side: "buy", qty: 10, price: 1400, mode: "market", time: "10:05:00 am", orderType: "MARKET", status: "filled", date: "2026-11-11" },
  { id: "t2", symbol: "TCS", side: "buy", qty: 4, price: 4300, mode: "market", time: "10:30:00 am", orderType: "MARKET", status: "filled", date: "2026-11-11" },
];

export const SCREENS: Screen[] = [
  { id: "watchlist", name: "Watchlist", open: async (page) => void (await openApp(page, "/app/watchlist", account({ holdings, orderLog }))) },
  {
    id: "row-sheet",
    name: "Row sheet",
    open: async (page) => {
      await openApp(page, "/app/watchlist", account({ holdings, orderLog }));
      await openSheet(page, "RELIANCE");
      await page.waitForTimeout(400);
    },
  },
  {
    id: "option-chain",
    name: "Option chain",
    open: async (page) => {
      await openApp(page, "/app/options", account(), async (p) => {
        await p.route("**/api/options-chain**", (r) => r.fulfill({ json: chain() }));
        await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: EXPIRIES, lot: 65 } }));
        await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
        await p.route("**/api/watchlist-search**", (r) => r.fulfill({ json: { results: [] } }));
      });
      await page.getByTestId("chain-spot-row").waitFor();
      await page.waitForTimeout(500);
    },
  },
  {
    id: "fno-analyzer",
    name: "F&O analyzer",
    open: async (page) => {
      await page.route("**/api/fno/snapshot**", (r) => r.fulfill({ json: fnoSnapshot() }));
      await page.clock.install({ time: new Date("2026-11-11T13:50:00+05:30") });
      await gotoHydrated(page, "/app/fno");
      await page.waitForSelector('[data-testid="priced-at"]', { timeout: 30_000 });
      await hydrated(page.getByTestId("app-content"));
      const x = page.getByTestId("guest-notice-dismiss");
      if (await x.isVisible()) await x.dispatchEvent("click");
      await page.getByRole("button", { name: "Iron condor", exact: true }).click();
      await page.waitForTimeout(700);
    },
  },
  { id: "portfolio", name: "Portfolio", open: async (page) => void (await openApp(page, "/app/portfolio", account({ holdings, orderLog }))) },
  { id: "account", name: "Account", open: async (page) => void (await openApp(page, "/app/account", account({ holdings, orderLog }))) },
  {
    id: "technicals-home",
    name: "Technicals home",
    open: async (page) => {
      await page.addInitScript(() => window.localStorage.setItem("zestoxx:technicals-recent:v1", JSON.stringify([{ symbol: "RELIANCE", name: "Reliance Industries Ltd" }])));
      await openApp(page, "/app/technicals", account());
      await page.getByTestId("th-recent-RELIANCE").waitFor();
    },
  },
  {
    id: "technicals-search",
    name: "Technicals search matches",
    open: async (page) => {
      await openApp(page, "/app/technicals", account(), async (p) => {
        await p.route("**/api/watchlist-search**", (r) =>
          r.fulfill({ json: { results: [{ symbol: "NIFTYBEES", name: "Nippon India ETF Nifty 50 BeES", kind: "etf", fno: false }, { symbol: "IDX NIFTY BANK", name: "Nifty Bank", kind: "index", fno: true }, { symbol: "TCS", name: "Tata Consultancy Services Ltd", kind: "equity", fno: true }], more: false } })
        );
      });
      await page.getByTestId("tech-search-input").fill("nifty");
      await page.getByTestId("tech-search-results").waitFor();
    },
  },
  {
    id: "my-alerts",
    name: "My alerts",
    open: async (page) => {
      await page.addInitScript((v) => window.localStorage.setItem("zestoxx:alerts:v1", v), ALERT_SEED);
      // both kinds: a price alert saved with the account, and the alerts of this device
      await openApp(page, "/app/my-alerts", account({ alerts: [{ id: "a1", symbol: "RELIANCE", condition: "above", target: 1600, createdAt: "10:00:00 am" }] }));
      await page.locator('[data-testid^="my-alert-"][data-status]').first().waitFor();
    },
  },
  {
    id: "alert-setup",
    name: "Alert setup sheet",
    open: async (page) => {
      await openApp(page, "/app/watchlist", account());
      await openSheet(page, "RELIANCE");
      await page.getByTestId("sheet-alert").click();
      await page.getByTestId("alert-setup").waitFor();
      await page.getByTestId("alert-opt-move").click();
      await page.waitForTimeout(300);
    },
  },
  {
    id: "alert-setup-account",
    name: "Alert setup sheet, a price level saved to the account",
    open: async (page) => {
      await openApp(page, "/app/watchlist", account());
      await openSheet(page, "RELIANCE");
      await page.getByTestId("sheet-alert").click();
      await page.getByTestId("alert-setup").waitFor();
      await page.waitForTimeout(300);
    },
  },
];

// the Levels row of the option chain, opened: the highest call and put open interest, the note, and the tag that says where the numbers come from
SCREENS.push({
  id: "option-levels",
  name: "Option chain, Levels opened",
  open: async (page) => {
    await SCREENS.find((s) => s.id === "option-chain")!.open(page);
    await page.getByTestId("chain-levels-toggle").click();
    await page.getByTestId("chain-levels").waitFor();
    await page.waitForTimeout(300);
  },
});

/**
 * Account on a phone keeps Appearance in a collapsed row (it opens on tap, and is collapsed again after every load). Open it, if it is not open: the page may
 * not have hydrated when this is first called, so the tap is repeated until the settings are there. A screen that shows them already (a wide one) is left alone.
 */
export async function openLook(page: Page): Promise<void> {
  const row = page.getByTestId("acct-appearance");
  await expect(async () => {
    if ((await row.count()) > 0 && (await row.getAttribute("aria-expanded")) !== "true") await row.click();
    await expect(page.getByTestId("appearance")).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 20_000 });
}

export async function setMode(page: Page, mode: "light" | "dark" | "device"): Promise<void> {
  await page.getByTestId(`mode-${mode}`).click();
  await expect(page.getByTestId(`mode-${mode}`)).toHaveAttribute("aria-checked", "true");
}

/** The colour of an element as red, green, blue (any CSS colour syntax, including oklch and color-mix, is read through a canvas). */
export async function rgbOf(page: Page, selector: string, prop: "color" | "backgroundColor" = "color"): Promise<string> {
  return page.locator(selector).first().evaluate((el, p) => {
    const raw = getComputedStyle(el)[p as "color"];
    const c = document.createElement("canvas").getContext("2d")!;
    c.fillStyle = "#000";
    c.fillStyle = raw;
    c.fillRect(0, 0, 1, 1);
    const d = c.getImageData(0, 0, 1, 1).data;
    return `${d[0]},${d[1]},${d[2]}`;
  }, prop);
}

// The Technicals page with its chart drawn (the candles are mocked): the legend, the chips and the notes around the canvas are read like any other screen.
SCREENS.push({
  id: "technicals-chart",
  name: "Technicals page with the chart",
  open: async (page) => {
    const rows = dailyScenario("2026-11-11");
    await openApp(page, "/app/technicals/RELIANCE", undefined, (q) => candlesFor(q, () => rows));
    await page.getByTestId("tech-chart").waitFor();
    await page.waitForTimeout(800);
  },
});
