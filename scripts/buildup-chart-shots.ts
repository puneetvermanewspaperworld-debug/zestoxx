/**
 * Phone screenshots of the Buildup page's chart for a few time windows, on the made-up data in e2e/buildup-fixtures.ts (the market and the server are
 * mocked as in the e2e tests). Run by hand against a running `next start`:
 *
 *   npx next start -p 3400
 *   BASE=http://localhost:3400 OUT=docs/buildup-chart-v2/before npx tsx --tsconfig tsconfig.json scripts/buildup-chart-shots.ts
 *
 * One image per window and look: the chart, its overview and the strike table below it, at 390 px, light and dark.
 */
import { chromium, type Page } from "@playwright/test";
import fs from "node:fs";
import { account, openApp } from "../e2e/action-helpers";
import { chainFor, lookOf, windowFor } from "../e2e/buildup-fixtures";

const BASE = process.env.BASE ?? "http://localhost:3400";
const OUT = process.env.OUT ?? "docs/buildup-chart-v2/out";
const VW = Number(process.env.VW ?? 390);
const VH = Number(process.env.VH ?? 2300); // tall, so the whole page is in one picture

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome" });
  for (const look of ["light", "dark"] as const) {
    const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: VW, height: VH }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    if (look === "light") {
      const { DEFAULT_PREFS, THEME_KEY, serialize } = await import("../lib/theme/prefs");
      await ctx.addInitScript(([k, v]) => { if (window.localStorage.getItem(k) === null) window.localStorage.setItem(k, v); }, [THEME_KEY, serialize({ ...DEFAULT_PREFS, mode: "light", chart: null })] as const);
    }
    await ctx.addInitScript("window.__name = (f) => f;"); // tsx wraps functions with a helper the page does not have
    const page: Page = await ctx.newPage();
    await openApp(page, "/app/buildup", account(), async (p) => {
      await p.route("**/api/options-chain**", (r) => r.fulfill({ json: chainFor() }));
      await p.route("**/api/buildup-window**", (r) => {
        const w = lookOf(r.request().url());
        return r.fulfill({ json: windowFor(w.look, w.from, w.to) });
      });
    });
    const shoot = async (name: string) => {
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${OUT}/${name}-${look}-${VW}.png`, animations: "disabled" });
      await page.getByTestId("oi-chart").screenshot({ path: `${OUT}/${name}-chart-${look}-${VW}.png`, animations: "disabled" });
    };
    await page.getByRole("button", { name: "Since prev close" }).click();
    await shoot("1-since-prev-close");
    await page.getByRole("button", { name: "30m", exact: true }).click();
    await shoot("2-last-30m");
    await page.getByRole("button", { name: "Custom" }).click();
    await shoot("3-custom");
    await ctx.close();
  }
  await browser.close();
}
void main();
