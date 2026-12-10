import { expect, test, type Page } from "@playwright/test";
import { account, openApp, phone } from "./action-helpers";
import { gotoHydrated } from "./hydrate";
import { candlesFor, dailyScenario } from "./technicals-fixtures";
import { rgbOf, withTheme } from "./theme-helpers";
import { rankMatches, type Candidate } from "../lib/search-match";

/**
 * The Technicals home: a search box for any NSE stock, ETF or index, the three main indices, the last five searches (kept on this device) and the
 * watchlist, and nothing asked of the market until a symbol is opened. The search service is the app's own, mocked here with the real matcher
 * (lib/search-match.ts) over a small instrument list, so "midcap select" and "nifty next 50" are found the way the real search finds them.
 */
const OPEN_DAY = "2026-11-11";
const RECENTS_KEY = "zestoxx:technicals-recent:v1";
const row = (symbol: string, name: string, kind: Candidate["kind"], fno = false): Candidate => ({ symbol, name, kind, fno, hay: symbol.replace(/^IDX /, "") });
const LIST: Candidate[] = [
  row("RELIANCE", "Reliance Industries Ltd", "equity", true),
  row("RELIANCEPP", "Reliance Power Ltd", "equity"),
  row("TCS", "Tata Consultancy Services Ltd", "equity", true),
  row("INFY", "Infosys Ltd", "equity", true),
  row("HDFCBANK", "HDFC Bank Ltd", "equity", true),
  row("ITC", "ITC Ltd", "equity", true),
  row("SBIN", "State Bank of India", "equity", true),
  row("WIPRO", "Wipro Ltd", "equity", true),
  row("NIFTYBEES", "Nippon India ETF Nifty 50 BeES", "etf"),
  row("SENSEX", "S&P BSE SENSEX", "index", true),
  row("IDX NIFTYNXT50", "Nifty Next 50", "index"),
  row("IDX MIDCPNIFTY", "Nifty Midcap Select", "index", true),
  row("IDX NIFTY BANK", "Nifty Bank", "index"),
];

interface Seen {
  api: string[]; // every /api path asked for, in order
  search: string[]; // the search requests
  candles: string[]; // the candle requests (?symbol=…&interval=…&range=…)
}

async function setup(page: Page, seen: Seen) {
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/")) seen.api.push(u.pathname);
  });
  await page.route("**/api/watchlist-search**", (r) => {
    const u = new URL(r.request().url());
    seen.search.push(u.search);
    const q = u.searchParams.get("q") ?? "";
    const results = rankMatches(q, LIST).map(({ symbol, name, kind, fno }) => ({ symbol, name, kind, fno }));
    return r.fulfill({ json: { results, more: false } });
  });
  await candlesFor(page, () => dailyScenario(OPEN_DAY), seen.candles);
}

const WATCH = account({ watchlist: ["RELIANCE", "TCS", "BTC"] });
async function home(page: Page, portfolio = WATCH, path = "/app/technicals"): Promise<Seen> {
  const seen: Seen = { api: [], search: [], candles: [] };
  await openApp(page, path, portfolio, (p) => setup(p, seen));
  return seen;
}
const input = (page: Page) => page.getByTestId("tech-search-input");
const search = async (page: Page, text: string) => {
  await input(page).fill(text);
  await expect(page.getByTestId("tech-search-searching")).toHaveCount(0);
};
const recentsOnScreen = (page: Page) => page.locator('[data-testid^="th-recent-"]:not([data-testid="th-recent-clear"])').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!.replace("th-recent-", "")));
const kept = (page: Page) => page.evaluate((k) => window.localStorage.getItem(k), RECENTS_KEY);

for (const [w, h] of [[360, 780], [390, 844]] as const) {
  test.describe(`technicals home at ${w}`, () => {
    test.use(phone(w, h));

    test("the Explore tile opens the home, with a search box that has not taken the cursor", async ({ page }) => {
      await openApp(page, "/app/explore", WATCH, (p) => setup(p, { api: [], search: [], candles: [] }));
      await page.getByTestId("explore-technicals").click();
      await expect(page).toHaveURL(/\/app\/technicals$/);
      await expect(page.getByTestId("technicals-home")).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Technicals");
      await expect(input(page)).toBeVisible();
      await expect(input(page)).not.toBeFocused(); // no keyboard on its own
      expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("INPUT");
      await expect(input(page)).toHaveAttribute("placeholder", "Search a stock, ETF or index");
    });

    test("before typing: the three main indices, then the watchlist, and nothing that is not real", async ({ page }) => {
      await home(page);
      await expect(page.getByTestId("th-main")).toBeVisible();
      await expect(page.getByTestId("th-quick-NIFTY50")).toHaveText("NIFTY 50");
      await expect(page.getByTestId("th-quick-BANKNIFTY")).toHaveText("BANK NIFTY");
      await expect(page.getByTestId("th-quick-SENSEX")).toHaveText("SENSEX");
      // no searches yet: there is no "recent" section, and no placeholder for one
      await expect(page.getByTestId("th-recent")).toHaveCount(0);
      // the watchlist: its symbols that Technicals can read (the crypto in it has no exchange candles, so it is not offered)
      const wl = page.getByTestId("th-watchlist");
      await expect(wl.getByTestId("th-watch-RELIANCE")).toBeVisible();
      await expect(wl.getByTestId("th-watch-TCS")).toBeVisible();
      await expect(wl.locator('[data-testid^="th-watch-"]')).toHaveCount(2);
      // order on the page: search, main indices, watchlist
      const y = async (id: string) => (await page.getByTestId(id).boundingBox())!.y;
      expect(await y("tech-search")).toBeLessThan(await y("th-main"));
      expect(await y("th-main")).toBeLessThan(await y("th-watchlist"));
    });

    test("a watchlist with nothing Technicals can read shows no watchlist section", async ({ page }) => {
      await home(page, account({ watchlist: ["BTC", "ETH"] }));
      await expect(page.getByTestId("th-main")).toBeVisible();
      await expect(page.getByTestId("th-watchlist")).toHaveCount(0);
    });

    test("the landing screen makes no market request: no candles, no search, no prices, and nothing the Explore screen does not already ask for", async ({ page }) => {
      const seen = await home(page);
      await expect(page.getByTestId("th-watch-RELIANCE")).toBeVisible();
      await page.waitForTimeout(2500); // (a request that came on a timer would be in by now)
      expect(seen.candles).toEqual([]);
      expect(seen.search).toEqual([]);
      const own = seen.api.filter((p) => /candles|watchlist-search|options|option-|symbol-depth|fno|buildup|iv-rank|expiry|cron/.test(p));
      expect(own).toEqual([]);
      // what the app shell asks for on every screen is the same here as on Explore
      const explore = { api: [] as string[], search: [] as string[], candles: [] as string[] };
      const p2 = await page.context().newPage();
      await openApp(p2, "/app/explore", WATCH, (p) => setup(p, explore));
      await p2.waitForTimeout(2500);
      const shell = new Set(explore.api);
      expect([...new Set(seen.api)].filter((p) => !shell.has(p))).toEqual([]);
      await p2.close();
    });

    test("typing finds RELIANCE, and a tap opens its page, which is where the candles are asked for", async ({ page }) => {
      const seen = await home(page);
      await search(page, "reliance");
      await expect(page.getByTestId("tech-search-result-RELIANCE")).toBeVisible();
      await expect(page.getByTestId("tech-search-result-RELIANCE")).toContainText("Reliance Industries Ltd");
      expect(seen.search.some((s) => s.includes("q=reliance"))).toBe(true);
      expect(seen.candles).toEqual([]); // typing asks for matches, not for candles
      await page.getByTestId("tech-search-result-RELIANCE").click();
      await expect(page).toHaveURL(/\/app\/technicals\/RELIANCE$/);
      await expect(page.getByTestId("tech-symbol")).toContainText("RELIANCE");
      await expect(page.getByTestId("tech-chart").locator("canvas").first()).toBeVisible();
      expect(seen.candles).toEqual(["?symbol=RELIANCE&interval=1D&range=1Y"]);
    });

    test("SENSEX, NIFTY NEXT 50 and MIDCAP SELECT are found, and an index with a space in its id opens", async ({ page }) => {
      await home(page);
      await search(page, "sensex");
      await expect(page.getByTestId("tech-search-result-SENSEX")).toBeVisible();
      await expect(page.getByTestId("tech-search-result-SENSEX")).toContainText("Index");
      await search(page, "nifty next 50");
      await expect(page.getByTestId("tech-search-result-IDX NIFTYNXT50")).toBeVisible();
      await expect(page.getByTestId("tech-search-result-IDX NIFTYNXT50")).toContainText("NIFTYNXT50");
      await search(page, "midcap select");
      await expect(page.getByTestId("tech-search-result-IDX MIDCPNIFTY")).toBeVisible();
      await page.getByTestId("tech-search-result-IDX MIDCPNIFTY").click();
      await expect(page).toHaveURL(/\/app\/technicals\/IDX%20MIDCPNIFTY$/);
      await expect(page.getByTestId("tech-symbol")).toContainText("MIDCPNIFTY · index");
    });

    test("Enter opens the first match", async ({ page }) => {
      await home(page);
      await search(page, "tcs");
      await input(page).press("Enter");
      await expect(page).toHaveURL(/\/app\/technicals\/TCS$/);
    });

    test("while something is typed the results take the place of the starting points, and clearing the box brings them back", async ({ page }) => {
      await home(page);
      await search(page, "inf");
      await expect(page.getByTestId("th-main")).toHaveCount(0);
      await expect(page.getByTestId("th-watchlist")).toHaveCount(0);
      await page.getByTestId("tech-search-clear").click();
      await expect(input(page)).toHaveValue("");
      await expect(page.getByTestId("th-main")).toBeVisible();
      await expect(page.getByTestId("tech-search-results")).toHaveCount(0);
    });

    test("recents: the last five, newest first, kept on this device across a reload, and Clear removes them", async ({ page }) => {
      await home(page);
      const pick = async (q: string, symbol: string) => {
        await gotoHydrated(page, "/app/technicals");
        await search(page, q);
        await page.getByTestId(`tech-search-result-${symbol}`).click();
        await expect(page).toHaveURL(new RegExp(`/app/technicals/${encodeURIComponent(symbol).replace(/%/g, "%")}$`));
      };
      for (const [q, s] of [["reliance", "RELIANCE"], ["tcs", "TCS"], ["infosys", "INFY"], ["itc", "ITC"], ["wipro", "WIPRO"], ["sbi", "SBIN"]] as const) await pick(q, s);
      await gotoHydrated(page, "/app/technicals");
      await expect(page.getByTestId("th-recent")).toBeVisible();
      expect(await recentsOnScreen(page)).toEqual(["SBIN", "WIPRO", "ITC", "INFY", "TCS"]); // six searched: the oldest is gone
      expect(JSON.parse((await kept(page))!).map((r: { symbol: string }) => r.symbol)).toEqual(["SBIN", "WIPRO", "ITC", "INFY", "TCS"]);
      await expect(page.getByTestId("th-recent")).toContainText("Kept on this device only");
      // it is still there after a reload
      await page.reload();
      await expect(page.getByTestId("th-recent-SBIN")).toBeVisible();
      expect(await recentsOnScreen(page)).toEqual(["SBIN", "WIPRO", "ITC", "INFY", "TCS"]);
      // searching one of them again moves it to the front, and a tap on a recent opens it
      await page.getByTestId("th-recent-INFY").click();
      await expect(page).toHaveURL(/\/app\/technicals\/INFY$/);
      await gotoHydrated(page, "/app/technicals");
      expect(await recentsOnScreen(page)).toEqual(["INFY", "SBIN", "WIPRO", "ITC", "TCS"]);
      // Clear
      await page.getByTestId("th-recent-clear").click();
      await expect(page.getByTestId("th-recent")).toHaveCount(0);
      expect(await kept(page)).toBeNull();
      await page.reload();
      await expect(page.getByTestId("th-main")).toBeVisible();
      await expect(page.getByTestId("th-recent")).toHaveCount(0);
    });

    test("a damaged recents entry on the device is ignored, and the page still works", async ({ page }) => {
      await page.addInitScript((k) => window.localStorage.setItem(k, '[{"symbol":"../../etc"},{"symbol":"TCS","name":"Tata Consultancy Services Ltd"},7,null]'), RECENTS_KEY);
      await home(page);
      expect(await recentsOnScreen(page)).toEqual(["TCS"]);
    });

    test("no match: one plain message, with no list and no suggestions, and the same for a stock that is on the BSE only", async ({ page }) => {
      await home(page);
      for (const q of ["zzqqxx", "bseonlyco"]) {
        await search(page, q);
        const empty = page.getByTestId("tech-search-empty");
        await expect(empty).toBeVisible();
        await expect(empty).toContainText(`No NSE stock, ETF or index matches “${q}”`);
        await expect(empty).toContainText("BSE");
        await expect(page.getByTestId("tech-search-results")).toHaveCount(0);
      }
      // the words of the page are educational
      const words = ((await page.getByTestId("technicals-home").innerText()) ?? "").replace(/not a recommendation/gi, "");
      expect(words).not.toMatch(/\b(buy|sell|recommend\w*|target|entry|score|signal)\b/i);
    });

    test("the search not answering says so, and shows nothing in its place", async ({ page }) => {
      await home(page);
      await page.unroute("**/api/watchlist-search**");
      await page.route("**/api/watchlist-search**", (r) => r.fulfill({ status: 500, json: { error: "down" } }));
      await input(page).fill("reliance");
      await expect(page.getByTestId("tech-search-error")).toContainText("not answering");
      await expect(page.getByTestId("tech-search-results")).toHaveCount(0);
    });

    test("on a symbol's page a search button opens the same search, and switching symbol keeps the page as it was", async ({ page }) => {
      const seen = await home(page, WATCH, "/app/technicals/RELIANCE");
      await expect(page.getByTestId("tech-chart").locator("canvas").first()).toBeVisible();
      await expect(page.getByTestId("tech-search-panel")).toHaveCount(0);
      await page.getByTestId("tech-search-open").click();
      await expect(input(page)).toBeFocused(); // asked for by the tap, so the keyboard is expected
      await page.getByTestId("tech-search-input").fill("tata");
      await expect(page.getByTestId("tech-search-result-TCS")).toBeVisible();
      await page.getByTestId("tech-search-result-TCS").click();
      await expect(page).toHaveURL(/\/app\/technicals\/TCS$/);
      await expect(page.getByTestId("tech-symbol")).toContainText("TCS");
      await expect(page.getByTestId("tech-search-panel")).toHaveCount(0);
      // everything else is the page it was: time frames, the chart and the cards
      for (const f of ["1D", "1h", "15m", "5m"]) await expect(page.getByTestId(`tf-${f}`)).toBeVisible();
      await expect(page.getByTestId("tech-chart").locator("canvas").first()).toBeVisible();
      await expect(page.getByTestId("tech-chart-card")).toBeVisible();
      expect(seen.candles).toContain("?symbol=TCS&interval=1D&range=1Y");
      // the switch counts as a search
      expect(JSON.parse((await kept(page))!).map((r: { symbol: string }) => r.symbol)).toEqual(["TCS"]);
      // Escape and the close button put the search away; choosing the symbol that is open changes nothing
      await page.getByTestId("tech-search-open").click();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("tech-search-panel")).toHaveCount(0);
      await page.getByTestId("tech-search-open").click();
      await page.getByTestId("tech-search-close").click();
      await expect(page.getByTestId("tech-search-panel")).toHaveCount(0);
    });

    test("it fits the screen: nothing sideways, every control 43.5 px or more, and the matches are above where a keyboard would be", async ({ page }) => {
      await home(page);
      const audit = async (label: string) => {
        const r = await page.evaluate(() => {
          const c = document.querySelector('[data-testid="app-content"]')!;
          const small = [...document.querySelectorAll('[data-testid="technicals-home"] button, [data-testid="technicals-home"] a[data-testid^="th-"], [data-testid="technicals-home"] input')]
            .map((b) => ({ id: b.getAttribute("data-testid") ?? b.textContent?.trim().slice(0, 30), h: b.getBoundingClientRect().height, w: b.getBoundingClientRect().width }))
            .filter((b) => b.h < 43.5 || b.w < 43.5);
          return { doc: document.documentElement.scrollWidth, win: window.innerWidth, content: c.scrollWidth, contentW: c.clientWidth, small };
        });
        expect(r.doc, label).toBeLessThanOrEqual(r.win);
        expect(r.content, label).toBeLessThanOrEqual(r.contentW);
        expect(r.small, label).toEqual([]);
      };
      // with recents and the watchlist on screen
      await search(page, "reliance");
      await page.getByTestId("tech-search-result-RELIANCE").click();
      await gotoHydrated(page, "/app/technicals");
      await expect(page.getByTestId("th-recent-RELIANCE")).toBeVisible();
      await audit("starting points");
      // with matches on screen, and the room a phone keyboard leaves (about 320 px of the height)
      await page.setViewportSize({ width: w, height: h - 320 });
      await search(page, "nifty");
      const rows = page.locator('[data-testid^="tech-search-result-"]');
      expect(await rows.count()).toBeGreaterThanOrEqual(3);
      await audit("matches");
      const room = (await page.evaluate(() => window.innerHeight)) as number;
      for (let i = 0; i < 3; i++) {
        const b = (await rows.nth(i).boundingBox())!;
        expect(b.y, `match ${i} is below the top`).toBeGreaterThanOrEqual(0);
        expect(b.y + b.height, `match ${i} is above the keyboard`).toBeLessThanOrEqual(room);
      }
      const box = (await input(page).boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      // and the last match is reachable by scrolling the page
      await rows.last().scrollIntoViewIfNeeded();
      const last = (await rows.last().boundingBox())!;
      expect(last.y + last.height).toBeLessThanOrEqual(room + 1);
      // the symbol page with its search open
      await page.setViewportSize({ width: w, height: h });
      await gotoHydrated(page, "/app/technicals/RELIANCE");
      await page.getByTestId("tech-search-open").click();
      await search(page, "nifty");
      const small = await page.evaluate(() =>
        [...document.querySelectorAll('[data-testid="technicals"] button')]
          .map((b) => ({ id: b.getAttribute("data-testid") ?? b.textContent?.trim().slice(0, 30), h: b.getBoundingClientRect().height, w: b.getBoundingClientRect().width }))
          .filter((b) => b.h < 43.5 || b.w < 43.5)
      );
      expect(small).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(w);
    });

    test("screenshots for the report", async ({ page }) => {
      const SHOTS = "test-results/technicals-search";
      await page.addInitScript((k) => window.localStorage.setItem(k, JSON.stringify([{ symbol: "RELIANCE", name: "Reliance Industries Ltd" }, { symbol: "IDX MIDCPNIFTY", name: "Nifty Midcap Select" }, { symbol: "TCS", name: "Tata Consultancy Services Ltd" }])), RECENTS_KEY);
      await home(page);
      await expect(page.getByTestId("th-recent-RELIANCE")).toBeVisible();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${SHOTS}/landing-${w}.png` });
      await search(page, "nifty");
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${SHOTS}/results-${w}.png` });
      await gotoHydrated(page, "/app/technicals/RELIANCE");
      await expect(page.getByTestId("tech-chart").locator("canvas").first()).toBeVisible();
      await page.getByTestId("tech-search-open").click();
      await search(page, "tata");
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${SHOTS}/symbol-search-${w}.png` });
    });
  });
}

const luminance = (rgb: string): number => {
  const [r, g, b] = rgb.split(",").map((n) => {
    const c = Number(n) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

test.describe("technicals home, dark and colour-blind", () => {
  test.use(phone(390, 844));
  const LOOKS = [
    { name: "dark", prefs: { mode: "dark" as const } },
    { name: "colour-blind", prefs: { colourBlind: true } },
    { name: "dark and colour-blind", prefs: { mode: "dark" as const, colourBlind: true } },
  ];
  for (const look of LOOKS) {
    test(`${look.name}: the chips, the search box and the matches read clearly`, async ({ page }) => {
      await page.addInitScript((k) => window.localStorage.setItem(k, JSON.stringify([{ symbol: "RELIANCE", name: "Reliance Industries Ltd" }])), RECENTS_KEY);
      await withTheme(page, look.prefs);
      await home(page);
      await expect(page.getByTestId("th-recent-RELIANCE")).toBeVisible();
      const dark = look.prefs.mode === "dark";
      const bodyBg = await rgbOf(page, "body", "backgroundColor");
      expect(luminance(bodyBg) < 0.2, `the page is ${dark ? "dark" : "light"}`).toBe(dark);
      for (const id of ["th-quick-NIFTY50", "th-recent-RELIANCE", "th-watch-TCS"]) {
        const sel = `[data-testid="${id}"]`;
        expect(ratio(await rgbOf(page, sel, "color"), await rgbOf(page, sel, "backgroundColor")), `${id} text on its chip`).toBeGreaterThanOrEqual(4.5);
      }
      expect(ratio(await rgbOf(page, '[data-testid="th-recent-clear"]', "color"), bodyBg), "Clear on the page").toBeGreaterThanOrEqual(4.5);
      expect(ratio(await rgbOf(page, '[data-testid="tech-search-input"]', "color"), await rgbOf(page, '[data-testid="tech-search"] > div', "backgroundColor")), "typed text").toBeGreaterThanOrEqual(4.5);
      await search(page, "nifty");
      for (const sel of ['[data-testid="tech-search-result-IDX NIFTY BANK"] span.font-semibold', '[data-testid="tech-search-result-IDX NIFTY BANK"] span.text-\\[12px\\]']) {
        expect(ratio(await rgbOf(page, sel, "color"), await rgbOf(page, '[data-testid="tech-search-results"]', "backgroundColor")), sel).toBeGreaterThanOrEqual(4.5);
      }
      await page.screenshot({ path: `test-results/technicals-search/${look.name.replace(/ /g, "-")}-390.png` });
    });
  }
});
