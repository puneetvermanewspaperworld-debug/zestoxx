import { test, expect, type Page } from "@playwright/test";
import { gotoHydrated, hydrated } from "./hydrate";

/**
 * The guest-account screens: the cookie notice, and "Reset my paper account". The database and the cookie itself are covered by
 * lib/guest.test.ts (two cookies never see each other's data, through every route that touches user data); here the API is mocked.
 */
test.use({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });

async function mock(page: Page, opts: { resetStatus?: number } = {}) {
  const seen: string[] = [];
  await page.route("**/api/portfolio", (r) => {
    seen.push(r.request().method());
    return r.fulfill({ json: r.request().method() === "GET" ? null : { ok: true } });
  });
  await page.route("**/api/account/reset", (r) => {
    seen.push("RESET");
    return r.fulfill({ status: opts.resetStatus ?? 200, json: opts.resetStatus && opts.resetStatus >= 400 ? { error: "reset failed" } : { ok: true } });
  });
  await page.route("**/api/market-data**", (r) => r.fulfill({ json: {} }));
  return seen;
}

test("a short notice says the app uses a cookie to keep a guest's paper account; it can be dismissed and stays dismissed", async ({ page }) => {
  await mock(page);
  await gotoHydrated(page, "/app/dashboard");
  const notice = page.getByTestId("guest-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("cookie");
  await expect(notice).toContainText("paper account");
  // one line, with a small close button that has a 44 px hit area
  expect((await notice.boundingBox())!.height).toBeLessThanOrEqual(40);
  const hit = await page.getByTestId("guest-notice-dismiss").evaluate((el) => {
    const r = el.getBoundingClientRect();
    const ps = getComputedStyle(el, "::after");
    return { w: Math.max(r.width, parseFloat(ps.width) || 0), h: Math.max(r.height, parseFloat(ps.height) || 0) };
  });
  expect(hit.w).toBeGreaterThanOrEqual(43.5);
  expect(hit.h).toBeGreaterThanOrEqual(43.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await hydrated(page.getByTestId("guest-notice-dismiss"));
  await page.getByTestId("guest-notice-dismiss").click();
  await expect(notice).toHaveCount(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByTestId("app-content").waitFor();
  await page.waitForTimeout(500);
  await expect(page.getByTestId("guest-notice")).toHaveCount(0);
});

test("the Account page says the account is a guest one on this device, and has Reset my paper account (under Virtual funds), which asks first", async ({ page }) => {
  const seen = await mock(page);
  await gotoHydrated(page, "/app/account"); // on a phone the reset is under Account
  const card = page.getByTestId("acct-guest");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Guest paper account on this device");
  await expect(card).toContainText("cookie on this device");
  await expect(page.getByTestId("acct-group-funds").getByTestId("account-panel")).toBeVisible();
  const reset = page.getByTestId("reset-account");
  await expect(reset).toHaveText("Reset my paper account");
  expect((await reset.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await hydrated(reset);
  await reset.click();
  await expect(page.getByTestId("reset-account-question")).toContainText("clears your balance, holdings, orders, alerts, SIPs and watchlists");
  for (const id of ["reset-account-confirm", "reset-account-cancel"]) expect((await page.getByTestId(id).boundingBox())!.height, id).toBeGreaterThanOrEqual(43.5);
  // cancel: nothing was sent
  await page.getByTestId("reset-account-cancel").click();
  await expect(page.getByTestId("reset-account-question")).toHaveCount(0);
  expect(seen).not.toContain("RESET");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("confirming the reset asks the server once and reloads the page; nothing is saved over it in between", async ({ page }) => {
  const seen = await mock(page);
  await gotoHydrated(page, "/app/account"); // on a phone the reset is under Account
  await hydrated(page.getByTestId("reset-account"));
  await page.getByTestId("reset-account").click();
  const reload = page.waitForNavigation({ waitUntil: "domcontentloaded" });
  const puts = seen.filter((s) => s === "PUT").length;
  await page.getByTestId("reset-account-confirm").click();
  await reload;
  expect(seen.filter((s) => s === "RESET").length).toBe(1);
  expect(seen.filter((s) => s === "PUT").length).toBe(puts); // no autosave between the reset and the reload
  // after the reload the page is the fresh account
  await expect(page.getByTestId("account-panel")).toBeVisible();
});

test("if the server cannot reset the account the page says so and stays as it was", async ({ page }) => {
  await mock(page, { resetStatus: 500 });
  await gotoHydrated(page, "/app/account"); // on a phone the reset is under Account
  await hydrated(page.getByTestId("reset-account"));
  await page.getByTestId("reset-account").click();
  await page.getByTestId("reset-account-confirm").click();
  await expect(page.getByTestId("reset-account-error")).toBeVisible();
  await expect(page.getByTestId("reset-account-confirm")).toBeEnabled();
});
