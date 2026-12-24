import { test, expect, type Page } from "@playwright/test";
import { simulateChain, chainStats, type OptionChain } from "../lib/options";
import { LEVELS_NOTE, NO_LEVEL_REASON, daysToExpiryAt, oiLevels, oiWindow } from "../lib/oi-levels";
import { account, openApp, phone, visitUnderlying } from "./action-helpers";
import { withTheme } from "./theme-helpers";

/**
 * The Levels row of the option chain on a phone: the highest call and put open interest (each side of the spot, within the usual range), said in plain words with
 * their distance from the spot, never called support or resistance, and carrying where the numbers come from. The clock is the app's own (11 Nov 2026, 13:50 IST).
 */
const EXPIRIES = ["2026-11-12", "2026-11-19", "2026-11-26"];
const NOW = Date.parse("2026-11-11T13:50:00+05:30");
const base = (expiry = EXPIRIES[0]) => ({ ...simulateChain("NIFTY50", 25250, expiry, new Date("2026-11-11T08:20:00Z")), source: "live" as const, expiry, expiries: EXPIRIES }) as OptionChain;
const OLD_WORDS = /\b(support|resistance)\b/i;

interface Setup {
  chain?: () => OptionChain;
  theme?: Parameters<typeof withTheme>[1];
  at?: string;
}
async function openChain(page: Page, s: Setup = {}) {
  if (s.theme) await withTheme(page, s.theme);
  await openApp(page, "/app/options", account(), async (p) => {
    await p.route("**/api/options-chain**", (r) => {
      const q = new URL(r.request().url()).searchParams;
      return r.fulfill({ json: { ...(s.chain ?? base)(), underlying: q.get("underlying") ?? "NIFTY50" } });
    });
    await p.route("**/api/watchlist-search**", (r) => r.fulfill({ json: { results: [{ symbol: "NIFTY50", name: "Nifty 50 Index", kind: "index", fno: true }] } }));
    await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: EXPIRIES, lot: 65 } }));
    await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    if (s.at) await p.clock.setSystemTime(new Date(s.at));
  });
  await page.getByTestId("chain-spot-row").waitFor();
  await page.getByTestId("chain-search-open").click();
  await page.getByTestId("chain-search-input").fill("nifty");
  await page.getByTestId("chain-result-NIFTY50").click();
  await page.getByTestId("chain-spot-row").waitFor();
  await page.waitForTimeout(400);
}
const rect = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!;
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const read = (c: OptionChain) => oiLevels(c.rows, c.spot, chainStats(c.rows, c.spot)!.atmIv, daysToExpiryAt(c.expiry, NOW))!;

/** every row's open interest moved out of the usual range: the strikes that hold any are all further from the spot than the window */
function farOnly(): OptionChain {
  const c = base();
  const window = oiWindow(chainStats(c.rows, c.spot)!.atmIv, daysToExpiryAt(c.expiry, NOW)).pct;
  const far = (k: number) => (Math.abs(k - c.spot) / c.spot) * 100 > window + 0.5;
  return { ...c, rows: c.rows.map((r) => (far(r.strike) ? { ...r, call: { ...r.call, oi: 90_000_000 }, put: { ...r.put, oi: 90_000_000 } } : { ...r, call: { ...r.call, oi: 0 }, put: { ...r.put, oi: 0 } })) };
}
/** no implied volatility anywhere: the ATM IV is not there */
const noIv = (): OptionChain => {
  const c = base();
  return { ...c, rows: c.rows.map((r) => ({ ...r, call: { ...r.call, iv: 0 }, put: { ...r.put, iv: 0 } })) };
};

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`${w}x${h}`, () => {
    test.use(phone(w, h));

    test("the row says Highest put OI and Highest call OI, with the strike, OI and distance from the spot, a note, and where the numbers come from", async ({ page }) => {
      await openChain(page);
      const c = base();
      const lv = read(c);
      expect(lv.call.top && lv.put.top, "the fixture has open interest on both sides").toBeTruthy();
      await expect(page.getByTestId("chain-levels-line")).toHaveText(`Highest put OI ${lv.put.top!.strike} · Highest call OI ${lv.call.top!.strike}`);
      await expect(page.getByTestId("chain-levels-tag")).toHaveText("Live");
      await page.getByTestId("chain-levels-toggle").click();
      const open = page.getByTestId("chain-levels");
      await expect(open).toContainText("Highest call OI");
      await expect(open).toContainText("Highest put OI");
      await expect(page.getByTestId("chain-level-call-strike")).toHaveText(String(lv.call.top!.strike));
      await expect(page.getByTestId("chain-level-put-strike")).toHaveText(String(lv.put.top!.strike));
      // the strike, its OI and how far from the spot, in words
      await expect(page.getByTestId("chain-level-call")).toContainText(/OI [\d.]+ ?(k|L|Cr)? · (\d\.\d% above|at the spot)/);
      await expect(page.getByTestId("chain-level-put")).toContainText(/OI [\d.]+ ?(k|L|Cr)? · (\d\.\d% below|at the spot)/);
      // calls at or above the spot, puts at or below it
      expect(lv.call.top!.strike).toBeGreaterThanOrEqual(c.spot);
      expect(lv.put.top!.strike).toBeLessThanOrEqual(c.spot);
      // the second one is a smaller line
      if (lv.call.second) await expect(page.getByTestId("chain-level-call-second")).toContainText(`Next ${lv.call.second.strike}`);
      await expect(page.getByTestId("chain-levels-note")).toContainText(LEVELS_NOTE);
      await expect(page.getByTestId("chain-levels-note")).toContainText("Read within");
      await expect(page.getByTestId("chain-levels-note")).not.toContainText("two standard deviations");
      await expect(page.getByTestId("chain-levels-note").getByTestId("learn-more-oi-levels")).toBeVisible();
      // not a word of the old names, in the row or in the opened view
      const text = (await page.getByTestId("chain-folds").innerText()) + (await page.getByTestId("chain-tag").innerText());
      expect(text).not.toMatch(OLD_WORDS);
      expect(text).not.toMatch(/\b(buy|sell|entry|target|recommend)\b/i);
    });

    test("a simulated chain says Simulated in the Levels row, never Live; a closed market says so", async ({ page }) => {
      await openChain(page, { chain: () => ({ ...base(), source: "simulated" as const }) });
      await expect(page.getByTestId("chain-levels-tag")).toHaveText("Simulated");
      await expect(page.getByTestId("chain-levels-tag")).not.toHaveText("Live");
      await expect(page.getByTestId("chain-levels-tag")).toHaveAttribute("title", /Simulated chain/);
      const p2 = await page.context().newPage();
      await p2.setViewportSize({ width: w, height: h });
      await openChain(p2, { at: "2026-11-11T21:00:00+05:30" });
      await expect(p2.getByTestId("chain-levels-tag")).toHaveText("Market closed");
      await expect(p2.getByTestId("chain-levels-tag")).toHaveAttribute("title", /last session/);
      await p2.close();
    });

    test("with no open interest in the usual range the row says -- and why, never a far-away strike", async ({ page }) => {
      const c = farOnly();
      expect(c.rows.some((r) => r.call.oi > 0), "the fixture holds open interest, all of it far from the spot").toBe(true);
      await openChain(page, { chain: farOnly });
      await expect(page.getByTestId("chain-levels-line")).toHaveText("Highest put OI -- · Highest call OI --");
      await page.getByTestId("chain-levels-toggle").click();
      await expect(page.getByTestId("chain-level-call-strike")).toHaveText("--");
      await expect(page.getByTestId("chain-level-put-strike")).toHaveText("--");
      await expect(page.getByTestId("chain-level-call")).toContainText(NO_LEVEL_REASON);
      await expect(page.getByTestId("chain-level-put")).toContainText(NO_LEVEL_REASON);
      await expect(page.getByTestId("chain-level-call-second")).toHaveCount(0);
    });

    test("with no ATM IV the range is a fixed 3%, and the opened view says so", async ({ page }) => {
      await openChain(page, { chain: noIv });
      await page.getByTestId("chain-levels-toggle").click();
      await expect(page.getByTestId("chain-levels-note")).toContainText("the ATM IV is not available, so the range is fixed");
      await expect(page.getByTestId("chain-levels-note")).toContainText("3%");
    });

    for (const tab of ["oi", "greeks", "buildup"] as const) {
      test(`the Levels row is the same on the ${tab} tab, closed and opened, with no sideways scroll and the table not squeezed`, async ({ page }) => {
        await openChain(page);
        await page.getByTestId(`chain-view-${tab}`).click();
        await page.waitForTimeout(300);
        const lv = read(base());
        await expect(page.getByTestId("chain-levels-line")).toHaveText(`Highest put OI ${lv.put.top!.strike} · Highest call OI ${lv.call.top!.strike}`);
        await expect(page.getByTestId("chain-levels-tag")).toBeVisible();
        // closed: the row is as high as it was (a 36px row), the page does not scroll sideways, the table has the width of the screen
        expect((await rect(page, "chain-levels-toggle")).height).toBeLessThanOrEqual(44);
        expect(await sideways(page), "no sideways scroll, closed").toBeLessThanOrEqual(0);
        const closed = await rect(page, "chain-scroll");
        expect(closed.width).toBeGreaterThanOrEqual(w - 1);
        // the tag and the line fit inside the screen
        for (const id of ["chain-levels-line", "chain-levels-tag"]) {
          const b = await rect(page, id);
          expect(b.x).toBeGreaterThanOrEqual(0);
          expect(b.x + b.width, id).toBeLessThanOrEqual(w + 0.5);
        }
        await page.getByTestId("chain-levels-toggle").click();
        await expect(page.getByTestId("chain-levels")).toBeVisible();
        expect(await sideways(page), "no sideways scroll, opened").toBeLessThanOrEqual(0);
        const note = await rect(page, "chain-levels-note");
        expect(note.x).toBeGreaterThanOrEqual(0);
        expect(note.x + note.width).toBeLessThanOrEqual(w + 0.5);
        // opened, the table still has the width of the screen and a usable height (it gives way a little: the opened Levels are in the page's flow)
        const opened = await rect(page, "chain-scroll");
        expect(opened.width).toBeGreaterThanOrEqual(w - 1);
        expect(opened.height, "the table keeps a usable height").toBeGreaterThan(h * 0.3);
        // every part of the opened view can be tapped: the toggle is still 36px or more
        expect((await rect(page, "chain-levels-toggle")).height).toBeGreaterThanOrEqual(35);
      });
    }

    test("in the dark theme the Levels row, its tag and the opened view are readable and not squeezed", async ({ page }) => {
      await openChain(page, { theme: { mode: "dark" } });
      await page.getByTestId("chain-levels-toggle").click();
      await expect(page.getByTestId("chain-levels")).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      // the text is measured against the colour behind it
      const ratios = await page.evaluate(() => {
        const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
        const rgb = (css: string) => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = "#000";
          ctx.fillStyle = css;
          ctx.fillRect(0, 0, 1, 1);
          const d = ctx.getImageData(0, 0, 1, 1).data;
          return [d[0], d[1], d[2], d[3]];
        };
        const lum = ([r, g, b]: number[]) => {
          const f = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const behind = (el: HTMLElement) => {
          for (let n: HTMLElement | null = el; n; n = n.parentElement) {
            const c = rgb(getComputedStyle(n).backgroundColor);
            if (c[3] === 255) return c;
          }
          return rgb(getComputedStyle(document.documentElement).backgroundColor);
        };
        const out: Record<string, number> = {};
        for (const id of ["chain-levels-line", "chain-levels-tag", "chain-levels-note", "chain-level-call", "chain-level-put", "chain-level-call-strike"]) {
          const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
          const a = lum(rgb(getComputedStyle(el).color));
          const b = lum(behind(el));
          out[id] = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        }
        return out;
      });
      for (const [id, r] of Object.entries(ratios)) expect(r, `${id} in the dark theme`).toBeGreaterThanOrEqual(4.5);
      // and it really is the dark page
      expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe("rgb(255, 255, 255)");
    });
  });
}

test.describe("the desktop strip", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test("Highest call OI and Highest put OI, with the distance, the next one, the note and the source tag; PCR says all strikes, this expiry", async ({ page }) => {
    await openApp(page, "/app/options", account(), async (p) => {
      await p.route("**/api/options-chain**", (r) => r.fulfill({ json: base() }));
      await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: EXPIRIES, lot: 65 } }));
      await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    });
    const call = page.getByTestId("strip-level-call");
    const put = page.getByTestId("strip-level-put");
    await expect(call).toBeVisible();
    const lv = read(base());
    await expect(call).toContainText("Highest call OI");
    await expect(put).toContainText("Highest put OI");
    await expect(call).toContainText(String(lv.call.top!.strike));
    await expect(put).toContainText(String(lv.put.top!.strike));
    await expect(call).toContainText(/(\d\.\d% above|at the spot)/);
    await expect(put).toContainText(/(\d\.\d% below|at the spot)/);
    await expect(call).toContainText("Live");
    await expect(page.getByTestId("strip-levels-note")).toContainText(LEVELS_NOTE);
    expect(await call.getAttribute("title")).toContain(LEVELS_NOTE);
    expect((await page.getByText("PCR (OI)").locator("xpath=ancestor::div[@title][1]").getAttribute("title")) ?? "").toContain("all strikes, this expiry");
    const text = await page.getByTestId("strip-levels-note").innerText();
    expect(text + (await call.innerText()) + (await put.innerText())).not.toMatch(OLD_WORDS);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });

  test("a simulated chain's strip says Simulated, never Live", async ({ page }) => {
    // (the feed says it has no chain: the app then builds its own, and says so)
    await visitUnderlying(page, "RELIANCE");
    await openApp(page, "/app/options", account(), async (p) => {
      await p.route("**/api/options-chain**", (r) => r.fulfill({ json: { source: "unavailable" } }));
      await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: EXPIRIES, lot: 65 } }));
      await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    });
    const call = page.getByTestId("strip-level-call");
    await expect(call).toBeVisible();
    await expect(call).toContainText("Simulated");
    await expect(call).not.toContainText("Live");
    await expect(page.getByTestId("strip-level-put")).toContainText("Simulated");
  });

  test("with nothing in the usual range the tiles say -- and why, never a far-away strike", async ({ page }) => {
    await openApp(page, "/app/options", account(), async (p) => {
      await p.route("**/api/options-chain**", (r) => r.fulfill({ json: farOnly() }));
      await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: EXPIRIES, lot: 65 } }));
      await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    });
    const call = page.getByTestId("strip-level-call");
    await expect(call).toBeVisible();
    await expect(call).toContainText("--");
    await expect(call).toContainText(NO_LEVEL_REASON);
    await expect(page.getByTestId("strip-level-put")).toContainText(NO_LEVEL_REASON);
    await expect(call).toContainText("Live");
  });
});
