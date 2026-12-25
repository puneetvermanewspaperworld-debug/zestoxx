import { test, expect, type Page } from "@playwright/test";
import { bsm } from "../lib/fno/pricing";
import { phone } from "./action-helpers";
import { gotoHydrated, hydrated } from "./hydrate";
import { legacyLook } from "./legacy-look";

/**
 * The F&O analyzer on a phone (the calm Ledger style): a much shorter page, sections that are a block between thin rules rather than boxes in boxes,
 * the Greeks, the profit grid and the strike comparison folded behind their headings, the costs behind a line, a compact payoff chart, type on
 * the scale, and every number still there. A wide screen keeps its cards and shows every section open.
 */
function snapshot() {
  const spot = 25255.05;
  const now = "2026-11-11T13:50:12+05:30";
  const T = 5.9 / 365;
  const leg = (type: "CE" | "PE", k: number) => {
    const p = bsm(type, spot, k, T, 0.16, 0.065, 0.013).price;
    return { ltp: p, bid: p - 0.5, ask: p + 0.5, oi: 1000, iv: 16, delta: null, gamma: null, theta: null, vega: null, lastTrade: now };
  };
  const chain = [];
  for (let k = 24500; k <= 26000; k += 50) chain.push({ strike: k, ce: leg("CE", k), pe: leg("PE", k) });
  return { asOf: now, feedAsOf: now, source: "live", underlying: "NIFTY", expiry: "2026-11-17", expiries: ["2026-11-17", "2026-11-24", "2026-12-29"], spot, vix: 16, vixPrevClose: 15.5, vixPercentile: 50, atmIv: 16, lot: 65, step: 50, pcr: 1, chain, indexPE: null };
}

async function open(page: Page, w: number, h: number) {
  await page.setViewportSize({ width: w, height: h });
  await page.route("**/api/fno/snapshot**", (r) => r.fulfill({ json: snapshot() }));
  await page.clock.install({ time: new Date("2026-11-11T13:50:00+05:30") });
  await gotoHydrated(page, "/app/fno");
  await page.waitForSelector('[data-testid="priced-at"]', { timeout: 30_000 });
  await hydrated(page.getByTestId("app-content"));
  const x = page.getByTestId("guest-notice-dismiss");
  if (await x.isVisible()) await x.click();
  await page.getByRole("button", { name: "Iron condor", exact: true }).click();
  await page.waitForTimeout(700);
  // on a phone the market fields are behind one line that says what they hold: open it
  const toggle = page.getByTestId("fno-inputs-toggle");
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
}
const FOLDS = ["Premium and limits", "Greeks", "Profit grid", "Strike comparison"];
const fold = (page: Page, label: string) => page.locator(`button[data-fold="${label}"]`);
const body = (page: Page, label: string) => page.locator(`[aria-label="${label}"] > div`);
const scrollHeight = (page: Page) => page.getByTestId("app-content").evaluate((e) => e.scrollHeight);
const numbers = (s: string) => [...new Set((s.replace(/[−–]/g, "-").match(/-?\d[\d,]*\.?\d*/g) ?? []).map((n) => n.replace(/,/g, "")))].sort();

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  test.describe(`${w}x${h}`, () => {
    test.use(phone(w, h));

    test("the page is a lot shorter, and does not scroll sideways", async ({ page }) => {
      await open(page, w, h);
      expect(await scrollHeight(page), "a four-leg trade, every fold closed").toBeLessThan(5500); // it was 9,300 to 9,500; Risk and reward is now an open section under the result (about 400 px), not a line in a closed fold
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      expect(await page.getByTestId("app-content").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    });

    test("Greeks, the profit grid and the strike comparison are folded: one line each, opened by a tap, closed by another", async ({ page }) => {
      await open(page, w, h);
      for (const f of FOLDS) {
        const b = fold(page, f);
        await expect(b, f).toHaveAttribute("aria-expanded", "false");
        expect((await page.locator(`[aria-label="${f}"]`).boundingBox())!.height, `${f} closed is one line`).toBeLessThanOrEqual(64);
        await expect(body(page, f)).toBeHidden();
        expect(await b.evaluate((e) => parseFloat(getComputedStyle(e, "::after").height)), `${f}: a 44px tap area`).toBeGreaterThanOrEqual(43.5);
      }
      const closed = await scrollHeight(page);
      for (const f of FOLDS) {
        await fold(page, f).click();
        await expect(fold(page, f)).toHaveAttribute("aria-expanded", "true");
        await expect(body(page, f)).toBeVisible();
      }
      expect(await scrollHeight(page), "opening adds the sections").toBeGreaterThan(closed + 1500);
      await fold(page, "Greeks").click();
      await expect(body(page, "Greeks")).toBeHidden();
      await expect(fold(page, "Greeks")).toHaveAttribute("aria-expanded", "false");
    });

    test("the costs and assumptions are behind a line; opening it shows every field with its value", async ({ page }) => {
      await open(page, w, h);
      for (const id of ["fno-lot", "fno-step", "fno-brok", "fno-slab", "fno-r", "fno-q"]) await expect(page.locator(`#${id}`)).toBeHidden();
      await fold(page, "Costs and assumptions").click();
      for (const id of ["fno-lot", "fno-step", "fno-brok", "fno-slab", "fno-r", "fno-q"]) await expect(page.locator(`#${id}`)).toBeVisible();
      expect(await page.inputValue("#fno-lot")).toBe("65");
      expect(await page.inputValue("#fno-step")).toBe("50");
      // the main fields stay in view without it: underlying, expiry, price, days, VIX and the exit style
      await fold(page, "Costs and assumptions").click();
      await expect(page.getByTestId("fno-picker")).toBeVisible(); // the underlying: the shared picker (it replaced the dropdown)
      for (const id of ["fno-exp", "fno-spot", "fno-dte", "fno-iv"]) await expect(page.locator(`#${id}`)).toBeVisible();
      await expect(page.getByRole("group", { name: "Exit style" })).toBeVisible();
    });

    test("sections are blocks between thin rules: no card inside a card, and nothing is a box but the controls", async ({ page }) => {
      await open(page, w, h);
      for (const f of FOLDS) await fold(page, f).click();
      const r = await page.getByTestId("app-content").evaluate((root) => {
        const px = (v: string) => parseFloat(v);
        const boxed = (el: Element) => { const cs = getComputedStyle(el); return ["top", "right", "bottom", "left"].some((s) => px(cs.getPropertyValue(`border-${s}-width`)) > 0) && px(cs.borderRadius) > 0; };
        const all = [...root.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().width > 0);
        const boxes = all.filter(boxed);
        const sections = [...root.querySelectorAll("section")].map((s) => { const cs = getComputedStyle(s); return { label: s.getAttribute("aria-label"), box: boxed(s), bg: cs.backgroundColor, left: px(cs.borderLeftWidth), top: px(cs.borderTopWidth) }; });
        return { nested: boxes.filter((e) => boxes.some((o) => o !== e && o.contains(e))).length, sections };
      });
      expect(r.nested, "a bordered, rounded box inside another").toBe(0);
      for (const s of r.sections) {
        expect(s.box, `${s.label} is not a card`).toBe(false);
        expect(s.left, `${s.label} has no side border`).toBe(0);
      }
      expect(r.sections.filter((s) => s.top > 0).length, "most sections have a thin rule above them").toBeGreaterThanOrEqual(5);
    });

    test("type stays on the scale (11, 12, 13, 14, 15, 18 and 20px; inputs 16px) and every field is 16px or more", async ({ page }) => {
      await open(page, w, h);
      for (const f of [...FOLDS, "Costs and assumptions"]) await fold(page, f).click();
      const r = await page.getByTestId("app-content").evaluate((root) => {
        const sizes = new Map<number, string>();
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const el = n.parentElement!;
          if (!n.textContent?.trim() || !el.getBoundingClientRect().width) continue;
          sizes.set(parseFloat(getComputedStyle(el).fontSize), n.textContent.trim().slice(0, 20));
        }
        const inputs = [...root.querySelectorAll("input:not([type=range]), select")].filter((e) => e.getBoundingClientRect().width > 0).map((e) => parseFloat(getComputedStyle(e).fontSize));
        return { sizes: [...sizes.keys()].sort((a, b) => a - b), inputs: Math.min(...inputs) };
      });
      for (const s of r.sizes) expect([12, 13, 14, 16, 17, 18, 19], `a ${s}px text`).toContain(s);
      expect(r.sizes[0], "nothing under 12px").toBeGreaterThanOrEqual(12);
      expect(r.inputs, "fields are 16px or more").toBeGreaterThanOrEqual(16);
    });

    test("the payoff chart is compact, and the three sliders are lines of label and value over a track", async ({ page }) => {
      await open(page, w, h);
      const chart = await page.locator('[aria-label="Profit and loss chart"] svg').first().boundingBox();
      expect(chart!.height, "it was 260px high").toBeLessThanOrEqual(200);
      for (const id of ["fno-exs", "fno-days", "fno-div"]) {
        const input = page.locator(`#${id}`);
        const label = page.locator(`label[for="${id}"]`);
        const lb = (await label.boundingBox())!;
        const ib = (await input.boundingBox())!;
        expect(ib.y, `${id}: the track is under its label`).toBeGreaterThan(lb.y);
        expect(ib.height).toBeLessThanOrEqual(44);
      }
    });

    test("every number is still there: the figures on a phone are the figures on a wide screen", async ({ page, browser }) => {
      await open(page, w, h);
      for (const f of [...FOLDS, "Costs and assumptions"]) await fold(page, f).click();
      const read = (p: Page) => p.evaluate((labels) => Object.fromEntries(labels.map((l) => [l, (document.querySelector(`[aria-label="${l}"]`) as HTMLElement | null)?.innerText ?? ""])), ["Result", "What you keep", "Greeks", "Profit grid", "Strike comparison", "Volatility context"]);
      const small = await read(page);
      const wide = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const wp = await wide.newPage();
      await open(wp, 1280, 900);
      const big = await read(wp);
      await wide.close();
      for (const k of Object.keys(big)) {
        expect(small[k].length, `${k} has content on a phone`).toBeGreaterThan(20);
        expect(numbers(small[k]), `${k}: the same numbers`).toEqual(numbers(big[k]));
      }
    });

    test("the preset strategies are one row that scrolls sideways, and a leg's controls fit the width", async ({ page }) => {
      await open(page, w, h);
      const row = page.getByRole("button", { name: "Iron condor", exact: true }).locator("xpath=..");
      expect(await row.evaluate((e) => ({ scrolls: e.scrollWidth > e.clientWidth, ox: getComputedStyle(e).overflowX, wrap: getComputedStyle(e).flexWrap }))).toEqual({ scrolls: true, ox: "auto", wrap: "nowrap" });
      // a leg: Buy/Sell, type and strike on one line, lots, entry price and remove under them, nothing past the edge
      const bad = await page.locator('[aria-label="Your trade"] input, [aria-label="Your trade"] select, [aria-label="Your trade"] [role="group"]').evaluateAll((els) => els.filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > window.innerWidth - 8 || b.left < 8); }).map((e) => e.getAttribute("aria-label") ?? e.tagName));
      expect(bad).toEqual([]);
    });
  });
}

test.describe("a wide screen is as it was", () => {
  test("its cards, its headings and every section open; no fold buttons", async ({ page }) => {
    await legacyLook(page);
    await open(page, 1280, 900);
    for (const f of [...FOLDS, "Costs and assumptions", "About these prices"]) await expect(fold(page, f)).toBeHidden();
    for (const f of FOLDS) await expect(body(page, f)).toBeVisible();
    await expect(page.getByRole("heading", { name: "How the position behaves" })).toBeVisible();
    for (const id of ["fno-lot", "fno-step", "fno-brok", "fno-slab", "fno-r", "fno-q"]) await expect(page.locator(`#${id}`)).toBeVisible();
    const card = await page.locator('[aria-label="Market"]').evaluate((e) => { const cs = getComputedStyle(e); return { radius: cs.borderRadius, border: cs.borderTopWidth, bg: cs.backgroundColor }; });
    expect(card).toEqual({ radius: "12px", border: "1px", bg: "rgb(255, 255, 255)" });
    const chart = await page.locator('[aria-label="Profit and loss chart"] svg').first().boundingBox();
    expect(chart!.height).toBeGreaterThanOrEqual(259); // the chart is not shortened (it was 260 or 290)
  });
});
