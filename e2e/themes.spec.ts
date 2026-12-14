import { test, expect, type Page } from "@playwright/test";
import { THEME_KEY } from "../lib/theme/prefs";
import { account, openApp, phone } from "./action-helpers";
import { EXPIRIES, SCREENS, openLook, rgbOf, setMode, withTheme } from "./theme-helpers";
import { legacyLook } from "./legacy-look";
import { simulateChain } from "../lib/options";
import { gotoHydrated } from "./hydrate";

/**
 * Appearance: the theme is chosen in Account, applied at once, remembered on this device and in place before the first paint. The accent changes
 * buttons, links and highlights and never the up and down colours; "colour-blind friendly" changes those, everywhere; the chart follows its own
 * setting. Contrast of every combination is in lib/theme.test.ts (the colours) and e2e/theme-contrast.spec.ts (what is on screen).
 */
test.use(phone(390, 844));

const html = (page: Page) => page.locator("html");
const stored = (page: Page) => page.evaluate((k) => window.localStorage.getItem(k), THEME_KEY);
const up = '[data-testid="appearance-preview"] > span:nth-child(1)';
const down = '[data-testid="appearance-preview"] > span:nth-child(2)';
const link = '[data-testid="appearance-preview"] > span:nth-child(3)';

async function account390(page: Page) {
  await openApp(page, "/app/account", account());
  await openLook(page); // Appearance is a collapsed row on a phone
  await expect(page.getByTestId("appearance")).toBeVisible();
}

test("the default for someone who never chose: Light, Zest orange, green up and red down, nothing stored", async ({ page }) => {
  await account390(page);
  await expect(html(page)).toHaveAttribute("data-theme", "light");
  await expect(page.getByTestId("mode-light")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("accent-zest")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("cb-switch")).toHaveAttribute("aria-checked", "false");
  expect(await stored(page)).toBeNull();
  expect(await rgbOf(page, "body", "backgroundColor")).toBe("255,248,242"); // the warm white #FFF8F2, untouched
});

test("a device set to dark still gets Light until Device is chosen, and nothing is stored", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await account390(page);
  await expect(html(page)).toHaveAttribute("data-theme", "light");
  await expect(page.getByTestId("mode-light")).toHaveAttribute("aria-checked", "true");
  expect(await rgbOf(page, "body", "backgroundColor")).toBe("255,248,242");
  expect(await stored(page)).toBeNull();
  await setMode(page, "device");
  await expect(html(page)).toHaveAttribute("data-theme", "dark");
});

test("Dark changes the whole page at once, and is still there after a reload", async ({ page }) => {
  await legacyLook(page); // start from a light page, as a device that chose Light would
  await account390(page);
  await setMode(page, "dark");
  await expect(html(page)).toHaveAttribute("data-theme", "dark");
  const [r, g, b] = (await rgbOf(page, "body", "backgroundColor")).split(",").map(Number);
  expect(r + g + b, "a dark page").toBeLessThan(150);
  expect(JSON.parse((await stored(page))!).mode).toBe("dark");
  await page.reload();
  await expect(html(page)).toHaveAttribute("data-theme", "dark");
  await openLook(page);
  await expect(page.getByTestId("mode-dark")).toHaveAttribute("aria-checked", "true");
});

test("Device follows the system, and follows it when it changes", async ({ page }) => {
  await legacyLook(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await account390(page);
  await setMode(page, "device");
  await expect(html(page)).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(html(page)).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(html(page)).toHaveAttribute("data-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(html(page)).toHaveAttribute("data-theme", "dark");
});

test("the phone's top bar has a quick switch that cycles light, dark and device", async ({ page }) => {
  await openApp(page, "/app/watchlist", account());
  const sw = page.getByTestId("theme-cycle");
  await expect(sw).toBeVisible();
  await expect(html(page)).toHaveAttribute("data-theme", "light"); // the default
  await sw.click();
  expect(JSON.parse((await stored(page))!).mode).toBe("dark");
  await expect(html(page)).toHaveAttribute("data-theme", "dark");
  await sw.click();
  expect(JSON.parse((await stored(page))!).mode).toBe("device");
  await expect(html(page)).toHaveAttribute("data-theme", "light"); // the test device is on a light system
  await sw.click();
  expect(JSON.parse((await stored(page))!).mode).toBe("light");
  await expect(html(page)).toHaveAttribute("data-theme", "light");
  // a tap target of 44px or more even though the icon is small
  const box = (await sw.boundingBox())!;
  expect(box.height).toBeLessThanOrEqual(30);
  const hit = await sw.evaluate((el) => {
    const s = getComputedStyle(el, "::after");
    return { w: parseFloat(s.width), h: parseFloat(s.height) };
  });
  expect(Math.min(hit.w, hit.h)).toBeGreaterThanOrEqual(44);
});

test("the theme is in place before the first paint: no flash of the light page for someone who chose dark", async ({ page }) => {
  await withTheme(page, { mode: "dark", accent: { id: "violet" } });
  await page.addInitScript(() => {
    // what the page looked like at the moment the browser first met <body>, before anything could be drawn
    const w = window as unknown as { __first?: { theme: string | null; accent: string } };
    const note = () => {
      if (w.__first || !document.body) return;
      w.__first = { theme: document.documentElement.getAttribute("data-theme"), accent: document.documentElement.style.getPropertyValue("--accent-solid") };
    };
    new MutationObserver(note).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/app/account", { waitUntil: "commit" }); // raw goto: this test reads the page before it hydrates, on purpose
  await openLook(page);
  await expect(page.getByTestId("appearance")).toBeVisible();
  const first = await page.evaluate(() => (window as unknown as { __first?: { theme: string | null; accent: string } }).__first);
  expect(first?.theme).toBe("dark");
  expect(first?.accent).toMatch(/^#[0-9a-f]{6}$/);
});

test("an accent changes buttons, links and the selected swatch, and leaves up and down exactly as they were", async ({ page }) => {
  await legacyLook(page); // the first half is read on a light page
  await account390(page);
  const before = { up: await rgbOf(page, up), down: await rgbOf(page, down), button: await rgbOf(page, '[data-testid="accent-use"]', "backgroundColor"), link: await rgbOf(page, link) };
  for (const id of ["violet", "teal", "blue"]) {
    await page.getByTestId(`accent-${id}`).click();
    await expect(page.getByTestId(`accent-${id}`)).toHaveAttribute("aria-checked", "true");
    expect(await rgbOf(page, up), `${id}: up`).toBe(before.up);
    expect(await rgbOf(page, down), `${id}: down`).toBe(before.down);
    expect(await rgbOf(page, '[data-testid="accent-use"]', "backgroundColor"), `${id}: button`).not.toBe(before.button);
    expect(await rgbOf(page, link), `${id}: link`).not.toBe(before.link);
  }
  await page.reload();
  await openLook(page);
  await expect(page.getByTestId("accent-blue")).toHaveAttribute("aria-checked", "true");
  // dark mode keeps the accent too
  await setMode(page, "dark");
  expect(await rgbOf(page, up)).not.toBe(before.up); // (dark mode has its own, brighter green)
  await page.getByTestId("accent-blue").click();
  const blueDarkLink = await rgbOf(page, link);
  await page.getByTestId("accent-violet").click();
  expect(await rgbOf(page, link)).not.toBe(blueDarkLink);
});

test("a colour of your own: used if it reads, darkened and said so if it is too pale, refused if it cannot be fixed", async ({ page }) => {
  await account390(page);
  const note = page.getByTestId("accent-note");
  await page.getByTestId("accent-hex").fill("#1d4ed8");
  await page.getByTestId("accent-use").click();
  await expect(note).toContainText("Using #");
  expect(JSON.parse((await stored(page))!).accent.hex).toMatch(/^#[0-9a-f]{6}$/);
  await page.getByTestId("accent-hex").fill("#f59e0b");
  await page.getByTestId("accent-use").click();
  await expect(note).toContainText("too light for white text");
  const adjusted = JSON.parse((await stored(page))!).accent.hex as string;
  await page.getByTestId("accent-hex").fill("#ffd400");
  await page.getByTestId("accent-use").click();
  await expect(note).toContainText("too light");
  expect(JSON.parse((await stored(page))!).accent.hex, "a refused colour changes nothing").toBe(adjusted);
});

test("Colour-blind friendly turns up blue and down wine, and survives a reload", async ({ page }) => {
  await account390(page);
  const normal = { up: await rgbOf(page, up), down: await rgbOf(page, down) };
  await page.getByTestId("cb-switch").click();
  await expect(html(page)).toHaveAttribute("data-cb", "1");
  const cb = { up: await rgbOf(page, up), down: await rgbOf(page, down) };
  expect(cb.up).not.toBe(normal.up);
  expect(cb.down).not.toBe(normal.down);
  const [ur, , ub] = cb.up.split(",").map(Number);
  const [dr, , db] = cb.down.split(",").map(Number);
  expect(ub, "up is blue").toBeGreaterThan(ur);
  expect(dr, "down is wine (red over blue), not the brand orange").toBeGreaterThan(db);
  expect(cb.down, "and not the brand orange #FF6B1A").not.toBe("255,107,26");
  await page.reload();
  await expect(html(page)).toHaveAttribute("data-cb", "1");
  await openLook(page);
  expect(await rgbOf(page, up)).toBe(cb.up);
});

test("the option chain's own up and down text follows the colour-blind look", async ({ page }) => {
  await withTheme(page, { colourBlind: true });
  await openApp(page, "/app/options", account(), async (p) => {
    const c = { ...simulateChain("NIFTY50", 25250, EXPIRIES[0], new Date("2026-11-11T08:20:00Z")), source: "live", expiry: EXPIRIES[0], expiries: EXPIRIES };
    await p.route("**/api/options-chain**", (r) => r.fulfill({ json: c }));
    await p.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: EXPIRIES, lot: 65 } }));
    await p.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  });
  await page.getByTestId("chain-spot-row").waitFor();
  const colours = await page.locator(".text-chain-up, .text-chain-down").evaluateAll((els) => [...new Set(els.map((e) => getComputedStyle(e).color))]);
  expect(colours.length).toBeGreaterThan(0);
  expect(colours, "not the green #047857").not.toContain("rgb(4, 120, 87)");
  expect(colours, "not the red #be123c").not.toContain("rgb(190, 18, 60)");
});

test("every screen works in dark, with another accent and the colour-blind look: nothing scrolls sideways", async ({ page }) => {
  test.setTimeout(240_000);
  await withTheme(page, { mode: "dark", accent: { id: "pink" }, colourBlind: true });
  for (const s of SCREENS) {
    await s.open(page);
    await expect(html(page), s.name).toHaveAttribute("data-theme", "dark");
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over, `${s.name} scrolls sideways`).toBeLessThanOrEqual(0);
    // the page is dark: its background is, and no card is white
    const white = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main *, [data-testid='app-content'] *")].filter((e) => getComputedStyle(e).backgroundColor === "rgb(255, 255, 255)" && e.getBoundingClientRect().width > 120 && e.getBoundingClientRect().height > 20).length);
    expect(white, `${s.name}: white cards left in dark mode`).toBe(0);
  }
});

test.describe("the chart", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  async function openTrade(page: Page) {
    await page.route("**/api/portfolio", (r) => r.fulfill({ json: r.request().method() === "GET" ? null : { ok: true } }));
    await page.route("**/api/market-data?asset=equity", (r) => r.fulfill({ json: { RELIANCE: { price: 1500, prevClose: 1490 }, TCS: { price: 4200, prevClose: 4100 }, NIFTY50: { price: 25250, prevClose: 25200 } } }));
    await page.route("**/api/candles**", (r) => r.fulfill({ status: 502, json: { source: "unavailable" } }));
    await page.route("**/api/symbol-depth**", (r) => r.fulfill({ json: { source: "unavailable" } }));
    await gotoHydrated(page, "/app/trade");
    await page.getByTestId("chart-with-tools").waitFor();
  }
  const chartTheme = (page: Page) => page.getByTestId("chart-with-tools").getAttribute("data-theme");

  test("not chosen (a device that saved it so): the chart does what it always did (light on a computer), whatever the app's mode", async ({ page }) => {
    await withTheme(page, { mode: "dark", chart: null });
    await openTrade(page);
    expect(await chartTheme(page)).toBe("light");
  });
  test("Match app follows the app: dark app, dark chart", async ({ page }) => {
    await withTheme(page, { mode: "dark", chart: "match" });
    await openTrade(page);
    expect(await chartTheme(page)).toBe("dark");
  });
  test("Match app follows the app: light app, light chart", async ({ page }) => {
    await withTheme(page, { mode: "light", chart: "match" });
    await openTrade(page);
    expect(await chartTheme(page)).toBe("light");
  });
  test("Always dark is a dark chart in a light app", async ({ page }) => {
    await withTheme(page, { mode: "light", chart: "dark" });
    await openTrade(page);
    expect(await chartTheme(page)).toBe("dark");
    await expect(page.getByTestId("chart-with-tools")).toHaveClass(/zx-dark/);
  });
  test("Always light inside a dark app is a light chart (its colours put back), and its settings say who decides", async ({ page }) => {
    await withTheme(page, { mode: "dark", chart: "light" });
    await openTrade(page);
    expect(await chartTheme(page)).toBe("light");
    const box = page.getByTestId("chart-with-tools");
    await expect(box).toHaveClass(/zx-light/);
    expect(await box.evaluate((e) => getComputedStyle(e).backgroundColor)).toMatch(/255, 255, 255|oklch\(1 0 0\)|rgb\(255 255 255\)/);
    await page.getByTestId("settings-button").click();
    await expect(page.getByTestId("theme-account-note")).toBeVisible();
    await expect(page.getByTestId("theme-dark")).toBeDisabled();
  });
});
