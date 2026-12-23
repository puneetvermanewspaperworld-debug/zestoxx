import { test, expect, type Page } from "@playwright/test";
import { gotoHydrated, hydrated } from "./hydrate";
import { ROUTES, measure } from "../scripts/mobile-audit";
import { bsm } from "../lib/fno/pricing";

/**
 * The phone guard. Fails if any route scrolls sideways at 360px (the page itself, not a table inside its own
 * scroll box), and pins down the specific faults that were seen on a real phone.
 */
test.use({
  viewport: { width: 360, height: 800 },
  isMobile: true,
  hasTouch: true,
  userAgent: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36",
});

test.beforeEach(async ({ page }) => {
  // tsx/esbuild add a __name() helper to function bodies; give the page one so measure() can run there.
  await page.addInitScript("window.__name = function (f) { return f; };");
});

async function open(page: import("@playwright/test").Page, path: string, ready?: string) {
  await page.goto(path, { waitUntil: "domcontentloaded" }); // raw goto: some routes of this sweep (the landing page) have no app shell to wait for
  if (ready) await page.waitForSelector(ready, { timeout: 30_000 }).catch(() => {});
  await hydrated(page.getByTestId("app-content"), 5_000).catch(() => {}); // (the routes of this sweep that have no app shell are only looked at)
  await page.waitForTimeout(ready ? 3500 : 2500);
  // the analyzer's market fields are behind one line on a phone (it says what they hold): this sweep looks at them open, as before
  const inputs = page.getByTestId("fno-inputs-toggle");
  if (await inputs.isVisible().catch(() => false)) if ((await inputs.getAttribute("aria-expanded")) === "false") await inputs.click();
}

for (const r of ROUTES) {
  test(`${r.name} does not scroll sideways at 360px`, async ({ page }) => {
    await open(page, r.path, r.ready);
    const m = (await page.evaluate(measure)) as { pageScroll: number; wide: string[]; clipped: string[]; tableOverflow: string[] };
    expect(m.pageScroll, `the page is ${m.pageScroll}px wider than the screen`).toBeLessThanOrEqual(1);
    expect(m.wide, "elements stick out past the right edge").toEqual([]);
    expect(m.clipped, "content is cut off by an overflow-hidden box").toEqual([]);
    expect(m.tableOverflow, "tables stick out past the page").toEqual([]);
  });
}

test("phones get a bottom tab bar with Watchlist, Orders, Portfolio, Explore and Account, and every other page is reachable from Explore", async ({ page }) => {
  await open(page, "/app/dashboard");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav).toBeVisible();
  for (const t of ["Watchlist", "Orders", "Portfolio", "Explore", "Account"]) await expect(nav.getByText(t, { exact: true })).toBeVisible();
  for (const t of ["Trade", "More"]) await expect(nav.getByText(t, { exact: true })).toHaveCount(0);
  // a tap before the page has hydrated is lost, so wait for hydration and tap once
  const explore = nav.getByRole("link", { name: "Explore" });
  await hydrated(explore);
  await explore.click();
  await expect(page).toHaveURL(/\/app\/explore$/);
  for (const t of ["Pulse", "F&O Analyzer", "MTF", "FII/DII", "Movers", "Options", "Buildup", "Dashboard", "Markets", "News"]) {
    await expect(page.getByRole("link", { name: t }).first()).toBeVisible();
  }
});

test("there is no running price ticker under the top bar", async ({ page }) => {
  await open(page, "/app/dashboard");
  expect(await page.evaluate(() => document.querySelectorAll(".ticker-strip, [class*='ticker_']").length)).toBe(0);
});

test("the top bar stays fully visible however the page is scrolled, and the page itself never scrolls", async ({ page }) => {
  await open(page, "/app/fno", "[data-testid=\"priced-at\"]");
  await page.evaluate(() => {
    window.scrollTo(0, 5000);
    document.scrollingElement?.scrollTo(0, 5000);
    document.querySelectorAll<HTMLElement>(".overflow-y-auto").forEach((e) => e.scrollTo(0, 800));
  });
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => {
    const t = document.querySelector('[data-testid="top-bar"]')!.getBoundingClientRect();
    const se = document.scrollingElement!;
    return { top: t.top, height: t.height, docScrolls: se.scrollHeight - se.clientHeight, docY: se.scrollTop };
  });
  expect(r.docScrolls, "the page itself must not scroll; only the content area under the top bar does").toBeLessThanOrEqual(1);
  expect(r.docY).toBe(0);
  expect(r.height).toBeGreaterThan(0);
  expect(r.top, "the top bar is not carried off the top edge").toBeGreaterThanOrEqual(0);
});

test("touching or scrolling past the payoff chart does not move the exit", async ({ page }) => {
  await open(page, "/app/fno", "[data-testid=\"priced-at\"]");
  const keep = () =>
    page.evaluate(() => {
      const el = document.querySelector('[aria-label="What you keep"]') as HTMLElement | null;
      const lines = (el?.innerText ?? "").split("\n");
      return lines.filter((l) => l.startsWith("Nifty at") || l.startsWith("Result after charges")).join(" | ");
    });
  const before = await keep();
  expect(before).toContain("Result after charges");
  // a finger lands on the chart and the browser takes over as a vertical scroll (pointercancel)
  await page.evaluate(() => {
    const svg = document.querySelector('[aria-label="Profit and loss chart"] svg') as SVGElement;
    const r = svg.getBoundingClientRect();
    svg.dispatchEvent(new PointerEvent("pointerdown", { clientX: r.left + r.width * 0.8, clientY: r.top + 40, pointerId: 7, pointerType: "touch", bubbles: true }));
    svg.dispatchEvent(new PointerEvent("pointermove", { clientX: r.left + r.width * 0.8 + 2, clientY: r.top + 140, pointerId: 7, pointerType: "touch", bubbles: true }));
    svg.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 7, pointerType: "touch", bubbles: true }));
  });
  await page.waitForTimeout(400);
  expect(await keep()).toBe(before);
});

/** On a phone the analyzer's market fields are behind one line that says what they hold: open it. */
const openInputs = async (page: Page) => {
  const t = page.getByTestId("fno-inputs-toggle");
  if ((await t.isVisible().catch(() => false)) && (await t.getAttribute("aria-expanded")) === "false") await t.click();
};

/** The analyzer's folded sections (Greeks, the profit grid, the strike comparison, the costs, the notes on the prices) open with a tap on a phone. */
const openFolds = async (page: Page) => {
  await openInputs(page);
  // (the list of closed folds shrinks with every tap, so it is the first one that is tapped, until none is left)
  for (let i = 0; i < 20; i++) {
    const b = page.locator('button[data-fold][aria-expanded="false"]:visible').first();
    if (!(await b.count())) break;
    await b.click();
  }
  await page.waitForTimeout(200);
};

test("the strike comparison shows at least three strikes at once", async ({ page }) => {
  await open(page, "/app/fno", "[data-testid=\"priced-at\"]");
  await openFolds(page);
  const visible = await page.evaluate(() => {
    const t = document.querySelector('[aria-label="Strike comparison"] table') as HTMLElement;
    const heads = Array.from(t.querySelectorAll("thead th")).slice(1) as HTMLElement[];
    return heads.filter((h) => h.getBoundingClientRect().right <= window.innerWidth + 1 && h.getBoundingClientRect().left >= 0).length;
  });
  expect(visible).toBeGreaterThanOrEqual(3);
});

test("strike comparison has implied volatility, gamma and vega rows; the per-leg Greeks table fits with a pinned first column", async ({ page }) => {
  await open(page, "/app/fno", "[data-testid=\"priced-at\"]");
  await openFolds(page);
  // rows in the strike comparison
  const labels = await page.evaluate(() => Array.from(document.querySelectorAll('[aria-label="Strike comparison"] tbody tr td:first-child')).map((td) => (td as HTMLElement).innerText.trim()));
  for (const want of ["Implied vol", "Gamma", "Vega / vol pt"]) expect(labels, `row ${want}`).toContain(want);
  // a four-leg trade: the per-leg table scrolls inside its box, with the label pinned and 3 columns showing
  await page.getByRole("button", { name: "Iron condor" }).click();
  await page.waitForSelector('table[aria-label="Greeks for each leg"]');
  const r = await page.evaluate(() => {
    const table = document.querySelector('table[aria-label="Greeks for each leg"]') as HTMLElement;
    const box = (table.parentElement as HTMLElement).getBoundingClientRect();
    const heads = Array.from(table.querySelectorAll("thead th")).slice(1) as HTMLElement[];
    const inside = heads.filter((h) => h.getBoundingClientRect().left >= box.left - 1 && h.getBoundingClientRect().right <= box.right + 1).length;
    return { inside, total: heads.length, pinned: getComputedStyle(table.querySelector("tbody td")!).position, page: document.documentElement.scrollWidth - innerWidth };
  });
  expect(r.total).toBe(5); // Total + four legs
  expect(r.inside).toBeGreaterThanOrEqual(3);
  expect(r.pinned).toBe("sticky");
  expect(r.page).toBeLessThanOrEqual(1);
});

test("open-ended trades show a slope and a stress case, never 'Unlimited' or an index-at-zero maximum; a spread keeps its caps", async ({ page }) => {
  await open(page, "/app/fno", "[data-testid=\"priced-at\"]");
  const result = () => page.evaluate(() => (document.querySelector('[aria-label="Result"]') as HTMLElement).innerText);
  await page.getByRole("button", { name: "Long put" }).click();
  await page.waitForTimeout(800);
  let r = await result();
  expect(r).toContain("Grows about");
  expect(r).toContain("for every 100 points");
  expect(r).toContain("Stress case");
  expect(r).not.toMatch(/unlimited/i);
  await page.getByRole("button", { name: "Short straddle" }).click();
  await page.waitForTimeout(800);
  r = await result();
  expect(r).toContain("Loses about");
  expect(r).toContain("The loss is open-ended.");
  await page.getByRole("button", { name: "Bull call spread" }).click();
  await page.waitForTimeout(800);
  r = await result();
  expect(r).not.toContain("Grows about");
  expect(r).not.toContain("Loses about");
  expect(r).not.toContain("Stress case");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test.describe("desktop is untouched", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  test("sidebar shows and there is no bottom tab bar", async ({ page }) => {
    await open(page, "/app/dashboard");
    await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
    await expect(page.getByText("Paper Trading Mode")).toBeVisible();
  });
});

/* ---------------------------------------------------------------- frozen prices --- */


/** A live Nifty snapshot for the mocked feed: every poll moves spot, the exchange's update time and the option prices. */
function mockSnapshot(n: number) {
  const spot = 25255.05 + n * 3.5;
  const sec = String(12 + n * 5).padStart(2, "0");
  const feedAsOf = `2026-11-11T13:50:${sec}+05:30`;
  const T = 5.9 / 365;
  const leg = (type: "CE" | "PE", k: number) => {
    const p = bsm(type, spot, k, T, 0.16, 0.065, 0.013).price;
    return { ltp: p, bid: p - 0.5, ask: p + 0.5, oi: 1000, iv: 16, delta: null, gamma: null, theta: null, vega: null, lastTrade: feedAsOf };
  };
  const chain = [];
  for (let k = 24500; k <= 26000; k += 50) chain.push({ strike: k, ce: leg("CE", k), pe: leg("PE", k) });
  return {
    asOf: feedAsOf, feedAsOf, source: "live", underlying: "NIFTY", expiry: "2026-11-17", expiries: ["2026-11-17", "2026-11-24"],
    spot, vix: 16, vixPrevClose: 15.5, vixPercentile: 50, atmIv: 16, lot: 65, step: 50, pcr: 1, chain,
  };
}

test("frozen mode: the analysis holds still while the feed moves, updates on request, and never overwrites typed values", async ({ page }) => {
  let n = 0;
  await page.route("**/api/fno/snapshot**", (route) => route.fulfill({ json: mockSnapshot(n++) }));
  await page.clock.install({ time: new Date("2026-11-11T13:50:00+05:30") }); // a Wednesday in market hours, so the page polls
  await gotoHydrated(page, "/app/fno");
  await page.waitForSelector('[data-testid="priced-at"]', { timeout: 30_000 });
  await hydrated(page.getByTestId("app-content"));
  await openInputs(page);
  await page.getByTestId("price-mode").getByRole("button", { name: "Frozen" }).click(); // Live is the default; this test is about Frozen
  const read = () =>
    page.evaluate(() => ({
      priced: (document.querySelector('[data-testid="priced-at"]') as HTMLElement).innerText,
      spot: (document.querySelector("#fno-spot") as HTMLInputElement).value,
      result: (document.querySelector('[aria-label="Result"]') as HTMLElement).innerText,
      words: (document.querySelector('[aria-label="In plain words"]') as HTMLElement).innerText,
      keep: (document.querySelector('[aria-label="What you keep"]') as HTMLElement).innerText,
      hasUpdate: !!document.querySelector('[data-testid="update-live"]'),
    }));
  const first = await read();
  expect(first.priced).toBe("Priced at 13:50:12 IST");
  expect(first.hasUpdate).toBe(false);

  // the feed polls every 5 s and moves each time; nothing on the page may change
  for (let i = 0; i < 3; i++) {
    await page.clock.runFor(5200);
    await page.waitForTimeout(250);
  }
  expect(n, "the page kept polling in the background").toBeGreaterThanOrEqual(3);
  const held = await read();
  expect(held.priced).toBe(first.priced);
  expect(held.spot).toBe(first.spot);
  expect(held.result).toBe(first.result);
  expect(held.words).toBe(first.words);
  expect(held.keep).toBe(first.keep);
  expect(held.hasUpdate, "the feed has moved, so the update button shows").toBe(true);

  // type a spot of your own, then update: the snapshot changes, your value stays
  await page.fill("#fno-spot", "25000");
  await page.waitForTimeout(250);
  await page.getByTestId("update-live").click();
  await page.waitForTimeout(400);
  const updated = await read();
  expect(updated.priced).not.toBe(first.priced);
  expect(updated.spot).toBe("25000");
  await expect(page.getByText("Manual", { exact: true }).first()).toBeVisible();

  // use live values, let the feed move again, then change the strike: that takes a fresh snapshot by itself
  await page.getByRole("button", { name: "Use live values" }).click();
  await page.waitForTimeout(300);
  await page.clock.runFor(5200);
  await page.waitForTimeout(250);
  const before = await read();
  expect(before.hasUpdate).toBe(true);
  const strike = page.locator('xpath=//label[text()="Strike"]/following-sibling::input').first();
  await strike.fill("25300");
  await page.waitForTimeout(400);
  const after = await read();
  expect(after.priced, "editing the strike took a fresh snapshot").not.toBe(before.priced);
});

test("live mode (the default): each feed update re-prices everything together; typed values and the chosen exit survive; the mode is remembered", async ({ page }) => {
  let n = 0;
  await page.route("**/api/fno/snapshot**", (route) => route.fulfill({ json: mockSnapshot(n++) }));
  await page.clock.install({ time: new Date("2026-11-11T13:50:00+05:30") });
  await gotoHydrated(page, "/app/fno");
  await page.waitForSelector('[data-testid="priced-at"]', { timeout: 30_000 });
  await hydrated(page.getByTestId("app-content"));
  await openInputs(page);
  const mode = () => page.getByTestId("price-mode").locator('button[aria-pressed="true"]').innerText();
  const read = () =>
    page.evaluate(() => {
      const txt = (sel: string) => (document.querySelector(sel) as HTMLElement).innerText;
      return {
        priced: txt('[data-testid="priced-at"]'),
        spot: (document.querySelector("#fno-spot") as HTMLInputElement).value,
        keep: txt('[aria-label="What you keep"]'),
        words: txt('[aria-label="In plain words"]'),
        entryPlaceholder: (Array.from(document.querySelectorAll("input")).find((i) => /^(Chain|Model) /.test(i.placeholder)) as HTMLInputElement | undefined)?.placeholder ?? "",
        exitSlider: (document.querySelector("#fno-exs") as HTMLInputElement).value,
        daysSlider: (document.querySelector("#fno-days") as HTMLInputElement).value,
        hasUpdate: !!document.querySelector('[data-testid="update-live"]'),
      };
    });
  const setRange = (id: string, v: number) =>
    page.evaluate(([sel, val]) => {
      const el = document.querySelector(sel as string) as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, String(val));
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, [id, v] as const);
  const tick = async () => {
    await page.clock.runFor(5200);
    await page.waitForTimeout(300);
  };

  expect(await mode()).toBe("Live");
  const s0 = await read();
  expect(s0.priced).toBe("Priced at 13:50:12 IST");
  expect(s0.hasUpdate, "no update button in Live mode").toBe(false);

  // choose an exit scenario of your own
  await setRange("#fno-exs", 25400);
  await setRange("#fno-days", 2);
  await page.waitForTimeout(250);
  const chosen = await read();
  // (the slider snaps to its own step grid, so take the level it actually settled on)
  const exitLabel = (chosen.keep.match(/Nifty at ([\d,.]+)/) ?? [])[1];
  expect(exitLabel).toMatch(/^25,[34]\d\d\.\d\d$/);
  expect(chosen.keep).toContain("after 2 days");

  // each feed update re-prices the whole page together
  for (let i = 1; i <= 3; i++) {
    await tick();
    const s = await read();
    const sec = String(12 + i * 5).padStart(2, "0");
    expect(s.priced).toBe(`Priced at 13:50:${sec} IST`);
    expect(Number(s.spot)).toBeCloseTo(25255.05 + i * 3.5, 2);
    // the entry price the words quote is the price the leg shows: one snapshot, so they agree
    const words = Number((s.words.match(/at ₹([\d,.]+)/) ?? [])[1]?.replace(/,/g, ""));
    const shown = Number((s.entryPlaceholder.match(/([\d,.]+)$/) ?? [])[1]?.replace(/,/g, ""));
    expect(words).toBeGreaterThan(0);
    expect(words).toBeCloseTo(shown, 2);
    expect(s.hasUpdate).toBe(false);
    // the chosen exit scenario is not reset by a tick: only the prices move
    expect(s.daysSlider).toBe("2");
    expect(s.keep).toContain(`Nifty at ${exitLabel}`);
    expect(s.keep).toContain("after 2 days");
  }
  expect(n).toBeGreaterThanOrEqual(4);

  // a typed value is never overwritten by a Live tick
  await page.fill("#fno-spot", "25000");
  await page.waitForTimeout(250);
  await tick();
  await tick();
  const typed = await read();
  expect(typed.spot).toBe("25000");
  await expect(page.getByText("Manual", { exact: true }).first()).toBeVisible();
  expect(typed.keep).toContain(`Nifty at ${exitLabel}`);

  // the mode survives a change of trade, and a reload of the tab
  await page.getByTestId("price-mode").getByRole("button", { name: "Frozen" }).click();
  await page.getByRole("button", { name: "Long put" }).click();
  await page.waitForTimeout(300);
  expect(await mode()).toBe("Frozen");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="priced-at"]', { timeout: 30_000 });
  expect(await mode()).toBe("Frozen");
});

/* ------------------------------------------------------------------- one spot --- */

/** A feed whose option prices were quoted with the index 50 points above the index quote, and drifting further apart each poll. */
function mockGapSnapshot(n: number) {
  const spot = 25200 + n * 10; // the index quote
  const chainSpot = 25250 + n * 20; // the chain's own underlying level
  const sec = String(12 + n * 5).padStart(2, "0");
  const feedAsOf = `2026-11-11T13:50:${sec}+05:30`;
  const T = 5.9 / 365;
  const leg = (type: "CE" | "PE", k: number) => {
    const p = bsm(type, chainSpot, k, T, 0.16, 0.065, 0.013).price;
    return { ltp: p, bid: p - 0.5, ask: p + 0.5, oi: 1000, iv: 16, delta: null, gamma: null, theta: null, vega: null, lastTrade: feedAsOf };
  };
  const chain = [];
  for (let k = 24500; k <= 26200; k += 50) chain.push({ strike: k, ce: leg("CE", k), pe: leg("PE", k) });
  return {
    asOf: feedAsOf, feedAsOf, source: "live", underlying: "NIFTY", expiry: "2026-11-17", expiries: ["2026-11-17"],
    spot, chainSpot, vix: 16, vixPrevClose: 15.5, vixPercentile: 50, atmIv: 16, lot: 65, step: 50, pcr: 1, chain,
  };
}

test("one spot: the index quote is the only spot shown; the chain's level only appears in a one-line note, from the same snapshot, in Live and Frozen", async ({ page }) => {
  let n = 0;
  await page.route("**/api/fno/snapshot**", (route) => route.fulfill({ json: mockGapSnapshot(n++) }));
  // the index quote: the same 25,200 the snapshot carries as its spot
  await page.route("**/api/market-data**", (route) =>
    route.request().url().includes("asset=equity") ? route.fulfill({ json: { NIFTY50: { price: 25200, prevClose: 25100 } } }) : route.fulfill({ status: 502, json: {} })
  );
  await page.clock.install({ time: new Date("2026-11-11T13:50:00+05:30") });
  await gotoHydrated(page, "/app/fno");
  await page.waitForSelector('[data-testid="priced-at"]', { timeout: 30_000 });
  await hydrated(page.getByTestId("app-content"));
  await openInputs(page); // (the note on the chain's level is in the market fields, which a phone folds behind one line)
  await page.waitForSelector('[data-testid="spot-note"]', { timeout: 30_000 });
  await openFolds(page);
  const read = () =>
    page.evaluate(() => {
      const txt = (sel: string) => (document.querySelector(sel) as HTMLElement).innerText;
      return {
        spotInput: (document.querySelector("#fno-spot") as HTMLInputElement).value,
        note: txt('[data-testid="spot-note"]'),
        shown: ["Result", "In plain words", "What you keep", "Strike comparison", "Profit grid", "Greeks"].map((l) => (document.querySelector(`[aria-label="${l}"]`) as HTMLElement | null)?.innerText ?? "").join("\n"),
        keep: txt('[aria-label="What you keep"]'),
      };
    });
  const tick = async () => {
    await page.clock.runFor(5200);
    await page.waitForTimeout(300);
  };

  // Live (default)
  let s = await read();
  expect(s.spotInput).toBe("25200");
  expect(s.note).toBe("Option prices were quoted when the index was at 25,250.00; the index is now at 25,200.00.");
  expect(s.keep).toContain("Nifty at 25,200.00");
  expect(s.shown, "the chain's level is not shown as a spot anywhere in the analysis").not.toContain("25,250.00");
  // one spot everywhere: the price field, the strike table header and the grid row labels all carry the index quote
  const where = await page.evaluate(() => ({
    strikeHeader: (document.querySelector('[aria-label="Strike comparison"]') as HTMLElement).innerText.split("\n").find((l) => l.includes(" at ") && l.includes("to expiry")) ?? "",
    gridRows: Array.from(document.querySelectorAll('[aria-label="Profit grid"] tbody tr td:first-child')).map((td) => (td as HTMLElement).innerText.replace(/\s+/g, " ")),
  }));
  expect(where.strikeHeader).toContain("25,200.00");
  expect(where.gridRows.find((r) => r.startsWith("0%"))).toContain("25,200");
  expect(where.gridRows.find((r) => r.startsWith("+1.0%"))).toContain("25,452");
  expect(where.gridRows.find((r) => r.startsWith("−1.0%"))).toContain("24,948");
  expect(where.gridRows.join(" "), "no grid row is labelled from the chain's level (25,250)").not.toMatch(/25,2[5-9]\d/);
  await tick();
  s = await read();
  expect(s.spotInput).toBe("25210");
  expect(s.note).toBe("Option prices were quoted when the index was at 25,270.00; the index is now at 25,210.00.");
  expect(s.keep).toContain("Nifty at 25,210.00");

  // Frozen: the spot and the note both hold while the feed drifts
  await page.getByTestId("price-mode").getByRole("button", { name: "Frozen" }).click();
  await page.waitForTimeout(250);
  const held = await read();
  await tick();
  await tick();
  s = await read();
  expect(s.spotInput).toBe(held.spotInput);
  expect(s.note).toBe(held.note);
  expect(s.keep).toBe(held.keep);
  await page.getByTestId("update-live").click();
  await page.waitForTimeout(300);
  s = await read();
  expect(s.spotInput).not.toBe(held.spotInput);
  expect(s.note).not.toBe(held.note);
  expect(s.note).toContain(`the index is now at ${Number(s.spotInput).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`);

  // a typed spot is what is shown, and the note (about chain prices) goes
  await page.fill("#fno-spot", "25000");
  await page.waitForTimeout(300);
  await expect(page.getByTestId("spot-note")).toHaveCount(0);
  expect((await read().catch(() => null)) === null).toBe(true); // read() needs the note, which is gone: that is the point
  expect(await page.inputValue("#fno-spot")).toBe("25000");
  expect(await page.locator('[aria-label="What you keep"]').innerText()).toContain("Nifty at 25,000.00");
});
