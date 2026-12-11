import { expect, test, type Page } from "@playwright/test";
import { account, lastPut, openApp, openSheet, phone, recordAdded, sawAdded, tick, type PortfolioBlob } from "./action-helpers";
import { gotoHydrated } from "./hydrate";
import { candlesFor, dailyScenario } from "./technicals-fixtures";

/**
 * One list of alerts, one way to make one. Explore → My alerts lists BOTH kinds (the price alerts saved with the account, and the alerts of this device),
 * each labelled with where it is kept and each with only the actions it can do; the one setup screen, from a symbol's sheet, the Technicals page and the
 * list, offers every type and says where each is kept; Orders → Alerts and the old Alerts address lead to the list; a fired alert of either kind is in the
 * same triggered section with the real price and time, and the Explore badge counts both. No new network call, no new table.
 */
const KEY = "zestoxx:alerts:v1";
const ACCOUNT_ALERT = { id: "a1", symbol: "RELIANCE", condition: "above", target: 1600, createdAt: "10:00:00 am" };
const DEVICE_SEED = [
  { id: "d1", symbol: "TCS", createdAt: 3, status: "active", seen: true, spec: { kind: "level", side: "above", level: 4300 } },
  { id: "d2", symbol: "RELIANCE", createdAt: 2, status: "paused", seen: true, spec: { kind: "sma", pair: "50-200", side: "below", frame: "15m", armedT: null } },
  { id: "d3", symbol: "RELIANCE", createdAt: 1, status: "triggered", seen: true, spec: { kind: "breakout", dir: "up", frame: "1D", armedT: 1 }, fired: { at: Date.UTC(2026, 10, 11, 8, 30), price: 1040, text: "Your alert fired: on RELIANCE, a bar closed above the prior 20-bar high (₹1,024.00) on the 11 Nov 2026 bar (close ₹1,040.00).", barT: 2 } },
];

const stored = (page: Page) => page.evaluate((k) => JSON.parse(window.localStorage.getItem(k) ?? "[]") as Record<string, unknown>[], KEY);
const seedDevice = (page: Page, seed: unknown[]) => page.addInitScript(([k, v]) => !window.localStorage.getItem(k) && window.localStorage.setItem(k, v), [KEY, JSON.stringify(seed)] as const);
const rows = (page: Page) => page.locator('[data-testid^="my-alert-"][data-status]');
const buttons = async (page: Page, rowId: string) =>
  (await page.getByTestId(rowId).locator("button").evaluateAll((els) => els.map((e) => (e.getAttribute("data-testid") ?? "").replace(/^my-alert-/, "").replace(/-(dev|acct)-.*$/, "")))).sort();

async function setUp(page: Page, path: string, portfolio: PortfolioBlob = account()) {
  const seen: { path: string; method: string }[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/")) seen.push({ path: u.pathname, method: r.method() });
  });
  const mocked = await openApp(page, path, portfolio);
  return { ...mocked, seen };
}

const TYPES = ["level", "move", "sma-5-20", "sma-50-200", "rsi", "breakout"] as const;

test.describe("phone, 390", () => {
  test.use(phone(390, 844));

  test("both kinds are in one list, each labelled, each with only the actions it can do", async ({ page }) => {
    await seedDevice(page, DEVICE_SEED);
    await setUp(page, "/app/my-alerts", account({ alerts: [ACCOUNT_ALERT] }));
    await expect(rows(page)).toHaveCount(4);

    const account1 = page.getByTestId("my-alert-acct-live-a1");
    await expect(account1).toHaveAttribute("data-source", "account");
    await expect(page.getByTestId("my-alert-source-acct-live-a1")).toHaveText("Saved to your account");
    await expect(account1).toContainText("Alert me when the price goes above ₹1,600.00.");
    await expect(account1).toContainText(/Now ₹1,500\.00/);
    // the account has no pause: it is not offered (and nothing is faked)
    expect(await buttons(page, "my-alert-acct-live-a1")).toEqual(["delete", "edit"]);

    for (const [id, status, actions] of [
      ["dev-d1", "active", ["delete", "pause"]],
      ["dev-d2", "paused", ["delete", "resume"]],
      ["dev-d3", "triggered", ["delete", "rearm"]],
    ] as const) {
      await expect(page.getByTestId(`my-alert-${id}`)).toHaveAttribute("data-source", "device");
      await expect(page.getByTestId(`my-alert-${id}`)).toHaveAttribute("data-status", status);
      await expect(page.getByTestId(`my-alert-source-${id}`)).toHaveText("This device only");
      expect(await buttons(page, `my-alert-${id}`), id).toEqual([...actions]);
    }
    // one waiting section and one triggered section
    await expect(page.getByTestId("my-alerts-watching").locator("li")).toHaveCount(3);
    await expect(page.getByTestId("my-alerts-triggered").locator("li")).toHaveCount(1);
    await expect(page.getByTestId("my-alerts-only-open")).toHaveText("Alerts fire only while Zestoxx is open.");
  });

  test("the actions work: delete an account alert, pause and resume and delete a device one; storage of each kind changes only the kind touched", async ({ page }) => {
    await seedDevice(page, DEVICE_SEED);
    const { puts } = await setUp(page, "/app/my-alerts", account({ alerts: [ACCOUNT_ALERT] }));
    await page.getByTestId("my-alert-pause-dev-d1").click();
    await expect(page.getByTestId("my-alert-dev-d1")).toHaveAttribute("data-status", "paused");
    await page.getByTestId("my-alert-resume-dev-d1").click();
    await expect(page.getByTestId("my-alert-dev-d1")).toHaveAttribute("data-status", "active");
    await page.getByTestId("my-alert-delete-dev-d2").click();
    await expect(rows(page)).toHaveCount(3);
    expect((await stored(page)).map((a) => a.id).sort()).toEqual(["d1", "d3"]);
    expect(lastPut(puts)?.alerts ?? [ACCOUNT_ALERT], "a device alert never goes to the account").toHaveLength(1);
    await page.getByTestId("my-alert-delete-acct-live-a1").click();
    await expect(rows(page)).toHaveCount(2);
    await expect.poll(() => lastPut(puts)?.alerts).toEqual([]);
    expect((await stored(page)).map((a) => a.id).sort(), "an account alert never touches this device's list").toEqual(["d1", "d3"]);
    // re-arm a fired device alert
    await page.getByTestId("my-alert-rearm-dev-d3").click();
    await expect(page.getByTestId("my-alert-dev-d3")).toHaveAttribute("data-status", "active");
  });

  test("the one setup screen offers all six types and says, for each, where it is kept and what that means", async ({ page }) => {
    await setUp(page, "/app/my-alerts");
    await page.getByTestId("alert-new").click();
    const setup = page.getByTestId("alert-setup");
    await expect(setup.getByTestId("alert-type").getByRole("radio")).toHaveCount(6);
    for (const t of TYPES) {
      await page.getByTestId(`alert-opt-${t}`).click();
      const storage = page.getByTestId("alert-setup-storage");
      if (t === "level") {
        await expect(storage).toHaveText("Saved to your account");
        await expect(storage).toHaveAttribute("data-storage", "account");
        await expect(page.getByTestId("alert-setup-note")).toHaveText("Saved to your account. It is there on every device you sign in on, and it is checked only while Zestoxx is open.");
      } else {
        await expect(storage).toHaveText("This device only");
        await expect(storage).toHaveAttribute("data-storage", "device");
        await expect(page.getByTestId("alert-setup-note")).toHaveText("This device only. Alerts work only while Zestoxx is open on this device.");
      }
    }
  });

  test("a price level is saved with the account (as Set alert always was); every other type stays on this device; both land in the list with the right label", async ({ page }) => {
    const { puts } = await setUp(page, "/app/watchlist");
    await openSheet(page, "RELIANCE");
    await expect(page.getByTestId("sheet-more-alerts"), "one way to make an alert: the second button is gone").toHaveCount(0);
    await page.getByTestId("sheet-alert").click();
    // a level the price has passed is refused, not fired at once
    await page.getByTestId("alert-level").fill("1400");
    await page.getByTestId("alert-create").click();
    await expect(page.getByTestId("alert-setup-error")).toContainText("already at or above ₹1,400.00, so this would fire at once");
    await page.getByTestId("alert-level").fill("1600");
    await page.getByTestId("alert-create").click();
    await expect(page.getByTestId("alert-setup")).toHaveCount(0);
    await expect.poll(() => lastPut(puts)?.alerts?.[0]).toMatchObject({ symbol: "RELIANCE", condition: "above", target: 1600 });
    expect(await stored(page), "a price level is not kept on the device").toEqual([]);

    await page.getByTestId("sheet-alert").click();
    await page.getByTestId("alert-opt-move").click();
    await page.getByTestId("alert-pct").fill("2");
    await page.getByTestId("alert-create").click();
    await expect(page.getByTestId("alert-setup")).toHaveCount(0);
    const [move] = await stored(page);
    expect(move).toMatchObject({ symbol: "RELIANCE", status: "active", spec: { kind: "move", pct: 2 } });
    expect(lastPut(puts)?.alerts, "a device alert is not sent to the account").toHaveLength(1);
    await page.getByTestId("sheet-close").click();

    // the account side of the mock answers with what was last saved, as the server would
    await page.route("**/api/portfolio", (r) => (r.request().method() === "GET" ? r.fulfill({ json: lastPut(puts) ?? account() }) : r.fallback()));
    await gotoHydrated(page, "/app/my-alerts");
    await expect(rows(page)).toHaveCount(2);
    await expect(page.locator('[data-source="account"][data-status]')).toHaveCount(1);
    await expect(page.locator('[data-source="device"][data-status]')).toHaveCount(1);
  });

  test("the Technicals page opens the same screen, with the same six types", async ({ page }) => {
    await openApp(page, "/app/technicals/RELIANCE", account(), async (p) => {
      await candlesFor(p, () => dailyScenario("2026-11-11"));
    });
    await expect(page.getByTestId("tech-freshness")).toBeVisible();
    await page.getByTestId("tech-alert-open").click();
    await expect(page.getByTestId("alert-type").getByRole("radio")).toHaveCount(6);
    await page.getByTestId("alert-opt-level").click();
    await expect(page.getByTestId("alert-setup-storage")).toHaveText("Saved to your account");
    await page.getByTestId("alert-opt-breakout").click();
    await expect(page.getByTestId("alert-setup-storage")).toHaveText("This device only");
    await expect(page.getByTestId("alert-setup-where")).toContainText("cannot fire while that page is shut");
  });

  test("the old entry points lead to the one list: Orders → Alerts, an old Orders link, and the old Alerts address", async ({ page }) => {
    await setUp(page, "/app/orders", account({ alerts: [ACCOUNT_ALERT] }));
    await expect(page.getByRole("tab")).toHaveText(["Open", "Executed", "GTT", "Baskets", "SIPs", "Alerts"]);
    await page.getByTestId("orders-tab-alerts").click();
    await expect(page).toHaveURL(/\/app\/my-alerts$/);
    await expect(page.getByTestId("my-alert-acct-live-a1")).toBeVisible();

    await gotoHydrated(page, "/app/orders?tab=alerts");
    await expect(page).toHaveURL(/\/app\/my-alerts$/);
    await expect(page.getByTestId("my-alert-acct-live-a1")).toBeVisible();

    await gotoHydrated(page, "/app/alerts");
    await expect(page).toHaveURL(/\/app\/my-alerts$/);
    await expect(page.getByTestId("my-alert-acct-live-a1")).toBeVisible();
    // the old address of the Orders badge is not the place for alerts any more: it counts open orders only
    await expect(page.getByTestId("nav-orders-badge")).toHaveCount(0);
  });

  test("a fired alert of either kind is in the same triggered section with the real price and time, the Explore badge counts both, and a fired account alert can be set again", async ({ page }) => {
    await seedDevice(page, [{ id: "d1", symbol: "TCS", createdAt: 3, status: "active", seen: true, spec: { kind: "level", side: "above", level: 4300 } }]);
    const { px, puts } = await setUp(page, "/app/watchlist", account({ alerts: [ACCOUNT_ALERT] }));
    await recordAdded(page);
    px.RELIANCE = 1610;
    px.TCS = 4310;
    await tick(page);
    await sawAdded(page, /RELIANCE is now above ₹1,600/);
    await sawAdded(page, /Your alert fired: TCS is above ₹4,300\.00, at ₹4,310\.00\./);
    await expect.poll(() => lastPut(puts)?.alerts, { timeout: 15_000 }).toEqual([]);

    await expect(page.getByTestId("nav-explore-badge")).toHaveAttribute("aria-label", "2 alerts fired");
    await page.getByTestId("nav-explore").click();
    await expect(page.getByTestId("explore-my-alerts-badge")).toHaveText("2");
    await page.getByTestId("explore-my-alerts").click();
    await expect(page).toHaveURL(/\/app\/my-alerts$/);
    const triggered = page.getByTestId("my-alerts-triggered");
    await expect(triggered.locator("li")).toHaveCount(2);
    await expect(triggered.locator('[data-source="account"]')).toContainText("Your alert fired: RELIANCE is above ₹1,600.00, at ₹1,610.00.");
    await expect(triggered.locator('[data-source="account"]')).toContainText("Saved to your account");
    await expect(triggered.locator('[data-source="account"]')).toContainText("Removed from your account when it fired. This record of it is kept on this device only.");
    await expect(triggered.locator('[data-source="device"]')).toContainText("Your alert fired: TCS is above ₹4,300.00, at ₹4,310.00.");
    await expect(triggered.locator('[data-source="device"]')).toContainText("This device only");
    for (const li of await triggered.locator("li").all()) await expect(li).toContainText(/Fired at \d\d:\d\d on \d{1,2} Nov 2026 · price ₹/);
    await expect(page.getByTestId("nav-explore-badge")).toHaveCount(0); // looked at

    // the record keeps the real price it fired at
    const rec = (await stored(page)).find((a) => a.via === "account") as { fired: { price: number; at: number } };
    expect(rec.fired.price).toBe(1610);
    expect(rec.fired.at).toBeGreaterThan(0);
    // survives a reload (the account side of the mock answers with what was last saved)
    await page.route("**/api/portfolio", (r) => (r.request().method() === "GET" ? r.fulfill({ json: lastPut(puts) ?? account() }) : r.fallback()));
    await gotoHydrated(page, "/app/my-alerts");
    await expect(page.getByTestId("my-alerts-triggered").locator("li")).toHaveCount(2);

    // set the account alert again: refused while the price is still past the level, allowed once it is back
    await page.locator('[data-testid^="my-alert-rearm-acct-"]').click();
    await expect(page.locator('[data-testid^="my-alert-note-acct-"]')).toContainText("would fire at once");
    px.RELIANCE = 1500;
    await tick(page);
    await page.locator('[data-testid^="my-alert-rearm-acct-"]').click();
    await expect(page.locator('[data-source="account"][data-status="active"]')).toHaveCount(1);
    await expect(page.getByTestId("my-alerts-triggered").locator("li")).toHaveCount(1);
    await expect.poll(() => lastPut(puts)?.alerts?.[0]).toMatchObject({ symbol: "RELIANCE", condition: "above", target: 1600 });
  });

  test("nothing fires without a real price: an account alert for a symbol with no quote stays watching, and says so", async ({ page }) => {
    const { puts } = await setUp(page, "/app/my-alerts", account({ alerts: [{ id: "n1", symbol: "INFY", condition: "above", target: 1, createdAt: "10:00:00 am" }] }));
    await recordAdded(page);
    await tick(page);
    await tick(page);
    await expect(page.getByTestId("my-alert-acct-live-n1")).toHaveAttribute("data-status", "active");
    await expect(page.getByTestId("my-alert-now-acct-live-n1")).toHaveText("No live price now");
    await expect(page.getByTestId("my-alerts-triggered")).toHaveCount(0);
    expect(await page.evaluate(() => ((window as unknown as { __added?: string[] }).__added ?? []).join(" ").match(/is now above|Your alert fired/g) ?? [])).toEqual([]);
    expect((await stored(page)).filter((a) => a.via === "account")).toEqual([]);
    expect(lastPut(puts)?.alerts ?? [{}]).toHaveLength(1);
  });

  test("alerts of both kinds survive a reload, and the list asks the market for nothing", async ({ page }) => {
    await seedDevice(page, DEVICE_SEED);
    const { seen } = await setUp(page, "/app/my-alerts", account({ alerts: [ACCOUNT_ALERT] }));
    await page.getByTestId("alert-new").click();
    for (const t of TYPES) await page.getByTestId(`alert-opt-${t}`).click();
    await page.getByTestId("alert-opt-move").click();
    await page.getByTestId("alert-create").click();
    await page.getByTestId("my-alert-pause-dev-d1").click();
    await page.getByTestId("my-alert-resume-dev-d1").click();
    await page.getByTestId("my-alert-delete-dev-d2").click();
    await gotoHydrated(page, "/app/my-alerts");
    await expect(rows(page)).toHaveCount(4); // the account one, d1, d3 and the new move
    await expect(page.locator('[data-source="account"][data-status]')).toHaveCount(1);
    await expect(page.locator('[data-source="device"][data-status]')).toHaveCount(3);
    // nothing named an alert, a push, a subscription or a broker; the only thing the app wrote to a server was its own portfolio save
    expect(seen.filter((s) => /alert|push|notif|subscri|upstox/i.test(s.path)), "no alert, push or broker endpoint").toEqual([]);
    expect(seen.filter((s) => s.method !== "GET" && s.path !== "/api/portfolio")).toEqual([]);
  });
});

/* ------------------------------------------------------- mobile audit ---- */
for (const [w, h] of [[360, 780], [390, 844]] as const) {
  test.describe(`audit at ${w}`, () => {
    test.use(phone(w, h));

    test("the list with both kinds fits: nothing sideways, every control 43.5 px or more, a label on every row, plain wording", async ({ page }) => {
      await seedDevice(page, [{ id: "acct-9", symbol: "INFY", createdAt: 4, status: "triggered", seen: true, via: "account", spec: { kind: "level", side: "below", level: 1400 }, fired: { at: Date.UTC(2026, 10, 11, 9, 5), price: 1395.5, text: "Your alert fired: INFY is below ₹1,400.00, at ₹1,395.50." } }, ...DEVICE_SEED]);
      await setUp(page, "/app/my-alerts", account({ alerts: [ACCOUNT_ALERT] }));
      await expect(rows(page)).toHaveCount(5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll").toBe(true);
      for (const c of await page.getByTestId("my-alerts").locator("button, a, select").all()) {
        if (!(await c.isVisible())) continue;
        expect((await c.boundingBox())!.height, (await c.getAttribute("data-testid")) ?? (await c.innerText())).toBeGreaterThanOrEqual(43.5);
      }
      for (const li of await rows(page).all()) {
        const id = (await li.getAttribute("data-testid"))!.replace(/^my-alert-/, "");
        await expect(page.getByTestId(`my-alert-source-${id}`)).toHaveText(/^(Saved to your account|This device only)$/);
        const box = (await li.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(w + 0.5);
      }
      const text = (await page.getByTestId("my-alerts").innerText()).toLowerCase();
      expect(text).not.toMatch(/\b(buy|sell|entry|target|recommend(?!ation))/);
    });

    test("the setup screen fits for every type: nothing sideways, every control 43.5 px or more, the storage line in view, plain wording", async ({ page }) => {
      await setUp(page, "/app/watchlist");
      await openSheet(page, "RELIANCE");
      await page.getByTestId("sheet-alert").click();
      const dialog = page.getByTestId("alert-setup");
      for (const t of TYPES) {
        await page.getByTestId(`alert-opt-${t}`).click();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${t}: no sideways scroll`).toBe(true);
        const box = (await dialog.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(w + 0.5);
        for (const c of await dialog.locator("button, input, select").all()) {
          if (!(await c.isVisible())) continue;
          expect((await c.boundingBox())!.height, `${t}: ${await c.getAttribute("data-testid")}`).toBeGreaterThanOrEqual(43.5);
        }
        await expect(page.getByTestId("alert-setup-storage")).toBeVisible();
        const text = (await dialog.innerText()).toLowerCase();
        expect(text, `${t}: wording`).not.toMatch(/\b(buy|sell|entry|target|recommend(?!ation))/);
      }
    });
  });
}
