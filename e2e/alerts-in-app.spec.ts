import { expect, test, type Page } from "@playwright/test";
import { account, openApp, openSheet, phone, recordAdded, sawAdded, tick } from "./action-helpers";
import { gotoHydrated } from "./hydrate";
import { candlesFor, dailyScenario, dayMs, mk, type Row } from "./technicals-fixtures";

/**
 * The alerts of this device: made from a symbol's sheet or from its Technicals page, listed in one place (Explore → My alerts), checked while Zestoxx is
 * open and the tab is in view, fired once with the real price and time, kept in this browser only, and asking the market for nothing.
 */
const KEY = "zestoxx:alerts:v1";
const stored = (page: Page) => page.evaluate((k) => JSON.parse(window.localStorage.getItem(k) ?? "[]") as Record<string, unknown>[], KEY);
const firedCount = (page: Page) => page.evaluate(() => (((window as unknown as { __added?: string[] }).__added ?? []).join(" ").match(/Your alert fired/g) ?? []).length);

async function setUp(page: Page, path = "/app/watchlist") {
  const seen: { path: string; method: string }[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/")) seen.push({ path: u.pathname, method: r.method() });
  });
  const mocked = await openApp(page, path, account());
  return { ...mocked, seen };
}

async function makeFromSheet(page: Page, pick: (page: Page) => Promise<void>) {
  await openSheet(page, "RELIANCE");
  await page.getByTestId("sheet-more-alerts").click();
  await expect(page.getByTestId("alert-setup")).toBeVisible();
  await pick(page);
  await page.getByTestId("alert-create").click();
  await expect(page.getByTestId("alert-setup")).toHaveCount(0);
  await page.getByTestId("sheet-close").click();
}

const level = (side: "above" | "below", value: string) => async (page: Page) => {
  await page.getByTestId("alert-opt-level").click();
  await page.getByTestId(`alert-side-${side}`).click();
  await page.getByTestId("alert-level").fill(value);
};

const goMyAlerts = async (page: Page) => {
  await page.getByTestId("nav-explore").click();
  await page.getByTestId("explore-my-alerts").click();
  await expect(page).toHaveURL(/\/app\/my-alerts$/);
};

test.describe("phone, 390", () => {
  test.use(phone(390, 844));

  test("a level alert: made from the symbol sheet, listed, fires once with the real price and time, badge, re-arm, pause, resume, delete, and nothing asked of the market", async ({ page }) => {
    const { px, seen } = await setUp(page);
    await recordAdded(page);

    // the sheet: where and when alerts work, said plainly, before anything is set
    await openSheet(page, "RELIANCE");
    expect((await page.getByTestId("sheet-more-alerts").boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await page.getByTestId("sheet-more-alerts").click();
    await expect(page.getByTestId("alert-setup-note")).toHaveText("Alerts work only while Zestoxx is open on this device.");
    await expect(page.getByTestId("alert-setup-price")).toHaveText("Price now ₹1,500.00");
    await expect(page.getByTestId("alert-setup-where")).toContainText("prices Zestoxx is already loading");
    await page.getByTestId("alert-opt-level").click();
    await page.getByTestId("alert-level").fill("1400"); // above 1,400 is true already: refused, not fired at once
    await page.getByTestId("alert-create").click();
    await expect(page.getByTestId("alert-setup-error")).toContainText("already at or above ₹1,400.00, so this would fire at once");
    expect(await stored(page)).toEqual([]);
    await page.getByTestId("alert-level").fill("1600");
    await page.getByTestId("alert-create").click();
    await expect(page.getByTestId("alert-setup")).toHaveCount(0);
    await sawAdded(page, /Alert set on RELIANCE: when the price goes above ₹1,600\.00\./);
    await page.getByTestId("sheet-close").click();

    // kept on this device, in this browser's storage
    const [made] = await stored(page);
    expect(made).toMatchObject({ symbol: "RELIANCE", status: "active", spec: { kind: "level", side: "above", level: 1600 } });

    // the price crosses the level while the app is open: it fires once
    px.RELIANCE = 1610;
    await tick(page);
    await sawAdded(page, /Your alert fired: RELIANCE is above ₹1,600\.00, at ₹1,610\.00\./);
    await tick(page);
    await tick(page);
    expect(await firedCount(page), "one message, however long the price stays past the level").toBe(1);

    // the badge: on the Explore tab and on its My alerts tile, until the list is looked at
    await expect(page.getByTestId("nav-explore-badge")).toHaveAttribute("aria-label", "1 alert fired");
    await page.getByTestId("nav-explore").click();
    await expect(page.getByTestId("explore-my-alerts-badge")).toHaveText("1");
    await page.getByTestId("explore-my-alerts").click();
    await expect(page).toHaveURL(/\/app\/my-alerts$/);
    const row = page.locator('[data-testid^="my-alert-"][data-status]');
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute("data-status", "triggered");
    await expect(page.getByTestId("my-alerts-only-open")).toHaveText("Alerts work only while Zestoxx is open on this device.");
    const fired = page.locator('[data-testid^="my-alert-fired-"]');
    await expect(fired).toContainText("Your alert fired: RELIANCE is above ₹1,600.00, at ₹1,610.00.");
    await expect(fired).toContainText(/Fired at \d\d:\d\d on \d{1,2} Nov 2026 · price ₹1,610\.00/);
    await expect(page.getByTestId("nav-explore-badge")).toHaveCount(0); // looked at
    const fromStore = (await stored(page))[0] as { fired: { price: number; at: number } };
    expect(fromStore.fired.price).toBe(1610);
    expect(fromStore.fired.at).toBeGreaterThan(0);

    // re-arm: refused while the price is still past the level, allowed once it is back
    await page.locator('[data-testid^="my-alert-rearm-"]').click();
    await expect(page.locator('[data-testid^="my-alert-note-"]')).toContainText("would fire at once");
    await expect(row).toHaveAttribute("data-status", "triggered");
    px.RELIANCE = 1500;
    await tick(page);
    await page.locator('[data-testid^="my-alert-rearm-"]').click();
    await expect(row).toHaveAttribute("data-status", "active");
    await expect(page.locator('[data-testid^="my-alert-note-"]')).toHaveCount(0);

    // pause: it does not fire while paused, and it cannot be resumed past the level
    await page.locator('[data-testid^="my-alert-pause-"]').click();
    await expect(row).toHaveAttribute("data-status", "paused");
    px.RELIANCE = 1620;
    await recordAdded(page);
    await tick(page);
    expect(await firedCount(page)).toBe(0);
    await page.locator('[data-testid^="my-alert-resume-"]').click();
    await expect(row).toHaveAttribute("data-status", "paused");
    await expect(page.locator('[data-testid^="my-alert-note-"]')).toContainText("would fire at once");
    px.RELIANCE = 1500;
    await tick(page);
    await page.locator('[data-testid^="my-alert-resume-"]').click();
    await expect(row).toHaveAttribute("data-status", "active");

    // delete
    await page.locator('[data-testid^="my-alert-delete-"]').click();
    await expect(page.getByTestId("my-alerts-empty")).toBeVisible();
    expect(await stored(page)).toEqual([]);

    // nothing was asked of the market for alerts: no request names one, and the only thing the app wrote to a server was its own portfolio save
    expect(seen.filter((s) => /alert/i.test(s.path)), "no alert endpoint").toEqual([]);
    expect(seen.filter((s) => s.method !== "GET" && s.path !== "/api/portfolio")).toEqual([]);
  });

  test("a move from the previous close, and a move from the price now", async ({ page }) => {
    const { px } = await setUp(page);
    await recordAdded(page);
    await makeFromSheet(page, async (p) => {
      await p.getByTestId("alert-opt-move").click();
      await p.getByTestId("alert-pct").fill("2");
    });
    const [a] = await stored(page);
    expect(a).toMatchObject({ status: "active", spec: { kind: "move", dir: "up", pct: 2, basis: "day" } });
    px.RELIANCE = 1519; // +1.95% on the previous close of 1,490: not yet
    await tick(page);
    expect(await firedCount(page)).toBe(0);
    px.RELIANCE = 1525; // +2.35%
    await tick(page);
    await sawAdded(page, /Your alert fired: RELIANCE is up 2\.35% from the previous close \(₹1,490\.00\), at ₹1,525\.00\./);

    // from the price now: it measures from 1,525 and says so
    await makeFromSheet(page, async (p) => {
      await p.getByTestId("alert-opt-move").click();
      await p.getByTestId("alert-dir-down").click();
      await p.getByTestId("alert-pct").fill("1");
      await p.getByTestId("alert-basis-set").click();
      await expect(p.getByTestId("alert-setup")).toContainText("It will measure from ₹1,525.00, the price now.");
    });
    const set = (await stored(page)).find((x) => (x.spec as { basis: string }).basis === "set")!;
    expect((set.spec as { ref: number }).ref).toBe(1525);
    px.RELIANCE = 1511; // -0.92%: not yet
    await tick(page);
    expect((await stored(page)).find((x) => x.id === set.id)!.status).toBe("active");
    px.RELIANCE = 1509; // -1.05%
    await tick(page);
    await sawAdded(page, /Your alert fired: RELIANCE is down 1\.05% from the price when you set the alert \(₹1,525\.00\), at ₹1,509\.00\./);
  });

  test("alerts survive a reload and are still there on the list", async ({ page }) => {
    await setUp(page);
    await makeFromSheet(page, level("above", "1600"));
    await gotoHydrated(page, "/app/my-alerts");
    const row = page.locator('[data-testid^="my-alert-"][data-status]');
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute("data-status", "active");
    await expect(row).toContainText("Alert me when the price goes above ₹1,600.00.");
  });

  test("a symbol with no real price never fires, however the level is set", async ({ page }) => {
    await page.addInitScript(
      ([k]) => window.localStorage.setItem(k, JSON.stringify([{ id: "x1", symbol: "INFY", createdAt: 1, status: "active", seen: true, spec: { kind: "level", side: "above", level: 1 } }])),
      [KEY]
    );
    await setUp(page, "/app/my-alerts");
    await recordAdded(page);
    await tick(page);
    await tick(page);
    expect(await firedCount(page)).toBe(0);
    await expect(page.locator('[data-testid^="my-alert-"][data-status="active"]')).toHaveCount(1);
    expect((await stored(page))[0].status).toBe("active");
  });

  test("storage that is full or blocked does not break the page", async ({ page }) => {
    await page.addInitScript(() => {
      Storage.prototype.setItem = function (k: string) {
        if (k.startsWith("zestoxx:alerts")) throw new Error("full");
      };
    });
    await setUp(page);
    await makeFromSheet(page, level("above", "1600")); // kept in memory for this visit
    await goMyAlerts(page);
    await expect(page.locator('[data-testid^="my-alert-"][data-status="active"]')).toHaveCount(1);
  });
});

/* ----------------------------------------------------------- Technicals page ---- */
const OPEN_DAY = "2026-11-11";

test.describe("technicals page, 390", () => {
  test.use(phone(390, 844));

  test("an indicator alert is made on the Technicals page, says it works only while that page is open, and fires on the next closed candle that breaks out", async ({ page }) => {
    let rows: Row[] = dailyScenario(OPEN_DAY); // the last day is still forming (the market is open): the last closed bar is the day before
    const seen: string[] = [];
    await openApp(page, "/app/technicals/RELIANCE", account(), async (p) => {
      await candlesFor(p, () => rows, seen);
    });
    await expect(page.getByTestId("tech-freshness")).toBeVisible();
    await recordAdded(page);

    await page.getByTestId("tech-alert-open").click();
    await expect(page.getByTestId("alert-setup-note")).toHaveText("Alerts work only while Zestoxx is open on this device.");
    await page.getByTestId("alert-opt-breakout").click();
    await expect(page.getByTestId("alert-setup-where")).toContainText("only while the Technicals page for this symbol is open on the 1D time frame, on closed candles");
    await expect(page.getByTestId("alert-setup-where")).toContainText("cannot fire while that page is shut");
    const before = seen.length;
    await page.getByTestId("alert-create").click();
    await expect(page.getByTestId("alert-setup")).toHaveCount(0);
    expect(seen.length, "making the alert asked for no more candles").toBe(before);

    const [a] = await stored(page);
    expect(a).toMatchObject({ symbol: "RELIANCE", status: "active", spec: { kind: "breakout", dir: "up", frame: "1D" } });
    expect((a.spec as { armedT: number }).armedT).toBe(dayMs("2026-11-10")); // armed from the last closed bar on screen

    // leave the page (by the bottom bar, inside the app): the next day's candles exist, but nothing here has them, so nothing fires
    await page.getByTestId("nav-explore").click();
    await expect(page).toHaveURL(/\/app\/explore$/);
    rows = [...dailyScenario(OPEN_DAY), mk(dayMs("2026-11-12"), 1040, 1041, 600, 1042, 1039)];
    await page.clock.fastForward(24 * 3_600_000);
    await tick(page);
    expect(await firedCount(page), "an indicator alert cannot fire away from its Technicals page").toBe(0);
    expect((await stored(page))[0].status).toBe("active");

    // back on the page: the candles it already loads include the bar that closed above the prior 20-bar high
    await page.getByTestId("explore-technicals").click();
    await page.getByTestId("th-watch-RELIANCE").click();
    await sawAdded(page, /Your alert fired: on RELIANCE, a bar closed above the prior 20-bar high \(₹1,024\.00\) on the 11 Nov 2026 bar \(close ₹1,040\.00\)\./);
    const [done] = await stored(page);
    expect(done.status).toBe("triggered");
    expect((done.fired as { price: number }).price).toBe(1040);
    await page.waitForTimeout(500);
    expect(await firedCount(page)).toBe(1);
    // a second look at the same candles says nothing
    await page.getByTestId("tech-refresh").click();
    await page.waitForTimeout(800);
    expect(await firedCount(page)).toBe(1);
  });

  test("an average cross, RSI against a level and a time frame can be chosen; each says where it is checked", async ({ page }) => {
    await openApp(page, "/app/technicals/RELIANCE", account(), async (p) => {
      await candlesFor(p, () => dailyScenario(OPEN_DAY));
    });
    await expect(page.getByTestId("tech-freshness")).toBeVisible();
    await page.getByTestId("tech-alert-open").click();
    await page.getByTestId("alert-opt-sma-5-20").click();
    await expect(page.getByTestId("alert-setup-where")).toContainText("on the 1D time frame");
    await page.getByTestId("alert-opt-sma-50-200").click();
    await page.getByTestId("alert-side-below").click();
    await page.getByTestId("alert-frame").selectOption("15m");
    await expect(page.getByTestId("alert-setup-where")).toContainText("on the 15m time frame");
    await page.getByTestId("alert-create").click();
    await page.getByTestId("tech-alert-open").click();
    await page.getByTestId("alert-opt-rsi").click();
    await page.getByTestId("alert-rsi").fill("120");
    await page.getByTestId("alert-create").click();
    await expect(page.getByTestId("alert-setup-error")).toContainText("between 0 and 100");
    await page.getByTestId("alert-rsi").fill("70");
    await page.getByTestId("alert-create").click();
    const list = await stored(page);
    expect(list.map((x) => (x.spec as { kind: string }).kind).sort()).toEqual(["rsi", "sma"]);
    expect(list.find((x) => (x.spec as { kind: string }).kind === "sma")!.spec).toMatchObject({ pair: "50-200", side: "below", frame: "15m", armedT: null });
    expect(list.find((x) => (x.spec as { kind: string }).kind === "rsi")!.spec).toMatchObject({ side: "above", level: 70, frame: "1D" });
  });
});

/* -------------------------------------------------------------- mobile audit ---- */
const SEED = [
  { id: "w1", symbol: "RELIANCE", createdAt: 1, status: "active", seen: true, spec: { kind: "level", side: "above", level: 1600 } },
  { id: "p1", symbol: "TCS", createdAt: 2, status: "paused", seen: true, spec: { kind: "sma", pair: "50-200", side: "below", frame: "15m", armedT: null } },
  { id: "t1", symbol: "RELIANCE", createdAt: 3, status: "triggered", seen: true, spec: { kind: "breakout", dir: "up", frame: "1D", armedT: 1 }, fired: { at: Date.UTC(2026, 10, 11, 8, 30), price: 1040, text: "Your alert fired: on RELIANCE, a bar closed above the prior 20-bar high (₹1,024.00) on the 11 Nov 2026 bar (close ₹1,040.00).", barT: 2 } },
];

for (const [w, h] of [[360, 780], [390, 844]] as const) {
  test.describe(`audit at ${w}`, () => {
    test.use(phone(w, h));

    test("the setup sheet fits: nothing sideways, every control 43.5 px or more, fields above where a keyboard would be, and no buy or sell wording", async ({ page }) => {
      await setUp(page);
      await openSheet(page, "RELIANCE");
      await page.getByTestId("sheet-more-alerts").click();
      const dialog = page.getByTestId("alert-setup");
      for (const opt of ["move", "level", "sma-5-20", "sma-50-200", "rsi", "breakout"]) {
        await page.getByTestId(`alert-opt-${opt}`).click();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${opt}: no sideways scroll`).toBe(true);
        const box = (await dialog.boundingBox())!;
        expect(box.x, `${opt}: inside on the left`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `${opt}: inside on the right`).toBeLessThanOrEqual(w + 0.5);
        for (const c of await dialog.locator("button, input, select").all()) {
          if (!(await c.isVisible())) continue;
          expect((await c.boundingBox())!.height, `${opt}: ${await c.getAttribute("data-testid")}`).toBeGreaterThanOrEqual(43.5);
        }
        // the field a person types in is in the top part of the sheet, above the room a keyboard leaves (about 320 px)
        for (const id of ["alert-level", "alert-pct", "alert-rsi"]) {
          const f = page.getByTestId(id);
          if (!(await f.isVisible())) continue;
          const b = (await f.boundingBox())!;
          expect(b.y + b.height, `${opt}: ${id} above the keyboard`).toBeLessThanOrEqual(h - 320);
        }
        const text = (await dialog.innerText()).toLowerCase();
        expect(text, `${opt}: wording`).not.toMatch(/\b(buy|sell|entry|target|recommend(?!ation))/);
      }
      await expect(page.getByTestId("alert-create")).toBeVisible();
    });

    test("the list fits: nothing sideways, every control 43.5 px or more, in the three states", async ({ page }) => {
      await page.addInitScript(([k, v]) => window.localStorage.setItem(k, v), [KEY, JSON.stringify(SEED)] as const);
      await setUp(page, "/app/my-alerts");
      await expect(page.locator('[data-testid^="my-alert-"][data-status]')).toHaveCount(3);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll").toBe(true);
      for (const c of await page.getByTestId("my-alerts").locator("button, a").all()) {
        if (!(await c.isVisible())) continue;
        expect((await c.boundingBox())!.height, (await c.getAttribute("data-testid")) ?? (await c.innerText())).toBeGreaterThanOrEqual(43.5);
      }
      const text = (await page.getByTestId("my-alerts").innerText()).toLowerCase();
      expect(text).not.toMatch(/\b(buy|sell|entry|target|recommend(?!ation))/);
      await expect(page.getByTestId("my-alerts-only-open")).toBeVisible();
    });
  });
}
