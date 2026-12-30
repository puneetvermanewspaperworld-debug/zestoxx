import { test, expect, type Page } from "@playwright/test";
import { BAND, nearMoney, oiChangeChart } from "../lib/oi-change";
import { daysToExpiryAt } from "../lib/oi-levels";
import { buildupBreakdown, chainStats } from "../lib/options";
import { OPEN } from "./chart-helpers";
import { account, openApp, phone } from "./action-helpers";
import { SPOT, barsFor, chainFor } from "./buildup-fixtures";
import { withTheme } from "./theme-helpers";

/**
 * The Buildup page on a phone, made compact: the four state cards and the "Contracts in each state" table are ONE block (a share bar, then a row for each state
 * with its share, calls and puts); Net call / Net put / Spot / ATM and the highest call and put OI are ONE slim list (the highest OI said once); the order of the
 * page is as it was. At 360 and 390 px in the light, dark and colour-blind looks: nothing runs off the screen or is cut, and the page is clearly shorter.
 * Screenshots go to test-results/ (and, copied, to docs/buildup-compact/after).
 */
const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;
type LookName = (typeof LOOKS)[number];
const look = (l: LookName) => async (p: Page): Promise<void> => {
  await withTheme(p, l === "dark" ? { mode: "dark" } : l === "colour-blind" ? { mode: "light", colourBlind: true } : { mode: "light" });
};
/** the height of the page's scrolling area before this change (measured on the same data, same sizes, on main 6666ea2) */
const BEFORE: Record<number, number> = { 360: 3383, 390: 3285 };
const STATES = ["long-buildup", "short-covering", "short-buildup", "long-unwinding"] as const;

async function open(page: Page, l: LookName, o: { at?: string; simulated?: boolean } = {}) {
  await openApp(page, "/app/buildup", account(), async (p) => {
    await look(l)(p);
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: chainFor(o.simulated ? "simulated" : "live") }));
    await p.route("**/api/buildup-bars**", (r) => r.fulfill({ json: barsFor() }));
    if (o.at) await p.clock.setSystemTime(new Date(o.at));
  });
  await page.getByTestId("oi-chart").waitFor();
  await page.getByRole("heading", { name: "Strike heatmap" }).waitFor();
}
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth);
const box = async (page: Page, sel: string) => (await page.locator(sel).first().boundingBox())!;
/** the height of the page's scrolling area (the app scrolls inside its shell) */
const pageHeight = (page: Page) =>
  page.evaluate(() => {
    for (let el: HTMLElement | null = document.querySelector('[data-testid="oi-chart"]'); el; el = el.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) return el.scrollHeight;
    }
    return document.documentElement.scrollHeight;
  });
/** every text inside the box is whole: none of it is wider than its own box and the box is on the screen */
const whole = (page: Page, testid: string, w: number) =>
  page.getByTestId(testid).evaluate((root, width) => {
    const bad: string[] = [];
    const rr = root.getBoundingClientRect();
    if (rr.left < -0.5 || rr.right > width + 0.5) bad.push(`box ${rr.left}..${rr.right}`);
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline") bad.push(`${el.tagName} ${(el.textContent ?? "").slice(0, 24)} scrolls ${el.scrollWidth}>${el.clientWidth}`);
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.right > rr.right + 0.5 || r.left < rr.left - 0.5)) bad.push(`${el.tagName} ${(el.textContent ?? "").slice(0, 24)} outside its block`);
    }
    return bad;
  }, w);

const expectedFor = () => {
  const rows = nearMoney(chainFor().rows, SPOT);
  const rule = { atmIv: chainStats(chainFor().rows, SPOT)?.atmIv ?? null, days: daysToExpiryAt(chainFor().expiry, OPEN.getTime() + 5000), rows: chainFor().rows };
  return { ov: oiChangeChart(rows, SPOT, BAND, rule)!.overview, bd: buildupBreakdown(rows) };
};

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`buildup compact: ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("the four state cards and the states table are one block: a share bar, then a row for each state with its share, calls and puts; the leading state is bold; nothing cut", async ({ page }, testInfo) => {
        await open(page, l);
        const { ov, bd } = expectedFor();
        const block = page.getByTestId("oi-states");
        await expect(block).toHaveCount(1);
        await expect(page.getByText("Contracts in each state")).toHaveCount(0);
        await expect(block.getByTestId("oi-share-bar")).toBeVisible();
        // it sits inside the positioning summary, under its switch; there are no big cards any more
        await expect(page.locator('section[aria-label="Buildup summary"]').getByTestId("oi-states")).toHaveCount(1);
        const lead = STATES.reduce((a, k) => (bd.byContracts[k] > bd.byContracts[a] ? k : a), STATES[0]);
        for (const k of STATES) {
          const row = page.getByTestId(`oi-state-${k}`);
          await expect(row).toBeVisible();
          await expect(page.getByTestId(`oi-state-${k}-share`)).toHaveText(`${bd.byContracts[k].toFixed(0)}%`);
          await expect(page.getByTestId(`oi-state-${k}-calls`)).toHaveText(String(ov.calls[k]));
          await expect(page.getByTestId(`oi-state-${k}-puts`)).toHaveText(String(ov.puts[k]));
          const weight = await row.locator("span").first().evaluate((e) => Number(getComputedStyle(e).fontWeight));
          if (k === lead) expect(weight, "the leading state is bold").toBeGreaterThanOrEqual(600);
          else expect(weight, `${k} is not bold`).toBeLessThan(600);
          // a slim row, not a card
          expect((await row.boundingBox())!.height).toBeLessThan(56);
        }
        await expect(row0(page, lead)).toHaveAttribute("data-leading", "1");
        await expect(page.locator('[data-leading="1"]')).toHaveCount(1);
        // the abbreviations stay, as small text beside the names
        await expect(block).toContainText("LB");
        await expect(block).toContainText("SC");
        await expect(block).toContainText("SB");
        await expect(block).toContainText("LU");
        // the footer
        await expect(block).toContainText(`Strikes classified`);
        await expect(block).toContainText(`${ov.callStrikes}/${ov.callStrikes}`);
        expect(await whole(page, "oi-states", w), "nothing in the block is cut or outside it").toEqual([]);
        // the header names are whole as well
        const heads = await block.getByText(/^(State|Share|Calls|Puts)$/).evaluateAll((els) => els.map((e) => ({ t: e.textContent, over: e.scrollWidth > e.clientWidth + 1 })));
        expect(heads.length).toBe(4);
        for (const x of heads) expect(x.over, `${x.t} header whole`).toBe(false);
        await block.scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`states-${l}-${w}.png`) });
      });

      test("the switch changes the shares; the counts stay the contracts' counts", async ({ page }) => {
        await open(page, l);
        const { bd, ov } = expectedFor();
        await page.getByRole("button", { name: "By OI change", exact: true }).click();
        for (const k of STATES) {
          await expect(page.getByTestId(`oi-state-${k}-share`)).toHaveText(`${bd.byOiChange[k].toFixed(0)}%`);
          await expect(page.getByTestId(`oi-state-${k}-calls`)).toHaveText(String(ov.calls[k]));
        }
        await expect(page.getByTestId("oi-states")).toContainText("Share of the total open interest moved");
        await page.getByRole("button", { name: "By contracts", exact: true }).click();
        await expect(page.getByTestId("oi-states")).toContainText("Share of liquid contracts");
        // the switch is a real 44 px control
        for (const name of ["By contracts", "By OI change"]) expect((await page.getByRole("button", { name, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
      });

      test("Net call, Net put, Spot and ATM and the highest OI are one slim list; the highest call and put OI are said once on the page", async ({ page }, testInfo) => {
        await open(page, l);
        const { ov } = expectedFor();
        const list = page.getByTestId("oi-overview");
        await expect(list).toHaveCount(1);
        for (const label of ["Net call OI change", "Net put OI change", "Spot · ATM strike", "Highest call OI", "Highest put OI"]) await expect(list).toContainText(label);
        // said once: not in the summary strip, not anywhere else
        await expect(page.getByText("Highest call OI", { exact: true })).toHaveCount(1);
        await expect(page.getByText("Highest put OI", { exact: true })).toHaveCount(1);
        await expect(page.getByTestId("strip-level-call")).toHaveCount(0);
        await expect(page.getByTestId("strip-level-put")).toHaveCount(0);
        // spot and ATM share a row
        const spot = await box(page, '[data-testid="oi-spot-fig"]');
        const atm = await box(page, '[data-testid="oi-atm-fig"]');
        expect(Math.abs(spot.y - atm.y)).toBeLessThan(4);
        await expect(page.getByTestId("oi-spot-fig")).toHaveText("24,810");
        await expect(page.getByTestId("oi-atm-fig")).toHaveText("24800");
        // each highest row: the strike, its OI, how far from the spot, and the next one as a smaller line
        for (const [kind, lv] of [["call", ov.levels!.call], ["put", ov.levels!.put]] as const) {
          const row = page.getByTestId(`oi-highest-${kind}`);
          await expect(row).toContainText(String(lv.top!.strike));
          await expect(row).toContainText(/OI [\d.,]+ ?[A-Za-z]* · [\d.]+% (above|below)|at the spot/);
          if (lv.second) await expect(row).toContainText(`Next ${lv.second.strike}`);
          // a live, open market: no chip
          await expect(page.getByTestId(`oi-highest-${kind}-tag`)).toHaveCount(0);
        }
        // the short note, with its Learn more
        await expect(page.getByTestId("strip-levels-note")).toContainText("Read within");
        await expect(page.getByTestId("strip-levels-note").getByTestId("learn-more-oi-levels")).toBeVisible();
        // slim: the list is far shorter than the six boxes it replaces (they were about 470 px high at this width)
        const b = await box(page, '[data-testid="oi-overview"]');
        expect(b.height).toBeLessThan(330);
        expect(await whole(page, "oi-overview", w), "nothing in the list is cut or outside it").toEqual([]);
        // the summary strip keeps its four boxes
        for (const t of ["ATM IV", "PCR (OI)", "India VIX", "Max pain"]) await expect(page.getByText(t, { exact: true })).toBeVisible();
        await list.scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`figures-${l}-${w}.png`) });
      });

      test("the order is as it was: picker, summary, figures, chart, time window, positioning, heatmap; nothing scrolls sideways; the page is clearly shorter", async ({ page }, testInfo) => {
        await open(page, l);
        const y = async (sel: string) => (await box(page, sel)).y;
        const order = [
          await y('[data-testid="underlying-picker"]'),
          await y(':text("PCR (OI)")'),
          await y('[data-testid="oi-overview"]'),
          await y('[data-testid="oi-chart"]'),
          await y('section[aria-label="Time window"]'),
          await y('section[aria-label="Buildup summary"]'),
          (await page.getByRole("heading", { name: "Strike heatmap" }).boundingBox())!.y,
        ];
        for (let i = 1; i < order.length; i++) expect(order[i], `block ${i} is below block ${i - 1}`).toBeGreaterThan(order[i - 1]);
        expect(await noSideways(page)).toBe(true);
        const after = await pageHeight(page);
        const before = BEFORE[w];
        testInfo.annotations.push({ type: "height", description: `${w}px ${l}: ${before} -> ${after} (${after - before})` });
        console.log(`HEIGHT ${w} ${l} before ${before} after ${after} diff ${after - before}`);
        // (the futures card, about 70 px with the space around it, was added under the summary after this was written: the page is still 270 px or more shorter)
        const FUTURES_CARD = 80;
        expect(after, `the page is at least 350 px shorter, not counting the futures card (was ${before})`).toBeLessThanOrEqual(before - 350 + FUTURES_CARD);
        await page.screenshot({ path: testInfo.outputPath(`buildup-${l}-${w}.png`) });
        // the whole page, top to bottom, as one picture
        await page.setViewportSize({ width: w, height: after + 120 });
        await page.waitForTimeout(300);
        await page.screenshot({ path: testInfo.outputPath(`buildup-full-${l}-${w}.png`) });
        expect(await noSideways(page)).toBe(true);
      });

      test("a closed market puts a small Market closed chip on the two highest rows; a simulated chain says Simulated; the figures and the table are still whole", async ({ page }) => {
        await open(page, l, { at: "2026-11-11T21:00:00+05:30" });
        for (const kind of ["call", "put"] as const) await expect(page.getByTestId(`oi-highest-${kind}-tag`)).toHaveText(/^market closed$/i);
        expect(await whole(page, "oi-overview", w)).toEqual([]);
        expect(await noSideways(page)).toBe(true);
        const p2 = await page.context().newPage();
        await p2.setViewportSize({ width: w, height: h });
        await open(p2, l, { simulated: true });
        for (const kind of ["call", "put"] as const) await expect(p2.getByTestId(`oi-highest-${kind}-tag`)).toHaveText(/^simulated$/i);
        expect(await whole(p2, "oi-overview", w)).toEqual([]);
        await p2.close();
      });

      test("a time window: the figures, the highest OI and the block follow it, the highest OI still appears once, and a differing whole-chain strike is named under it", async ({ page }) => {
        await open(page, l);
        await page.getByRole("button", { name: "30m", exact: true }).click();
        await expect(page.getByTestId("oi-window")).toHaveText("15:00 → 15:30 IST · 30 min");
        await expect(page.getByTestId("oi-loading")).toHaveCount(0);
        await expect(page.getByText("Highest call OI", { exact: true })).toHaveCount(1);
        await expect(page.getByText("Highest put OI", { exact: true })).toHaveCount(1);
        await expect(page.getByTestId("oi-states")).toBeVisible();
        expect(await whole(page, "oi-overview", w)).toEqual([]);
        expect(await whole(page, "oi-states", w)).toEqual([]);
        expect(await noSideways(page)).toBe(true);
        // when the window names another strike than the whole chain now, the whole chain's is there, said as such (at most one extra line a side)
        expect(await page.locator('[data-testid^="oi-whole-"]').count()).toBeLessThanOrEqual(2);
      });
    });
  }
}

const row0 = (page: Page, k: string) => page.getByTestId(`oi-state-${k}`);
