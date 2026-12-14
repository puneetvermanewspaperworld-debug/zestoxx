import { test, expect, type Page } from "@playwright/test";
import { account, openApp, openSheet, phone } from "./action-helpers";
import { gotoHydrated } from "./hydrate";
import { rgbOf, withTheme } from "./theme-helpers";
import type { ThemePrefs } from "../lib/theme/prefs";

/**
 * "Couldn't save your changes": when saving the account fails the app keeps working from memory, so it says so, once per run of failed saves, in the
 * page (never over the tab bar or a control), and takes the words back when a save works again. Device-only things are not touched. The server is
 * mocked: a PUT to /api/portfolio answers whatever `mode.put` says.
 */
const KEY = "zestoxx:alerts:v1";
const FAILED = "Couldn't save your changes. They may be lost if you refresh.";
const UNAVAILABLE = "Saving isn't available here, so your changes will be lost if you refresh.";

type Put = "ok" | "error" | "offline" | "unavailable";

/**
 * The app on a phone with a five-symbol watchlist. Saves work until a test says otherwise (`mode.put`): the app also saves once when it has loaded
 * the account (it writes back what it read), so the page must be opened with saves working, and the count of attempts starts from zero after that.
 */
async function open(page: Page, path = "/app/watchlist") {
  const mode: { put: Put } = { put: "ok" };
  const attempts = { n: 0 };
  const mocked = await openApp(page, path, account({ watchlist: ["RELIANCE", "TCS", "NIFTY50", "BANKNIFTY", "BTC"] }), async (p) => {
    await p.route("**/api/portfolio", (r) => {
      if (r.request().method() !== "PUT") return r.fallback();
      attempts.n++;
      if (mode.put === "ok") return r.fallback(); // the plain success answer from openApp, which also records the body
      if (mode.put === "offline") return r.abort("failed");
      if (mode.put === "unavailable") return r.fulfill({ status: 503, headers: { "x-guest-storage": "unavailable" }, json: { error: "saving is not available on this deployment" } });
      return r.fulfill({ status: 500, json: { error: "save failed" } });
    });
  });
  await page.waitForTimeout(1200);
  attempts.n = 0;
  return { ...mocked, mode, attempts };
}

/** one change to the account (a symbol removed from the watchlist), which the app saves 0.6 s later */
async function remove(page: Page, symbol: string) {
  if (!(await page.getByTestId(`wl-remove-${symbol}`).isVisible())) await page.getByTestId("wl-edit").click();
  await page.getByTestId(`wl-remove-${symbol}`).click();
}

const notice = (page: Page) => page.getByTestId("save-notice");

for (const width of [360, 390]) {
  test.describe(`phone, ${width}`, () => {
    test.use(phone(width, 780));

    test("a failed save shows the notice, once, in plain words, however many saves fail after it", async ({ page }) => {
      const { mode, attempts } = await open(page);
      await expect(notice(page)).toHaveCount(0);
      mode.put = "error";
      await remove(page, "TCS");
      await expect(notice(page)).toBeVisible();
      await expect(page.getByTestId("save-notice-text")).toHaveText(FAILED);
      await remove(page, "NIFTY50");
      await expect.poll(() => attempts.n).toBeGreaterThanOrEqual(2);
      await expect(notice(page)).toHaveCount(1);
      // no technical text on the page: no status code, no "error", no "500"
      const text = await notice(page).innerText();
      expect(text).not.toMatch(/error|\b[45]\d\d\b|exception|prisma|database/i);
      // the app itself carries on from memory: the symbols are gone from the screen
      await expect(page.getByTestId("wl-row-TCS")).toHaveCount(0);
      await expect(page.getByTestId("wl-row-NIFTY50")).toHaveCount(0);
    });

    test("a save that works afterwards clears it, and a failure after that shows it again (a new run)", async ({ page }) => {
      const { mode, puts } = await open(page);
      mode.put = "error";
      await remove(page, "TCS");
      await expect(notice(page)).toBeVisible();
      mode.put = "ok";
      await remove(page, "NIFTY50");
      await expect(notice(page)).toHaveCount(0);
      await expect.poll(() => (puts[puts.length - 1] as { watchlist?: string[] } | undefined)?.watchlist).toEqual(["RELIANCE", "BANKNIFTY", "BTC"]);
      mode.put = "offline";
      await remove(page, "BANKNIFTY");
      await expect(notice(page)).toBeVisible();
    });

    test("'Try again' saves what is on the screen now, and the notice goes when that works; when it does not, it stays and can be tried again", async ({ page }) => {
      const { mode, puts, attempts } = await open(page);
      mode.put = "error";
      await remove(page, "TCS");
      await expect(notice(page)).toBeVisible();
      const before = attempts.n;
      await page.getByTestId("save-notice-retry").click();
      await expect.poll(() => attempts.n).toBeGreaterThan(before);
      await expect(notice(page)).toBeVisible();
      await expect(page.getByTestId("save-notice-retry")).toBeEnabled();
      mode.put = "ok";
      await page.getByTestId("save-notice-retry").click();
      await expect(notice(page)).toHaveCount(0);
      expect((puts[puts.length - 1] as { watchlist?: string[] }).watchlist).toEqual(["RELIANCE", "NIFTY50", "BANKNIFTY", "BTC"]);
    });

    test("closing the notice keeps it closed for the rest of the run; a good save and then a new failure bring it back", async ({ page }) => {
      const { mode, attempts } = await open(page);
      mode.put = "error";
      await remove(page, "TCS");
      await expect(notice(page)).toBeVisible();
      await page.getByTestId("save-notice-dismiss").click();
      await expect(notice(page)).toHaveCount(0);
      const n = attempts.n;
      await remove(page, "NIFTY50");
      await expect.poll(() => attempts.n).toBeGreaterThan(n);
      await expect(notice(page)).toHaveCount(0);
      // a save that works ends the run; the next failure is a new run, and the notice comes back
      mode.put = "ok";
      await remove(page, "BANKNIFTY");
      await expect.poll(() => attempts.n).toBeGreaterThan(n + 1);
      mode.put = "error";
      await remove(page, "BTC");
      await expect(notice(page)).toBeVisible();
    });

    test("a deployment that cannot save at all says so in its own words, and does not offer a retry that cannot work", async ({ page }) => {
      const { mode } = await open(page);
      mode.put = "unavailable";
      await remove(page, "TCS");
      await expect(page.getByTestId("save-notice-text")).toHaveText(UNAVAILABLE);
      await expect(page.getByTestId("save-notice-retry")).toHaveCount(0);
      await expect(page.getByTestId("save-notice-dismiss")).toBeVisible();
    });

    test("it sits in the page: it covers neither the tab bar nor the top bar nor any control, fits the width, and its buttons can be tapped", async ({ page }) => {
      const { mode } = await open(page);
      mode.put = "error";
      await remove(page, "TCS");
      const n = notice(page);
      await expect(n).toBeVisible();
      const box = (await n.boundingBox())!;
      const nav = (await page.getByTestId("bottom-nav").boundingBox())!;
      const pos = await n.evaluate((el) => getComputedStyle(el).position);
      expect(pos, "in the flow of the page, not fixed or sticky over it").toBe("static");
      expect(box.y + box.height, "ends above the tab bar").toBeLessThanOrEqual(nav.y);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, "inside the screen").toBeLessThanOrEqual(width);
      // the text is whole: nothing cut off sideways
      // (the notice's own box is not measured: the invisible 44 px tap area of the close button reaches 2 px past it, as the cookie notice's does)
      expect(await page.getByTestId("save-notice-text").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      // every tab of the bar is still what a tap at its middle reaches
      for (const id of ["watchlist", "orders", "portfolio", "explore", "account"]) {
        const b = (await page.getByTestId(`nav-${id}`).boundingBox())!;
        const hit = await page.evaluate(([x, y, tid]) => document.elementFromPoint(x as number, y as number)?.closest(`[data-testid="${tid}"]`) !== null, [b.x + b.width / 2, b.y + b.height / 2, `nav-${id}`] as const);
        expect(hit, `nav-${id} is reachable`).toBe(true);
      }
      // and the page's own controls are not under it: the first row of the list starts below the notice
      const row = (await page.getByTestId("wl-row-RELIANCE").boundingBox())!;
      expect(row.y).toBeGreaterThanOrEqual(box.y + box.height - 0.5);
      // both buttons are real buttons with a 44 px target (their own box, or the invisible area the app gives every small control)
      for (const id of ["save-notice-retry", "save-notice-dismiss"]) {
        const target = await page.getByTestId(id).evaluate((el) => {
          const a = getComputedStyle(el, "::after");
          const r = el.getBoundingClientRect();
          return { w: Math.max(r.width, parseFloat(a.width) || 0), h: Math.max(r.height, parseFloat(a.height) || 0) };
        });
        expect(target.h, id).toBeGreaterThanOrEqual(43.5);
        expect(target.w, id).toBeGreaterThanOrEqual(43.5);
      }
    });

    test("device-only alerts and the other things kept in the browser are not touched by a failing save, and making one does not raise the notice", async ({ page }) => {
      const { mode, attempts } = await open(page);
      mode.put = "error";
      // a device alert, made while the server would refuse every save: it asks the server for nothing, so there is no notice
      // (the one way to make an alert is the sheet's alert button; a price level is saved with the account now, so a device-only type is used: a price move)
      await openSheet(page, "RELIANCE");
      await page.getByTestId("sheet-alert").click();
      await page.getByTestId("alert-opt-move").click();
      await expect(page.getByTestId("alert-setup-storage")).toHaveText("This device only");
      await page.getByTestId("alert-pct").fill("2");
      await page.getByTestId("alert-create").click();
      await expect(page.getByTestId("alert-setup")).toHaveCount(0);
      await page.getByTestId("sheet-close").click();
      expect(attempts.n).toBe(0);
      await expect(notice(page)).toHaveCount(0);
      // now a change that is saved to the account, which fails
      await remove(page, "TCS");
      await expect(notice(page)).toBeVisible();
      // the device alert is still there, listed, and the browser holds exactly it
      const stored = await page.evaluate((k) => JSON.parse(window.localStorage.getItem(k) ?? "[]") as { symbol?: string }[], KEY);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ symbol: "RELIANCE", status: "active", spec: { kind: "move", pct: 2 } });
      await page.getByTestId("save-notice-dismiss").click();
      await page.getByTestId("nav-explore").click();
      await page.getByTestId("explore-my-alerts").click();
      await expect(page).toHaveURL(/\/app\/my-alerts$/);
      await expect(page.getByTestId("my-alerts")).toContainText("RELIANCE");
      await expect(page.getByTestId("my-alerts")).toContainText("2%");
      // it is listed as a device alert: "This device only", and it is not an account alert
      await expect(page.locator('[data-source="device"][data-status]')).toHaveCount(1);
      await expect(page.locator('[data-source="account"][data-status]')).toHaveCount(0);
      await expect(page.locator('[data-testid^="my-alert-source-dev-"]')).toHaveText("This device only");
      // and it survives a reload, still listed, still exactly one in the browser
      await gotoHydrated(page, "/app/my-alerts");
      await expect(page.getByTestId("my-alerts")).toContainText("RELIANCE");
      await expect(page.getByTestId("my-alerts")).toContainText("2%");
      await expect(page.locator('[data-source="device"][data-status]')).toHaveCount(1);
      await expect(page.locator('[data-testid^="my-alert-source-dev-"]')).toHaveText("This device only");
      const afterReload = await page.evaluate((k) => JSON.parse(window.localStorage.getItem(k) ?? "[]") as { symbol?: string }[], KEY);
      expect(afterReload).toHaveLength(1);
    });
  });
}

/** WCAG contrast of two "r,g,b" strings */
function contrast(a: string, b: string): number {
  const lum = (s: string) => {
    const [r, g, bl] = s.split(",").map((v) => {
      const c = Number(v) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const LOOKS: { name: string; prefs: Partial<ThemePrefs>; attrs: Record<string, string> }[] = [
  { name: "light", prefs: { mode: "light" }, attrs: { "data-theme": "light" } },
  { name: "dark", prefs: { mode: "dark" }, attrs: { "data-theme": "dark" } },
  { name: "colour-blind, light", prefs: { mode: "light", colourBlind: true }, attrs: { "data-theme": "light", "data-cb": "1" } },
  { name: "colour-blind, dark", prefs: { mode: "dark", colourBlind: true }, attrs: { "data-theme": "dark", "data-cb": "1" } },
];

test.describe("the notice reads in every look", () => {
  test.use(phone(360, 780));
  for (const look of LOOKS) {
    for (const problem of ["error", "unavailable"] as const) {
      test(`${look.name}, ${problem === "error" ? "a failed save" : "no saving here"}: its words and buttons are 4.5:1 or better and it is visibly set apart from the page`, async ({ page }) => {
        await withTheme(page, look.prefs);
        const { mode } = await open(page);
        mode.put = problem;
        for (const [k, v] of Object.entries(look.attrs)) await expect(page.locator("html")).toHaveAttribute(k, v);
        await remove(page, "TCS");
        await expect(notice(page)).toBeVisible();
        const fg = await rgbOf(page, '[data-testid="save-notice"]', "color");
        const bg = await rgbOf(page, '[data-testid="save-notice"]', "backgroundColor");
        const pageBg = await rgbOf(page, "body", "backgroundColor");
        expect(contrast(fg, bg), `text ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        for (const id of ["save-notice-dismiss", ...(problem === "error" ? ["save-notice-retry"] : [])]) {
          const c = await rgbOf(page, `[data-testid="${id}"]`, "color");
          expect(contrast(c, bg), `${id} ${c} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
        // set apart from the page by more than colour alone: an icon in front of the words, and a border line
        expect(bg, "its own background, not the page's").not.toBe(pageBg);
        expect(await notice(page).locator("svg").count()).toBeGreaterThanOrEqual(2);
        expect(await notice(page).evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth))).toBeGreaterThan(0);
      });
    }
  }
});
