import { test, expect } from "@playwright/test";
import { openApp, phone } from "./action-helpers";
import { gotoHydrated } from "./hydrate";
import { DRAFT_LINE, FOOTER_LEGAL, LEGAL_PAGES } from "../lib/legal-pages";

/**
 * The legal pages (Terms, Privacy, Risk disclosure, Data sources): drafts for a lawyer, in plain words, readable on a phone at 360 and 390 px, with the draft line
 * at the very top of each, and linked from the landing footer and from Account.
 */
const SIZES = [
  [360, 780],
  [390, 844],
] as const;

for (const [w, h] of SIZES) {
  test.describe(`${w}x${h}`, () => {
    test.use(phone(w, h));

    for (const p of LEGAL_PAGES) {
      test(`${p.href}: the draft line is the first thing on the page, the text fits the screen, and the other legal pages are linked`, async ({ page }) => {
        const res = await gotoHydrated(page, p.href, { root: "legal-draft" }); // a legal page has no app shell: its draft line is the root to wait for
        expect(res?.status()).toBe(200);
        const draft = page.getByTestId("legal-draft");
        await expect(draft).toHaveText(DRAFT_LINE);
        const box = (await draft.boundingBox())!;
        expect(box.y, "at the very top").toBeLessThan(2);
        expect(box.width, "across the whole width").toBeGreaterThanOrEqual(w - 1);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll").toBe(true);
        // text a person can read: 14 px or more for the body (the "Last changed" line and the nav label are small print)
        const sizes = await page.evaluate(() =>
          [...document.querySelectorAll("main p, main li")].filter((el) => !el.closest("nav") && !(el.textContent ?? "").startsWith("Last changed")).map((el) => parseFloat(getComputedStyle(el).fontSize))
        );
        expect(sizes.length).toBeGreaterThan(3);
        expect(Math.min(...sizes)).toBeGreaterThanOrEqual(14);
        // every other legal page is linked at the end, and the current one is not a link
        const nav = page.getByTestId("legal-nav");
        for (const other of LEGAL_PAGES) {
          if (other.href === p.href) await expect(nav.getByText(other.title)).toHaveAttribute("aria-current", "page");
          else await expect(nav.getByRole("link", { name: other.title })).toHaveAttribute("href", other.href);
        }
        // the links are big enough to tap
        for (const a of await nav.getByRole("link").all()) expect((await a.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
      });
    }

    test("the Data sources page lists Upstox, NSE, CoinGecko and TradingView Lightweight Charts, with the chart library's notice and link", async ({ page }) => {
      await gotoHydrated(page, "/data-sources", { root: "legal-draft" });
      for (const name of ["Upstox", "NSE", "CoinGecko", "TradingView Lightweight Charts"]) await expect(page.getByRole("heading", { name })).toBeVisible();
      await expect(page.getByTestId("tv-notice")).toContainText("TradingView Lightweight Charts™ Copyright (c) 2025 TradingView, Inc.");
      await expect(page.getByRole("link", { name: "Charts by TradingView Lightweight Charts" })).toHaveAttribute("href", "https://www.tradingview.com/");
      await expect(page.getByText("AMFI")).toHaveCount(0);
    });

    test("the landing page footer links to each legal page, and a link opens it", async ({ page }) => {
      await gotoHydrated(page, "/", { root: "landing-legal" }); // the landing page has no app shell: its footer legal links are the root to wait for
      const nav = page.getByTestId("landing-legal");
      await nav.scrollIntoViewIfNeeded();
      for (const l of FOOTER_LEGAL) await expect(nav.getByRole("link", { name: l.title })).toHaveAttribute("href", l.href);
      await nav.getByRole("link", { name: "Terms" }).click();
      await expect(page).toHaveURL(/\/terms$/);
      await expect(page.getByTestId("legal-draft")).toHaveText(DRAFT_LINE);
    });

    test("Account links to each legal page, and a link opens it", async ({ page }) => {
      await openApp(page, "/app/account");
      const box = page.getByTestId("acct-group-others"); // Account → Others
      await box.scrollIntoViewIfNeeded();
      for (const l of LEGAL_PAGES) await expect(box.getByRole("link", { name: l.title })).toHaveAttribute("href", l.href);
      await box.getByRole("link", { name: "Privacy" }).click();
      await expect(page).toHaveURL(/\/privacy$/);
      await expect(page.getByTestId("legal-draft")).toHaveText(DRAFT_LINE);
    });
  });
}
