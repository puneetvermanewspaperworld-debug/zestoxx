import { test, expect, type Page } from "@playwright/test";
import { account, lastPut, openApp, phone, recordAdded, sawAdded, screen, tick, typeKeepingFocus, type PortfolioBlob } from "./action-helpers";
import { gotoHydrated } from "./hydrate";

/**
 * The full screen that edits a price alert saved with the account (its address is ?act=alert&s=SYMBOL, and ?e=ID to edit one), and the list that opens it:
 * Explore → My alerts, the one list of every alert. New alerts are made on the setup screen (e2e/alerts-one-list.spec.ts), which saves a price level the
 * same way this screen always did.
 */
test.use(phone());

const alertRow = (o: Record<string, unknown> = {}) => ({ id: "a1", symbol: "RELIANCE", condition: "above", target: 1600, createdAt: "10:00:00 am", ...o });

/** the app, and then this screen's address (the older Set alert screen is still there for a saved link, and is what a list row's Edit opens) */
async function openScreen(page: Page, portfolio: PortfolioBlob = account()) {
  const m = await openApp(page, "/app/watchlist", portfolio);
  await gotoHydrated(page, "/app/watchlist?act=alert&s=RELIANCE");
  await page.getByTestId("app-content").waitFor();
  return m;
}

test.describe("set", () => {
  test("the screen shows the live price, the choice of side, the distance to the target and an honest note", async ({ page }) => {
    await openScreen(page);
    await expect(page).toHaveURL(/act=alert&s=RELIANCE/);
    await expect(page.getByTestId("action-label")).toHaveText("Set alert");
    await expect(page.getByTestId("paper-badge")).toBeVisible();
    await expect(page.getByTestId("strip-price")).toHaveText("₹1,500.00");
    await page.getByTestId("alert-target").fill("1650");
    await expect(page.getByTestId("alert-away")).toHaveText("10.00% above the live price");
    await page.getByTestId("cond-below").click();
    await page.getByTestId("alert-target").fill("1350");
    await expect(page.getByTestId("alert-away")).toHaveText("10.00% below the live price");
    await expect(page.getByTestId("alert-note")).toContainText("fires once");
    await expect(page.getByTestId("alert-note")).toContainText("while Zestoxx is open");
    await expect(page.getByTestId("alert-delete")).toHaveCount(0);
    // only the two sides the engine has
    await expect(page.getByRole("radiogroup", { name: "Condition" }).getByRole("radio")).toHaveCount(2);
  });

  test("a multi-digit target goes in one character at a time with the field keeping focus", async ({ page }) => {
    await openScreen(page);
    expect(await typeKeepingFocus(page, page.getByTestId("alert-target"), "1625.5")).toBe("1625.5");
  });

  test("an alert is set, saved with the account, listed in My alerts, fires once while the app is open, and then shows as triggered with the real price", async ({ page }) => {
    const { puts, px } = await openScreen(page);
    await page.getByTestId("alert-target").fill("1600");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-status")).toHaveText("Alert set");
    await expect(page.getByTestId("result-line")).toHaveText("Alert me when RELIANCE goes above ₹1,600.00");
    await expect.poll(() => lastPut(puts)?.alerts?.[0]).toMatchObject({ symbol: "RELIANCE", condition: "above", target: 1600 });
    await page.getByTestId("result-alert-list").click();
    await expect(page).toHaveURL(/\/app\/my-alerts$/);
    const mine = page.locator('[data-testid^="my-alert-"][data-source="account"]');
    await expect(mine).toHaveCount(1);
    await expect(mine).toContainText("Saved to your account");
    px.RELIANCE = 1610;
    await recordAdded(page);
    await tick(page);
    await sawAdded(page, /RELIANCE is now above ₹1,600/);
    await expect.poll(() => lastPut(puts)?.alerts, { timeout: 15_000 }).toEqual([]);
    // the account drops a fired alert, as it always did; this device keeps the record, with the real price, and lists it as triggered
    const fired = page.locator('[data-testid^="my-alert-"][data-source="account"][data-status="triggered"]');
    await expect(fired).toHaveCount(1);
    await expect(fired).toContainText("Your alert fired: RELIANCE is above ₹1,600.00, at ₹1,610.00.");
    await expect(fired).toContainText(/Fired at \d\d:\d\d on \d{1,2} Nov 2026 · price ₹1,610\.00/);
  });

  test("an empty or zero target, and a target the price has already passed, are refused with a message", async ({ page }) => {
    await openScreen(page);
    const err = page.getByTestId("alert-error");
    await page.getByTestId("action-submit").click();
    await expect(err).toHaveText("Enter a target price above 0.");
    await page.getByTestId("alert-target").fill("0");
    await page.getByTestId("action-submit").click();
    await expect(err).toHaveText("Enter a target price above 0.");
    await page.getByTestId("alert-target").fill("1400"); // above 1,400 is true already
    await page.getByTestId("action-submit").click();
    await expect(err).toContainText("The price is already at or above ₹1,400.00");
    await page.getByTestId("cond-below").click();
    await page.getByTestId("alert-target").fill("1600"); // below 1,600 is true already
    await page.getByTestId("action-submit").click();
    await expect(err).toContainText("The price is already at or below ₹1,600.00");
    await expect(page.getByTestId("result-status")).toHaveCount(0);
  });

  test("with no live price it says so, and still lets you set a target", async ({ page }) => {
    const { puts } = await openApp(page, "/app/watchlist", account(), async (p) => {
      await p.route("**/api/quotes**", (r) => r.fulfill({ json: { source: "live", quotes: { SLEEPY: { state: "none", prevClose: 88, name: "Sleepy" } } } }));
    });
    await gotoHydrated(page, "/app/watchlist?act=alert&s=SLEEPY");
    await page.getByTestId("app-content").waitFor();
    await expect(page.getByTestId("alert-no-price")).toContainText("No recent trades");
    await page.getByTestId("alert-target").fill("90");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-status")).toHaveText("Alert set");
    await expect.poll(() => lastPut(puts)?.alerts?.[0]).toMatchObject({ symbol: "SLEEPY", target: 90 });
  });
});

test.describe("the list, edit and delete", () => {
  test("the list opens the screen for Edit: filled in, the created time resets, and saving replaces it", async ({ page }) => {
    const { puts } = await openApp(page, "/app/my-alerts", account({ alerts: [alertRow()] }));
    await page.getByTestId("my-alert-edit-acct-live-a1").click();
    await expect(page).toHaveURL(/act=alert&s=RELIANCE&e=a1/);
    await expect(page.getByTestId("action-label")).toHaveText("Edit alert");
    await expect(page.getByTestId("alert-target")).toHaveValue("1600");
    await expect(page.getByTestId("alert-edit-note")).toContainText("the time it was created resets");
    await page.getByTestId("alert-target").fill("1700");
    await page.getByTestId("action-submit").click();
    await expect(page.getByTestId("result-status")).toHaveText("Alert saved (the old one was deleted)");
    await expect.poll(() => (lastPut(puts)?.alerts ?? []).map((a) => a.target)).toEqual([1700]);
    expect(lastPut(puts)?.alerts?.[0].id).not.toBe("a1");
    await page.getByTestId("result-alert-list").click();
    await expect(page).toHaveURL(/\/app\/my-alerts$/);
    await expect(page.locator('[data-testid^="my-alert-"][data-source="account"]')).toHaveCount(1);
    await expect(page.getByTestId("my-alerts-watching")).toContainText("₹1,700.00");
  });

  test("Delete this alert asks first, then it is gone from the list", async ({ page }) => {
    const { puts } = await openApp(page, "/app/my-alerts", account({ alerts: [alertRow()] }));
    await page.getByTestId("my-alert-edit-acct-live-a1").click();
    await page.getByTestId("alert-delete").click();
    await expect(page.getByTestId("result-status")).toHaveCount(0);
    await page.getByTestId("alert-delete-confirm").click();
    await expect(page.getByTestId("result-status")).toHaveText("Alert deleted");
    await expect.poll(() => (lastPut(puts)?.alerts ?? []).length).toBe(0);
    await page.getByTestId("result-alert-list").click();
    await expect(page.getByTestId("my-alerts-empty")).toBeVisible();
  });

  test("Delete on the list removes an alert at once", async ({ page }) => {
    const { puts } = await openApp(page, "/app/my-alerts", account({ alerts: [alertRow()] }));
    await page.getByTestId("my-alert-delete-acct-live-a1").click();
    await expect(page.getByTestId("my-alerts-empty")).toBeVisible();
    await expect.poll(() => (lastPut(puts)?.alerts ?? []).length).toBe(0);
  });

  test("New alert on the list picks a symbol and opens the one setup screen for it", async ({ page }) => {
    await openApp(page, "/app/my-alerts");
    await page.getByTestId("alert-symbol").selectOption("TCS");
    await page.getByTestId("alert-new").click();
    await expect(page.getByTestId("alert-setup")).toContainText("New alert · TCS");
    await expect(page.getByTestId("alert-setup-price")).toHaveText("Price now ₹4,200.00");
  });

  test("back closes the edit screen and the list is where it was; an edit address for an alert that is not set says so", async ({ page }) => {
    await openApp(page, "/app/my-alerts", account({ alerts: [alertRow()] }));
    await page.getByTestId("my-alert-edit-acct-live-a1").click();
    await expect(screen(page)).toBeVisible();
    await page.goBack();
    await expect(screen(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/app\/my-alerts$/);
    await expect(page.getByTestId("my-alerts")).toBeVisible();
    await gotoHydrated(page, "/app/orders?act=alert&s=RELIANCE&e=nope");
    await expect(page.getByTestId("alert-missing")).toContainText("no longer set");
  });
});
