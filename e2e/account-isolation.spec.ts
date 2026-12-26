import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mockMarket } from "./chart-helpers";
import { gotoHydrated, hydrated } from "./hydrate";
import { phone } from "./action-helpers";

/**
 * Two people, two browsers, one server: what one does must never show up for the other.
 *
 * It starts its own copy of the production build (port 3102) whose database is the in-memory stand-in (e2e/support/fake-db-preload.mjs),
 * so the real routes and the real cookie logic run, with nothing mocked in the browser on the account side and no real database touched.
 * Context A (its own cookies and storage) adds a watchlist item and places an order. Context B (a second, empty context) must then see a
 * fresh account, on every page that shows an account and on every account route, and never A's data. The same spec fails on a server that
 * shares data between visitors.
 */
const PORT = 3102;
const BASE = `http://localhost:${PORT}`;
let server: ChildProcess | null = null;

async function waitUp(): Promise<void> {
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    try {
      if ((await fetch(`${BASE}/api/portfolio`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("the isolation test server did not start");
}

test.beforeAll(async () => {
  test.setTimeout(150_000);
  const next = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  const preload = pathToFileURL(path.join(process.cwd(), "e2e", "support", "fake-db-preload.mjs")).href;
  server = spawn(process.execPath, [next, "start", "-p", String(PORT)], {
    env: {
      ...process.env,
      NODE_OPTIONS: `--import tsx --import ${preload}`,
      // if the stand-in were not in place the real client would fail to connect here, not reach a real database
      DATABASE_URL: "postgresql://nobody:nobody@127.0.0.1:1/none?connect_timeout=1",
      DIRECT_URL: "postgresql://nobody:nobody@127.0.0.1:1/none?connect_timeout=1",
    },
    stdio: "ignore",
  });
  await waitUp();
});

test.afterAll(() => {
  if (!server?.pid) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" });
    else server.kill("SIGKILL");
  } catch {
    /* already gone */
  }
});

/** everything on the page that is not the account: prices, candles and so on, mocked as the other phone specs do; the account routes are NOT mocked */
async function market(page: Page) {
  await mockMarket(page);
  await page.route("**/api/symbol-detail**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  await page.route("**/api/quotes**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  await page.route("**/api/watchlist?symbols=**", (r) => r.fulfill({ json: { source: "unavailable" } }));
}
async function visit(page: Page, url: string) {
  await market(page);
  await gotoHydrated(page, url);
  await hydrated(page.getByTestId("app-content"));
  const x = page.getByTestId("guest-notice-dismiss");
  if (await x.isVisible()) await x.dispatchEvent("click");
  await page.waitForTimeout(800);
}
async function person(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: BASE, ...phone(390, 844) });
  return { ctx, page: await ctx.newPage() };
}
const saved = (page: Page) => page.evaluate(async () => (await fetch("/api/portfolio", { cache: "no-store" })).json());

test("what one visitor does is never seen by another: a fresh browser gets a fresh empty account, on page load and on every account route", async ({ browser }) => {
  test.setTimeout(150_000);
  const a = await person(browser);
  const b = await person(browser);
  try {
    // ---- A: adds a watchlist item and places an order, for real, through the app
    await visit(a.page, "/app/watchlist");
    await a.page.getByTestId("wl-search-input").fill("itc");
    await a.page.getByTestId("wl-result-ITC").click();
    await expect(a.page.getByTestId("wl-row-ITC")).toBeVisible();
    // (a new account starts on the starter list, which has no share to trade: add one)
    await a.page.getByTestId("wl-search-input").fill("reliance");
    await a.page.getByTestId("wl-result-RELIANCE").click();
    await a.page.getByTestId("wl-open-RELIANCE").click();
    await expect(a.page.getByTestId("symbol-sheet")).toBeVisible();
    await a.page.getByTestId("sheet-buy").click();
    await expect(a.page.getByTestId("action-screen")).toBeVisible();
    await a.page.getByTestId("order-qty").fill("7");
    await a.page.getByTestId("action-submit").click();
    await expect(a.page.getByTestId("result-status")).toBeVisible();

    // the server really has A's account (the save went through the real route): read it back, and again after a reload
    await expect.poll(async () => JSON.stringify(await saved(a.page)), { timeout: 20_000 }).toContain("ITC");
    const mineA = (await saved(a.page)) as { watchlist: string[]; holdings: Record<string, { qty: number }>; orderLog: unknown[]; cash: number };
    expect(mineA.watchlist).toContain("ITC");
    expect(mineA.holdings.RELIANCE?.qty).toBe(7);
    expect(mineA.orderLog.length).toBeGreaterThan(0);
    expect(mineA.cash).toBeLessThan(1_000_000);
    await visit(a.page, "/app/portfolio");
    await expect(a.page.getByTestId("app-content")).toContainText(/Positions\s*1/, { timeout: 15_000 }); // A's one position

    await visit(a.page, "/app/account");
    await expect(a.page.getByTestId("app-content")).toContainText("9,89,500", { timeout: 15_000 }); // A's cash after the 7 shares at 1,500: B must not show this

    // ---- B: a second, empty browser. Every account route, called directly with no cookie at all
    const noCookie = b.ctx.request;
    const pf = await noCookie.get("/api/portfolio");
    expect(pf.status()).toBe(200);
    expect(await pf.json()).toBeNull();
    expect(pf.headers()["cache-control"]).toBe("private, no-store");
    expect(pf.headers()["vary"]).toMatch(/cookie/i);
    expect(pf.headers()["set-cookie"], "reading makes no account and sets no cookie").toBeUndefined();
    for (const route of ["/api/account/reset", "/api/account/claim-demo"]) {
      const r = await noCookie.get(route);
      expect(r.status(), route).toBe(405); // these two only answer a POST, and never hand anything out on a GET
      expect(await r.text(), route).not.toContain("ITC");
    }
    expect(JSON.stringify(await saved(a.page))).toContain("ITC"); // (and A's own answer is still A's)

    // ---- B: the pages, in a browser of its own
    await visit(b.page, "/app/watchlist");
    await expect(b.page.getByTestId("wl-row-ITC")).toHaveCount(0);
    expect(await saved(b.page)).toBeNull();
    await visit(b.page, "/app/portfolio");
    await expect(b.page.getByText("RELIANCE")).toHaveCount(0);
    await expect(b.page.getByTestId("app-content")).not.toContainText(/Positions\s*[1-9]/);
    await visit(b.page, "/app/orders");
    await expect(b.page.getByText("RELIANCE")).toHaveCount(0);
    await visit(b.page, "/app/account");
    await expect(b.page.getByTestId("app-content")).toContainText("10,00,000");
    expect(await b.page.evaluate(() => document.cookie)).not.toContain("zx_guest"); // (httpOnly: never readable, and B has none until it saves something)

    // ---- B writes something of its own: it gets its own account, A's is untouched, and A never sees B's
    await visit(b.page, "/app/watchlist");
    await b.page.getByTestId("wl-search-input").fill("wipro");
    {
      await b.page.getByTestId("wl-result-WIPRO").click();
      await expect.poll(async () => JSON.stringify(await saved(b.page)), { timeout: 20_000 }).toContain("WIPRO");
      const mineB = (await saved(b.page)) as { watchlist: string[]; holdings: Record<string, unknown> };
      expect(mineB.watchlist).not.toContain("ITC");
      expect(Object.keys(mineB.holdings)).toEqual([]);
      const againA = (await saved(a.page)) as { watchlist: string[] };
      expect(againA.watchlist).toContain("ITC");
      expect(againA.watchlist).not.toContain("WIPRO");
    }
  } finally {
    await a.ctx.close();
    await b.ctx.close();
  }
});
