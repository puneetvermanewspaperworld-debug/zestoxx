import { test, expect, type Page } from "@playwright/test";
import { simulateChain, type OptionChain } from "../lib/options";
import { FAQ_IDS, FAQ_SECTIONS } from "../lib/faq";
import { account, openApp, phone, visitUnderlying } from "./action-helpers";
import { barsFor, chainFor } from "./buildup-fixtures";
import { openTrade } from "./chart-helpers";
import { gotoHydrated } from "./hydrate";
import { candlesFor, dailyScenario } from "./technicals-fixtures";
import { withTheme } from "./theme-helpers";

/**
 * The FAQ (Account → Help → FAQ) and the "Learn more" links that lead to it, at 360 and 390 px in the light, dark and colour-blind looks:
 *  - the FAQ opens from Account → Help, lists every question and shows every answer, and nothing runs off the side;
 *  - each long "how to read this" note left one short line and a Learn more link; the link lands on the right answer (the address names it, the answer is marked and on the screen);
 *  - the long text is no longer on the screen it came from, and is in the FAQ;
 *  - the averages and the 20-bar range are explained on the Technicals chart's legend (one line) and in full in the FAQ.
 * Screenshots go to test-results/ only.
 */
const SIZES = [[360, 800], [390, 844]] as const;
const LOOKS = ["light", "dark", "colour-blind"] as const;
const look = (l: (typeof LOOKS)[number]) => async (p: Page): Promise<void> => {
  await withTheme(p, l === "dark" ? { mode: "dark" } : l === "colour-blind" ? { mode: "light", colourBlind: true } : { mode: "light" });
};
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth);

/** Tap a Learn more link: the address names the answer, the answer is marked as the target and its heading is on the screen. */
async function followTo(page: Page, link: ReturnType<Page["getByTestId"]>, id: string) {
  await link.scrollIntoViewIfNeeded();
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/app/faq#${id}$`));
  const answer = page.getByTestId(`faq-${id}`);
  await expect(answer).toHaveAttribute("data-target", "1");
  await expect.poll(async () => { const b = await answer.boundingBox(); return b !== null && b.y >= -1 && b.y < page.viewportSize()!.height - 40; }, { message: `the answer "${id}" is on the screen`, timeout: 10_000 }).toBe(true);
  expect(await noSideways(page)).toBe(true);
}

const EXPIRIES = ["2026-11-12", "2026-11-19", "2026-11-26"];
const niftyChain = (): OptionChain => ({ ...simulateChain("NIFTY50", 25250, EXPIRIES[0], new Date("2026-11-11T08:20:00Z")), source: "live" as const, expiry: EXPIRIES[0], expiries: EXPIRIES }) as OptionChain;

for (const [w, h] of SIZES) {
  for (const l of LOOKS) {
    test.describe(`faq: ${w}x${h}, ${l}`, () => {
      test.use(phone(w, h));

      test("Account → Help → FAQ opens the page: every question is listed, every answer is there, nothing runs off the side", async ({ page }, testInfo) => {
        await openApp(page, "/app/account", account(), look(l));
        const row = page.getByTestId("acct-faq");
        await expect(page.getByTestId("acct-group-help")).toContainText("FAQ");
        await row.click();
        await expect(page).toHaveURL(/\/app\/faq$/);
        await expect(page.getByTestId("faq-view")).toBeVisible();
        for (const id of FAQ_IDS) {
          await expect(page.getByTestId(`faq-index-${id}`)).toBeVisible();
          await expect(page.getByTestId(`faq-${id}`)).toBeAttached();
        }
        expect(await noSideways(page)).toBe(true);
        // a question in the index goes to its answer
        await page.getByTestId("faq-index-oi-levels").click();
        await expect(page.getByTestId("faq-oi-levels")).toHaveAttribute("data-target", "1");
        for (const s of FAQ_SECTIONS) await expect(page.getByRole("heading", { name: s.title, exact: true }).first()).toBeAttached();
        await page.screenshot({ path: testInfo.outputPath(`faq-${w}-${l}.png`) });
        // the way back
        await page.getByTestId("faq-back").click();
        await expect(page).toHaveURL(/\/app\/account$/);
      });

      test("the averages answer says what 5, 20, 50 and 200 bars are, in the owner's words", async ({ page }, testInfo) => {
        await openApp(page, "/app/faq#averages", account(), look(l));
        const a = page.getByTestId("faq-averages");
        await expect(a).toHaveAttribute("data-target", "1");
        await expect(a).toContainText("A 5-bar average is the average closing price of the last 5 candles, a 20-bar average of the last 20, a 50-bar of the last 50, and a 200-bar of the last 200.");
        await expect(a).toContainText("on a daily chart 5 bars is about one trading week, 20 bars about one month, 50 bars about two and a half months and 200 bars about ten months");
        await expect(a).toContainText("on a 5-minute chart they are 25 minutes, 100 minutes and so on");
        await expect(a).toContainText("Short averages follow price closely; long ones move slowly and show the bigger trend.");
        await expect(a).toContainText("it is history, not a forecast or a recommendation");
        await expect(page.getByTestId("faq-range-20")).toContainText("highest price and the lowest price of the last 20 bars");
        expect(await noSideways(page)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`faq-averages-${w}-${l}.png`) });
      });

      test("Buildup: the chart's legend is one line with a Learn more; the help panel is one line with a Learn more; both land on their answers", async ({ page }, testInfo) => {
        await openApp(page, "/app/buildup", account(), async (p) => {
          await look(l)(p);
          await p.route("**/api/options-chain**", (r) => r.fulfill({ json: { ...chainFor(), underlying: new URL(r.request().url()).searchParams.get("underlying") ?? "NIFTY" } }));
          await p.route("**/api/buildup-bars**", (r) => r.fulfill({ json: barsFor() }));
        });
        await page.getByTestId("oi-chart").waitFor();
        const line = page.getByTestId("oi-legend-line");
        await expect(line).toContainText("Left bar of a strike is its call, right bar its put.");
        const text = (await line.innerText()).replace(/\s+/g, " ");
        expect(text.length, "one short line").toBeLessThan(80);
        // the long text is not here any more
        const body = await page.locator("body").innerText();
        for (const gone of ["A bar goes up where open interest was added", "read the way the Options page", "has hardly traded"]) expect(body).not.toContain(gone);
        await page.screenshot({ path: testInfo.outputPath(`buildup-legend-${w}-${l}.png`) });
        await followTo(page, line.getByTestId("learn-more-oi-change-chart"), "oi-change-chart");
        await expect(page.getByTestId("faq-oi-change-chart")).toContainText("A bar goes up where open interest was added and down where it was shed over the window.");
        await page.goBack();
        await page.getByTestId("oi-chart").waitFor();
        // the help panel
        await page.getByRole("button", { name: "How to read Buildups" }).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog.getByTestId("buildup-help-line")).toContainText("against the previous session");
        await expect(dialog).toContainText("not a prediction or advice");
        await expect(dialog).not.toContainText("Long Buildup");
        await followTo(page, dialog.getByTestId("learn-more-buildup-read"), "buildup-read");
        await expect(page.getByTestId("faq-buildup-read")).toContainText("Long Buildup");
        await expect(page.getByTestId("faq-buildup-read")).toContainText("By OI change weights each by how many contracts of OI it added or shed");
      });

      test("Option chain: the Levels note keeps one line and the figure, and links to the answer", async ({ page }) => {
        await visitUnderlying(page, "NIFTY50");
        await openApp(page, "/app/options", account(), async (p) => {
          await look(l)(p);
          await p.route("**/api/options-chain**", (r) => r.fulfill({ json: { ...niftyChain(), underlying: new URL(r.request().url()).searchParams.get("underlying") ?? "NIFTY50" } }));
          await p.route("**/api/watchlist-search**", (r) => r.fulfill({ json: { results: [{ symbol: "NIFTY50", name: "Nifty 50 Index", kind: "index", fno: true }] } }));
          await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: EXPIRIES, lot: 65 } }));
          await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
        });
        await page.getByTestId("chain-levels-toggle").click();
        const note = page.getByTestId("chain-levels-note");
        await expect(note).toContainText("Where the most contracts are open. Not a price floor or ceiling.");
        await expect(note).toContainText("Read within");
        await expect(note).not.toContainText("two standard deviations");
        await followTo(page, note.getByTestId("learn-more-oi-levels"), "oi-levels");
        await expect(page.getByTestId("faq-oi-levels")).toContainText("two standard deviations to expiry, from the ATM IV");
      });

      test("Technicals: the chart's legend says what N-bar means and what the 20-bar range is; the cards link to the FAQ", async ({ page }, testInfo) => {
        await openApp(page, "/app/technicals/RELIANCE", undefined, async (p) => {
          await look(l)(p);
          await candlesFor(p, () => dailyScenario("2026-11-11"));
        });
        await page.getByTestId("tech-chart").waitFor();
        const legend = page.getByTestId("tech-chart-legend");
        await expect(legend.getByTestId("legend-avg-note")).toContainText("N-bar: the average close of the last N candles.");
        await page.getByTestId("chart-chip-range").click();
        await expect(legend.getByTestId("legend-range")).toContainText("highest and lowest price of the last 20 bars");
        await expect(legend.getByTestId("legend-avg-5")).toContainText("5-bar");
        await page.screenshot({ path: testInfo.outputPath(`technicals-legend-${w}-${l}.png`) });
        expect(await noSideways(page)).toBe(true);
        await followTo(page, legend.getByTestId("learn-more-averages"), "averages");
        await page.goBack();
        await page.getByTestId("tech-chart").waitFor();
        await page.getByTestId("chart-chip-range").isVisible();
        await followTo(page, page.getByTestId("tech-averages").getByTestId("learn-more-averages"), "averages");
        await page.goBack();
        await page.getByTestId("tech-chart").waitFor();
        await followTo(page, page.getByTestId("tech-watch").getByTestId("learn-more-range-20"), "range-20");
        await page.goBack();
        await page.getByTestId("tech-chart").waitFor();
        await followTo(page, page.getByTestId("tech-pivots").getByTestId("learn-more-pivots"), "pivots");
        await expect(page.getByTestId("faq-pivots")).toContainText("PP = (High + Low + Close) ÷ 3");
      });

      test("Trade chart: the Studies menu keeps one line each for the patterns, the averages and the volume note, and links to the answers", async ({ page }) => {
        await look(l)(page);
        await openTrade(page);
        await page.getByTestId("studies-button").click();
        const sheet = page.getByTestId("studies-sheet");
        await expect(sheet).toBeVisible();
        const rules = sheet.getByTestId("pattern-rules");
        await expect(rules).toContainText("not buy or sell signals");
        await expect(sheet).not.toContainText("No trend filter and no prediction");
        await expect(sheet.getByTestId("average-note")).toContainText("An N-bar average is the average close of the last N candles.");
        await expect(sheet.getByTestId("pivot-formula")).toContainText("pivots are worked out from one session");
        await expect(sheet.getByTestId("pivot-disclaimer")).toBeVisible();
        await followTo(page, rules.getByTestId("learn-more-candle-patterns"), "candle-patterns");
        await expect(page.getByTestId("faq-candle-patterns")).toContainText("a body of at most 10% of its range for a doji");
      });
    });
  }
}

test.describe("disclaimers", () => {
  test.use(phone(390, 844));
  test("a Learn more link is never the only way to a disclaimer: the educational line stays on the Buildup screen and is in the FAQ too", async ({ page }) => {
    await openApp(page, "/app/buildup", account(), async (p) => {
      await p.route("**/api/options-chain**", (r) => r.fulfill({ json: { ...chainFor(), underlying: "NIFTY" } }));
      await p.route("**/api/buildup-bars**", (r) => r.fulfill({ json: barsFor() }));
    });
    await page.getByTestId("oi-chart").waitFor();
    await expect(page.getByText("Educational data, not a recommendation.").first()).toBeVisible();
    await gotoHydrated(page, "/app/faq");
    await expect(page.getByTestId("faq-view")).toContainText("Educational data, not a recommendation");
  });
});
