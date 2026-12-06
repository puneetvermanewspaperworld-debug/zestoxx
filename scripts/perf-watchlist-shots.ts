/**
 * Phone screenshots of the starter Watchlist while its feeds are still on their way, and once they have answered (the market and the server are mocked as
 * in e2e/watchlist-speed.spec.ts). Run by hand against a running `next start`:
 *
 *   npx next start -p 3400
 *   BASE=http://localhost:3400 OUT=docs/perf-fixes npx tsx --tsconfig tsconfig.json scripts/perf-watchlist-shots.ts
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import { account, openApp } from "../e2e/action-helpers";
import { STARTER_WATCHLIST } from "../lib/watchlists";

const BASE = process.env.BASE ?? "http://localhost:3400";
const OUT = process.env.OUT ?? "docs/perf-fixes";

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome" });
  for (const withSaved of [false, true]) {
    const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 600 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await ctx.addInitScript("window.__name = (f) => f;");
    if (withSaved) {
      const at = Date.parse("2026-11-10T10:00:00Z");
      const saved = { NIFTY50: { price: 25100, changePct: 0.3, at }, BANKNIFTY: { price: 55700, changePct: 0.1, at }, BTC: { price: 90800, changePct: -0.4, at }, "IDX INDIA VIX": { price: 14.1, changePct: -1, at } };
      await ctx.addInitScript(([k, v]) => window.localStorage.setItem(k, v), ["zx.last-quotes.v1", JSON.stringify(saved)] as const);
    }
    const page = await ctx.newPage();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    await openApp(page, "/app/watchlist", account({ watchlist: [...STARTER_WATCHLIST] }), async (p) => {
      await p.route("**/api/market-data?asset=equity", async (r) => {
        await gate;
        await r.fulfill({ json: { NIFTY50: { price: 25250, prevClose: 25200 }, BANKNIFTY: { price: 56000, prevClose: 55800 }, SENSEX: { price: 82000, prevClose: 81500 }, "IDX INDIA VIX": { price: 13.42, prevClose: 13.72 } } });
      });
      await p.route("**/api/market-data?asset=crypto", async (r) => {
        await gate;
        await r.fulfill({ json: { BTC: { price: 91500, prevClose: 90500 } } });
      });
    });
    const name = withSaved ? "returning-visitor" : "new-visitor";
    await page.getByTestId("wl-rows").screenshot({ path: `${OUT}/${name}-1-feeds-on-their-way-390.png`, animations: "disabled" });
    release();
    await page.waitForTimeout(900);
    await page.getByTestId("wl-rows").screenshot({ path: `${OUT}/${name}-2-prices-in-390.png`, animations: "disabled" });
    await ctx.close();
  }
  await browser.close();
}
void main();
