import { test, expect, type Page } from "@playwright/test";
import { withTheme } from "./theme-helpers";
import { LANDING_SAMPLE } from "../lib/landing-sample";

/**
 * The account card on the landing page is an example, and says so: a visible "Example, not real data" chip; figures that add up
 * (total = cash + positions, P&L = positions worth minus their cost = total minus the starting cash); a market badge that follows the real state
 * of the market (open, closed, an exchange holiday); and nothing of anyone's real account (the page asks the server for none).
 */
const OPEN = "2026-11-11T08:20:00Z"; // Wed 11 Nov 2026, 13:50 IST
const SATURDAY = "2026-12-26T06:00:00Z"; // Sat 26 Dec 2026, 11:30 IST
const HOLIDAY = "2026-11-10T06:00:00Z"; // Tue 10 Nov 2026, 11:30 IST: Diwali-Balipratipada

const num = async (page: Page, id: string) => Number((await page.getByTestId(id).innerText()).replace(/[^0-9]/g, ""));

async function landing(page: Page, at: string) {
  await page.clock.install({ time: new Date(at) });
  await page.goto("/", { waitUntil: "domcontentloaded" }); // raw goto: the landing page has no app shell to wait for
  await page.getByTestId("landing-example").waitFor();
}

for (const [w, h] of [[360, 800], [390, 844]] as const) {
  for (const look of ["light", "dark", "colour-blind"] as const) {
    test(`${w}x${h}, ${look}: the card carries the Example chip, its figures add up and no account is asked for`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: w, height: h });
      await withTheme(page, look === "light" ? { mode: "light" } : look === "dark" ? { mode: "dark" } : { mode: "light", colourBlind: true });
      const asked: string[] = [];
      page.on("request", (r) => {
        const u = new URL(r.url());
        if (u.pathname.startsWith("/api/portfolio") || u.pathname.startsWith("/api/account")) asked.push(u.pathname);
      });
      await landing(page, OPEN);
      const chip = page.getByTestId("landing-example-chip");
      await expect(chip).toBeVisible();
      await expect(chip).toHaveText("Example, not real data");
      const frame = (await page.getByTestId("landing-example").boundingBox())!;
      const c = (await chip.boundingBox())!;
      expect(c.x).toBeGreaterThanOrEqual(frame.x);
      expect(c.x + c.width).toBeLessThanOrEqual(frame.x + frame.width + 0.5);
      expect(c.y).toBeLessThanOrEqual(frame.y + 20); // at the top of the frame, above every panel in it

      const total = await num(page, "landing-total");
      const cash = await num(page, "landing-cash");
      const worth = await num(page, "landing-positions-worth");
      const cost = await num(page, "landing-cost");
      const pnl = await num(page, "landing-pnl");
      expect(total, "total = cash + positions").toBe(cash + worth);
      expect(pnl, "P&L = positions worth - cost").toBe(worth - cost);
      expect(pnl, "P&L = total - starting cash").toBe(total - LANDING_SAMPLE.startingCash);
      expect(cash, "cash = starting cash - cost").toBe(LANDING_SAMPLE.startingCash - cost);
      expect(await num(page, "landing-positions")).toBe(LANDING_SAMPLE.positions);
      await expect(page.getByTestId("landing-example")).not.toContainText("Hi, Trader");

      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      expect(asked, "the landing page asks for no account").toEqual([]);
      await page.getByTestId("landing-example").screenshot({ path: testInfo.outputPath(`landing-example-${look}-${w}.png`) });
    });
  }
}

test.describe("the badge on the card is the real state of the market", () => {
  test("open: Market Open, green", async ({ page }) => {
    await landing(page, OPEN);
    const b = page.getByTestId("landing-market");
    await expect(b).toHaveText("Market Open");
    await expect(b).toHaveAttribute("data-open", "true");
  });
  test("a Saturday: Market Closed", async ({ page }) => {
    await landing(page, SATURDAY);
    const b = page.getByTestId("landing-market");
    await expect(b).toHaveText("Market Closed");
    await expect(b).toHaveAttribute("data-open", "false");
  });
  test("an exchange holiday says so", async ({ page }) => {
    await landing(page, HOLIDAY);
    const b = page.getByTestId("landing-market");
    await expect(b).toContainText("Closed");
    await expect(b).toContainText("Diwali");
    await expect(b).toHaveAttribute("data-open", "false");
  });
  test("it changes when the market closes while the page is open (the badge is refreshed, not fixed at load)", async ({ page }) => {
    await landing(page, "2026-11-11T09:59:30Z"); // 15:29:30 IST, a minute before the close
    await expect(page.getByTestId("landing-market")).toHaveText("Market Open");
    await page.clock.runFor(95_000);
    await expect(page.getByTestId("landing-market")).toHaveText("Market Closed");
  });
  test("the page as the server sends it has no badge at all (a cached page must never show a stale state)", async ({ request }) => {
    const html = await (await request.get("/")).text();
    expect(html).not.toContain('data-testid="landing-market"');
    expect(html).toContain("Example, not real data");
  });
});
