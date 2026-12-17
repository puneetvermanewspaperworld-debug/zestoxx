/**
 * Screenshots of the phone pages after the density work (the index strip, Portfolio and Account), at 360 and 390px wide, in the light, dark and
 * colour-blind looks. Run by hand against a running `next start`:
 *
 *   npx next start -p 3400
 *   BASE=http://localhost:3400 OUT=docs/ui-density-v2/after npx tsx --tsconfig tsconfig.json scripts/ui-density-v2-shots.ts
 *
 * The market and the server are mocked as in the e2e tests (Nifty 50 25,250 up 0.20%, Bank Nifty 54,000 down 0.25%).
 */
import { chromium, type BrowserContext } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { mockMarket } from "../e2e/chart-helpers";

const BASE = process.env.BASE ?? "http://localhost:3400";
const OUT = process.env.OUT ?? "docs/ui-density-v2/after";
fs.mkdirSync(OUT, { recursive: true });

const portfolio = {
  watchlist: ["RELIANCE", "TCS", "NIFTY50", "BANKNIFTY"],
  cash: 842_310.5,
  holdings: { RELIANCE: { qty: 10, avgPrice: 1400 }, TCS: { qty: 4, avgPrice: 4050 } },
  orderLog: [],
  openOrders: [],
  alerts: [],
};
const LOOKS = { light: { mode: "light" }, dark: { mode: "dark" }, "colour-blind": { mode: "light", cb: true } } as const;
const PAGES = [
  ["watchlist", "/app/watchlist"],
  ["portfolio", "/app/portfolio"],
  ["account", "/app/account"],
  ["orders", "/app/orders"],
  ["explore", "/app/explore"],
] as const;

async function shoot(ctx: BrowserContext, w: number, look: keyof typeof LOOKS, name: string, p: string, panel: boolean, closed: boolean) {
  const page = await ctx.newPage();
  await mockMarket(page);
  await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: portfolio })));
  await page.route("**/api/market-data?asset=equity", (r) => r.fulfill({ json: { RELIANCE: { price: 1500, prevClose: 1490 }, TCS: { price: 4200, prevClose: 4100 }, NIFTY50: { price: 25250, prevClose: 25200 }, BANKNIFTY: { price: 54000, prevClose: 54135 } } }));
  await page.route("**/api/quotes**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  await page.route("**/api/watchlist?symbols=**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  await page.route("**/api/watchlist-search**", (r) => r.fulfill({ json: { results: [{ symbol: "SBIN", name: "State Bank of India", kind: "equity", fno: true }, { symbol: "IDX NIFTY IT", name: "Nifty IT", kind: "index", fno: false }] } }));
  await page.route("**/api/symbol-detail**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  await page.addInitScript((prefs) => localStorage.setItem("zestoxx:theme:v1", JSON.stringify(prefs)), LOOKS[look]);
  await page.goto(BASE + p, { waitUntil: "domcontentloaded" });
  await page.getByTestId("app-content").waitFor({ timeout: 30_000 });
  if (closed) await page.clock.setSystemTime(new Date("2026-11-11T21:00:00+05:30"));
  await page.waitForTimeout(2500);
  const x = page.getByTestId("guest-notice-dismiss");
  if (await x.isVisible().catch(() => false)) await x.dispatchEvent("click");
  if (panel) {
    await page.getByTestId("index-strip-toggle").click();
    await page.getByTestId("strip-search-input").fill("sb");
    await page.waitForTimeout(600);
  }
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, `${name}-${look}-${w}.png`) });
  await page.close();
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const w of [360, 390]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    for (const look of Object.keys(LOOKS) as (keyof typeof LOOKS)[]) {
      for (const [name, p] of PAGES) await shoot(ctx, w, look, name, p, false, false);
      await shoot(ctx, w, look, "strip-panel", "/app/watchlist", true, false);
      await shoot(ctx, w, look, "strip-closed", "/app/watchlist", false, true);
    }
    await ctx.close();
  }
  await browser.close();
}
main();
