import { test, expect, type Page } from "@playwright/test";
import { mockMarket } from "./chart-helpers";
import { gotoHydrated, hydrated } from "./hydrate";

/**
 * The expiry and holiday calendar, with /api/expiry-calendar mocked at the network (no Upstox token needed). The dates are the ones the
 * feed would give on Fri 6 Nov 2026: Nifty's weekly expiry on Tue 10 Nov (Diwali-Balipratipada) and Tue 24 Nov (Guru Nanak) move to the Mondays
 * before them.
 */
const row = (id: string, name: string, kind: "index" | "stock", lot: number | null, expiries: string[] | null) => ({ id, name, kind, lot, expiries });
const ROWS = [
  row("NIFTY", "Nifty", "index", 65, ["2026-11-09", "2026-11-17", "2026-11-23", "2026-12-01", "2026-12-08"]),
  row("BANKNIFTY", "Bank Nifty", "index", 30, ["2026-11-24", "2026-12-29", "2027-01-27"]),
  row("SENSEX", "Sensex", "index", 20, ["2026-11-12", "2026-11-19", "2026-11-26"]),
  row("RELIANCE", "Reliance", "stock", 500, ["2026-11-24", "2026-12-29"]),
  row("SBIN", "SBI", "stock", null, null),
];

async function open(page: Page, today = "2026-11-06", rows: unknown[] = ROWS, source = "live") {
  await mockMarket(page);
  await page.route("**/api/expiry-calendar", (r) => r.fulfill({ json: { today, source, rows } }));
  await gotoHydrated(page, "/app/calendar");
  await hydrated(page.getByTestId("app-content"));
  const x = page.getByTestId("guest-notice-dismiss");
  if (await x.isVisible()) await x.click();
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("each underlying shows its next expiry, and Mon 9 Nov is marked as moved from Tue 10 Nov", async ({ page }) => {
    await open(page);
    const nifty = page.getByTestId("cal-row-NIFTY");
    await expect(nifty.getByTestId("cal-next")).toContainText("Mon 9 Nov");
    await expect(nifty.getByTestId("cal-next")).toContainText("in 3 days");
    await expect(nifty).toContainText("lot 65");
    await expect(nifty.getByTestId("cal-moved")).toHaveText("Moved from Tue 10 Nov: Diwali-Balipratipada.");
    // the later expiries follow, and the 23 Nov one is marked as moved too
    await expect(nifty.getByTestId("cal-then")).toHaveText(["Tue 17 Nov", "Mon 23 Nov · moved", "Tue 1 Dec"]);
    await expect(nifty).toContainText("Mon 23 Nov moved from Tue 24 Nov: Prakash Gurpurb Sri Guru Nanak Dev.");
    // an expiry on an ordinary day has no note
    const sensex = page.getByTestId("cal-row-SENSEX");
    await expect(sensex.getByTestId("cal-next")).toContainText("Thu 12 Nov");
    await expect(sensex.getByTestId("cal-moved")).toHaveCount(0);
    await expect(page.getByTestId("cal-row-BANKNIFTY").getByTestId("cal-next")).toContainText("Tue 24 Nov");
  });

  test("an underlying the feed has no expiries for says so, and no date is made up for it", async ({ page }) => {
    await open(page);
    const sbin = page.getByTestId("cal-row-SBIN");
    await expect(sbin.getByTestId("cal-unavailable")).toHaveText("Expiries not available");
    await expect(sbin.getByTestId("cal-next")).toHaveCount(0);
    await expect(sbin).not.toContainText(/\d{1,2} (Nov|Dec|Jan)/);
  });

  test("the fold lists every expiry beyond the first few", async ({ page }) => {
    await open(page);
    const fold = page.getByTestId("cal-row-NIFTY").locator("details");
    await expect(fold.locator("summary")).toHaveText("All 5 expiries");
    expect((await fold.locator("summary").boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await fold.locator("summary").click();
    await expect(fold).toContainText("Tue 8 Dec");
  });

  test("the holidays after today are listed, the Muhurat session is a special session, and earlier ones are folded away", async ({ page }) => {
    await open(page);
    const up = page.getByTestId("cal-upcoming");
    await expect(up.getByTestId("cal-day-2026-11-08")).toContainText("Special session 14:20–15:40 IST");
    await expect(up.getByTestId("cal-day-2026-11-08")).toContainText("Diwali Laxmi Pujan");
    await expect(up.getByTestId("cal-day-2026-11-10")).toContainText("Diwali-Balipratipada");
    await expect(up.getByTestId("cal-day-2026-11-10")).toContainText("Exchange closed");
    await expect(up.getByTestId("cal-day-2026-12-25")).toContainText("Christmas");
    await expect(up.getByTestId("cal-day-2026-11-24")).toContainText("Prakash Gurpurb");
    await expect(up.getByTestId("cal-day-2026-10-20")).toHaveCount(0);
    const past = page.getByTestId("cal-past");
    await expect(past.locator("summary")).toContainText("Earlier this year (16)");
    await past.locator("summary").click();
    await expect(past.getByTestId("cal-day-2026-10-20")).toContainText("Dussehra");
    await expect(past.getByTestId("cal-day-2026-02-15")).toContainText("Falls on a Sunday: no weekday is lost");
  });

  test("the 2027 holidays follow the 2026 ones, with their year, and the Muhurat day says its timings are not announced", async ({ page }) => {
    await open(page);
    const up = page.getByTestId("cal-upcoming");
    await expect(up.getByTestId("cal-day-2027-01-26")).toContainText("Tue 26 Jan 2027");
    await expect(up.getByTestId("cal-day-2027-01-26")).toContainText("Republic Day");
    await expect(up.getByTestId("cal-day-2027-03-06")).toContainText("Falls on a Saturday: no weekday is lost");
    await expect(up.getByTestId("cal-day-2026-12-25")).toContainText("Fri 25 Dec");
    await expect(up.locator('[data-testid^="cal-day-2027-"]')).toHaveCount(19);
    const muhurat = up.getByTestId("cal-day-2027-10-29");
    await expect(muhurat).toContainText("Diwali Laxmi Pujan");
    await expect(muhurat.getByTestId("cal-note")).toContainText("timings have not been announced yet");
    await expect(muhurat).not.toContainText("Special session");
    await expect(page.getByTestId("cal-past").locator("summary")).toContainText("Earlier this year (16)");
  });

  test("an expiry in 2027 is checked against the 2027 list: the Tuesday before Republic Day moves to the Monday", async ({ page }) => {
    await open(page, "2026-12-30", [row("NIFTY", "Nifty", "index", 65, ["2027-01-05", "2027-01-12", "2027-01-19", "2027-01-25"])]);
    const nifty = page.getByTestId("cal-row-NIFTY");
    await expect(nifty.getByTestId("cal-next")).toContainText("Tue 5 Jan 2027");
    await expect(nifty.getByTestId("cal-then")).toHaveText(["Tue 12 Jan 2027", "Tue 19 Jan 2027", "Mon 25 Jan 2027 · moved"]);
    await expect(nifty).toContainText("moved from Tue 26 Jan: Republic Day");
  });

  test("the page says which years the holiday list covers, and when it was checked", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("cal-coverage")).toContainText("list for 2026 and 2027");
    await expect(page.getByTestId("cal-coverage")).toContainText("26 Dec 2026");
    await expect(page.getByTestId("cal-coverage")).toContainText("Dates in other years are not listed");
  });

  test("in a year the list does not cover, no holiday is shown as upcoming and the page says why", async ({ page }) => {
    await open(page, "2028-01-03", [row("NIFTY", "Nifty", "index", 65, ["2028-01-04", "2028-01-11", "2028-01-18", "2028-01-25"])]);
    await expect(page.getByTestId("cal-none-upcoming")).toContainText("does not cover this year");
    await expect(page.getByTestId("cal-coverage")).toContainText("outside those years");
    await expect(page.getByTestId("cal-row-NIFTY").getByTestId("cal-next")).toContainText("Tue 4 Jan");
    await expect(page.getByTestId("cal-moved")).toHaveCount(0);
  });

  test("an expiry in the next year shows its year, and is not checked against a holiday list that does not cover it", async ({ page }) => {
    await open(page, "2027-12-30", [row("NIFTY", "Nifty", "index", 65, ["2028-01-04", "2028-01-11", "2028-01-18"])]);
    await expect(page.getByTestId("cal-row-NIFTY").getByTestId("cal-next")).toContainText("Tue 4 Jan 2028");
    await expect(page.getByTestId("cal-moved")).toHaveCount(0);
    await expect(page.getByTestId("cal-onholiday")).toHaveCount(0);
  });

  test("with no expiry feed, no dates are shown at all, and the holidays still are", async ({ page }) => {
    await open(page, "2026-11-06", ROWS.map((r) => ({ ...r, lot: null, expiries: null })), "unavailable");
    await expect(page.getByTestId("cal-no-feed")).toContainText("not estimated");
    await expect(page.locator('[data-testid^="cal-row-"]')).toHaveCount(0);
    await expect(page.getByTestId("cal-upcoming")).toBeVisible();
  });

  test("when the request itself fails the page says so and still shows the holidays", async ({ page }) => {
    await mockMarket(page);
    await page.route("**/api/expiry-calendar", (r) => r.fulfill({ status: 500, json: {} }));
    await gotoHydrated(page, "/app/calendar");
    await expect(page.getByTestId("cal-failed")).toBeVisible();
    await expect(page.getByTestId("cal-holidays")).toBeVisible();
  });

  test("nothing scrolls sideways", async ({ page }) => {
    await open(page);
    await page.getByTestId("cal-row-NIFTY").locator("summary").click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });
});

test.describe("on a wide screen", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("the sidebar has the page, and the indices sit in two columns", async ({ page }) => {
    await mockMarket(page);
    await page.route("**/api/expiry-calendar", (r) => r.fulfill({ json: { today: "2026-11-06", source: "live", rows: ROWS } }));
    await gotoHydrated(page, "/app/dashboard");
    await hydrated(page.getByTestId("app-content"));
    await page.getByRole("link", { name: "Expiry calendar", exact: true }).click();
    await expect(page).toHaveURL(/\/app\/calendar$/);
    await expect(page.getByTestId("cal-row-NIFTY")).toBeVisible();
    const a = (await page.getByTestId("cal-row-NIFTY").boundingBox())!;
    const b = (await page.getByTestId("cal-row-BANKNIFTY").boundingBox())!;
    expect(Math.abs(a.y - b.y)).toBeLessThan(2);
    expect(b.x).toBeGreaterThan(a.x + a.width - 2);
  });
});
