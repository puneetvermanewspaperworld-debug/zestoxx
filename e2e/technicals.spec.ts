import { expect, test, type Page } from "@playwright/test";
import { openApp, openSheet, phone } from "./action-helpers";
import { gotoHydrated } from "./hydrate";

/**
 * Technicals, on a mocked candle feed. The daily candles below are built by hand so that every number the page shows can be checked:
 *   bars 0..229   alternate between closes of 999 and 1001 (so no bar can close beyond the 20 before it)
 *   bar 230       closes at 1030 on three times the volume: a breakout above the 20-bar high (1,002.50)
 *   bar 231       comes back to 1,003 and closes at 1,012: a possible retest that held
 *   bars 232..258 wander between about 1,011 and 1,019
 *   bar 259       yesterday: high 1,024, low 1,009, close 1,018 (the pivot levels come from it)
 *   bar 260       today, still forming at 13:50 IST: it trades at 1,040, above the highest high of the closed bars. Not a close, so not a breakout.
 */
const dayMs = (d: string) => Date.parse(`${d}T00:00:00+05:30`);
const weekdaysUpTo = (end: string, n: number): string[] => {
  const out: string[] = [];
  let t = dayMs(end);
  while (out.length < n) {
    const d = new Date(t + 19_800_000);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.unshift(d.toISOString().slice(0, 10));
    t -= 86_400_000;
  }
  return out;
};
type Row = number[];
const mk = (t: number, o: number, c: number, v: number, h?: number, l?: number): Row => [t, o, h ?? Math.max(o, c) + 1.5, l ?? Math.min(o, c) - 1.5, c, v];

function dailyScenario(end: string, volume = true): Row[] {
  const days = weekdaysUpTo(end, 261);
  const rows: Row[] = [];
  let prev = 1000;
  days.forEach((d, i) => {
    const t = dayMs(d);
    const v = volume ? 1000 : 0;
    let r: Row;
    if (i < 230) {
      const c = i % 2 ? 1001 : 999;
      r = mk(t, prev, c, v);
    } else if (i === 230) r = mk(t, 1001, 1030, volume ? 3000 : 0, 1031, 1000);
    else if (i === 231) r = mk(t, 1030, 1012, volume ? 900 : 0, 1031, 1003);
    else if (i < 259) r = mk(t, prev, Math.round((1015 + 4 * Math.sin(i)) * 100) / 100, v);
    else if (i === 259) r = mk(t, 1013, 1018, v, 1024, 1009);
    else r = mk(t, 1018, 1040, volume ? 2000 : 0, 1041, 1017);
    prev = r[4];
    rows.push(r);
  });
  return rows;
}

/** Bars of `sec` seconds for the last `days` weekdays up to `end`, 09:15 to 15:30 IST, stopping at `lastMin` minutes after midnight on the last day */
function intradayScenario(sec: number, days: number, end: string, lastMin: number): Row[] {
  const rows: Row[] = [];
  let k = 0;
  weekdaysUpTo(end, days).forEach((d, di, all) => {
    const stop = di === all.length - 1 ? lastMin : 15 * 60 + 30;
    for (let m = 9 * 60 + 15; m < stop; m += sec / 60) {
      const c = 1000 + Math.sin(k / 9) * 6 + k * 0.01;
      rows.push([dayMs(d) + m * 60_000, c - 0.2, c + 0.8, c - 0.8, c, 500 + (k % 30) * 10]);
      k++;
    }
  });
  return rows;
}

async function candlesFor(page: Page, answer: (symbol: string, interval: string, range: string) => Row[], seen?: string[]) {
  await page.route("**/api/candles**", (r) => {
    const u = new URL(r.request().url());
    seen?.push(u.search);
    return r.fulfill({ json: { source: "live", symbol: u.searchParams.get("symbol"), bars: answer(u.searchParams.get("symbol") ?? "", u.searchParams.get("interval") ?? "1D", u.searchParams.get("range") ?? "1Y") } });
  });
}

const OPEN_DAY = "2026-11-11";
const text = async (page: Page, id: string) => (await page.getByTestId(id).innerText()).replace(/\s+/g, " ");

for (const [w, h] of [[360, 780], [390, 844]] as const) {
  test.describe(`technicals at ${w}`, () => {
    test.use(phone(w, h));

    test("the breakout case: counted when a bar closes beyond the 20-bar high, with volume, a retest note and how it was detected", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => dailyScenario(OPEN_DAY)));
      await expect(page.getByTestId("tech-disclaimer")).toHaveText("Educational data, not a recommendation.");
      await expect(page.getByTestId("tech-freshness")).toHaveAttribute("data-state", "live");
      await expect(page.getByTestId("tech-bars-note")).toContainText("260 closed bars (the bar in progress is not counted)");

      // exactly one breakout above, on the bar that closed at 1,030 with three times the volume
      const ev = page.getByTestId("tech-events").locator('[data-testid^="event-breakout-breakout-up-"]');
      await expect(ev).toHaveCount(1);
      await expect(ev).toContainText("Possible breakout above the 20-bar high");
      await expect(page.getByTestId("event-chart-breakout-breakout-up-230").getByTestId("mini-mark")).toBeVisible();
      await ev.getByRole("button").click();
      const how = page.getByTestId("event-how-breakout-breakout-up-230");
      await expect(how).toContainText("closed at 1,030.00");
      await expect(how).toContainText("1,002.50");
      await expect(how).toContainText("3.00 times the average");
      await expect(how).toContainText("Possible retest");
      await expect(how).toContainText("Possible, not certain");

      // the price is beyond the 20-bar high now but the bar is still forming: said so, not counted
      await expect(page.getByTestId("watch-forming")).toContainText("above the 20-bar high");
      await expect(page.getByTestId("watch-forming")).toContainText("still forming");
      await expect(page.getByTestId("watch-high")).toContainText("1,024.00");
      await expect(page.getByTestId("watch-high")).toContainText("1.54% below the price"); // the price (1,040) is already above the high (1,024)
    });

    test("pivot levels come from the previous day's high, low and close, worked out by hand", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => dailyScenario(OPEN_DAY)));
      await expect(page.getByTestId("pivot-source")).toContainText("From 10 Nov 2026: high 1,024.00, low 1,009.00, close 1,018.00");
      // P = 3051 / 3 = 1017, R1 = 1025, S1 = 1010, R2 = 1032, S2 = 1002, R3 = 1040, S3 = 995
      for (const [id, v] of [["P", "1,017.00"], ["R1", "1,025.00"], ["R2", "1,032.00"], ["R3", "1,040.00"], ["S1", "1,010.00"], ["S2", "1,002.00"], ["S3", "995.00"]] as const) {
        await expect(page.getByTestId(`pivot-${id}`)).toContainText(v);
      }
      await expect(page.getByTestId("pivot-price")).toContainText("1,040.00");
      // pivot crossings are listed as events, with the levels' source
      await expect(page.getByTestId("tech-events")).toContainText(/Price closed (above|below) /);
    });

    test("the counts, the averages and RSI are there, in words, and the counts are marked as not a signal", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => dailyScenario(OPEN_DAY)));
      await expect(page.getByTestId("tech-counts")).toContainText("Counts of indicators, not a signal");
      const [u, f, d] = await Promise.all(["count-up", "count-flat", "count-down"].map((id) => page.getByTestId(id).innerText()));
      expect(Number(u) + Number(f) + Number(d)).toBe(8); // all eight readings can be worked out from 260 bars
      await expect(page.getByTestId("tech-sma-5-20")).toContainText(/average \(.*\) is (above|below|level with) the 20-bar average/);
      await expect(page.getByTestId("tech-sma-50-200")).toContainText(/is (above|below|level with) the 200-bar average/);
      await expect(page.getByTestId("tech-rsi")).toContainText(/\d+\.\d: .*(above|fast|leaning|middle)/);
      await page.getByTestId("tech-counts").getByText("What is counted").click();
      await expect(page.getByTestId("reads-list").locator("li")).toHaveCount(8);
      // no advice wording anywhere on the page
      const body = (await page.getByTestId("technicals").innerText()).toLowerCase();
      for (const w of ["buy", "sell", "entry", "target", "stop loss"]) expect(body, w).not.toMatch(new RegExp(`\\b${w}\\b`));
    });

    test("not enough bars: dashes and how many are needed, never a guess", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => dailyScenario(OPEN_DAY).slice(-12)));
      // 12 bars, the last one forming: 11 closed
      expect(await text(page, "tech-sma-50-200")).toMatch(/^50 and 200 bar averages -- .*needs 50 bars, has 11/);
      expect(await text(page, "tech-rsi")).toContain("-- needs 15 closed bars, has 11");
      expect(await text(page, "watch-none")).toContain("-- needs 20 closed bars, has 11");
      expect(await text(page, "tech-squeeze")).toContain("-- needs 119 closed bars, has 11");
      expect(await text(page, "count-unavailable")).toContain("too few bars");
      await expect(page.getByTestId("count-up")).not.toHaveText("--"); // the readings that can be worked out still are
      await expect(page.getByTestId("tech-events")).toBeVisible();
    });

    test("one candle only: no previous day, so no pivot levels, and a dash says why", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => dailyScenario(OPEN_DAY).slice(-1)));
      await expect(page.getByTestId("pivot-none")).toContainText("-- The candles hold one day only");
      await expect(page.getByTestId("tech-rsi")).toContainText("--");
    });

    test("market shut (a Sunday): the candles are labelled the last session, never live", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, async (p) => {
        await candlesFor(p, () => dailyScenario("2026-11-13"));
        await p.clock.setSystemTime(new Date("2026-11-15T12:00:00+05:30"));
      });
      const f = page.getByTestId("tech-freshness");
      await expect(f).toHaveAttribute("data-state", "last-session");
      await expect(f).toContainText("Last session.");
      await expect(f).not.toContainText("Live");
      await expect(f).toContainText("not live prices");
      // nothing is counted as still forming
      await expect(page.getByTestId("tech-bars-note")).toContainText("261 closed bars");
      await expect(page.getByTestId("watch-forming")).toHaveCount(0);
    });

    test("stale candles with the market open are called delayed, not live", async ({ page }) => {
      // the last 5-minute bar is from 10:00 and it is 13:50
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => intradayScenario(300, 5, OPEN_DAY, 10 * 60 + 5)));
      await page.getByTestId("tf-5m").click();
      await expect(page.getByTestId("tech-freshness")).toHaveAttribute("data-state", "delayed");
      await expect(page.getByTestId("tech-freshness")).toContainText("Delayed.");
      await expect(page.getByTestId("tech-freshness")).not.toContainText("Live");
    });

    test("an index has no volume: breakouts say so, and the page does not make one up", async ({ page }) => {
      await openApp(page, "/app/technicals/NIFTY50", undefined, (p) => candlesFor(p, () => dailyScenario(OPEN_DAY, false)));
      await expect(page.getByTestId("watch-novolume")).toContainText("Volume not available");
      await page.getByTestId("tech-events").locator('[data-testid^="event-breakout-breakout-up-"]').getByRole("button").click();
      await expect(page.getByTestId("event-how-breakout-breakout-up-230")).toContainText("Volume is not available for this symbol");
      await expect(page.getByTestId("tech-symbol")).toContainText("NIFTY50");
    });

    test("every time frame asks the candle feed for an interval and range the chart offers", async ({ page }) => {
      const seen: string[] = [];
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, (_s, i) => (i === "1D" ? dailyScenario(OPEN_DAY) : intradayScenario(i === "1h" ? 3600 : Number(i.replace(/\D/g, "")) * (i.endsWith("m") ? 60 : 3600), 5, OPEN_DAY, 13 * 60 + 45)), seen));
      await expect(page.getByTestId("tech-bars-note")).toBeVisible();
      expect(seen).toEqual(["?symbol=RELIANCE&interval=1D&range=1Y"]); // opening the page: one daily request
      const want: [string, string][] = [["1m", "5D"], ["3m", "5D"], ["5m", "5D"], ["10m", "5D"], ["15m", "5D"], ["30m", "1M"], ["1h", "1M"]];
      for (const [id, range] of want) {
        const before = seen.length;
        await page.getByTestId(`tf-${id}`).click();
        await expect(page.getByTestId(`tf-${id}`)).toHaveAttribute("aria-pressed", "true");
        await expect.poll(() => seen.length, { message: id }).toBeGreaterThan(before);
        expect(seen[seen.length - 1], id).toBe(`?symbol=RELIANCE&interval=${id}&range=${range}`);
        await expect(page.getByTestId("tech-bars-note")).toContainText("closed bar");
      }
      // back to 1D: the daily candles are already held, so no new request
      const n = seen.length;
      await page.getByTestId("tf-1D").click();
      await expect(page.getByTestId("tf-1D")).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("tech-bars-note")).toContainText("260 closed bars");
      expect(seen.length).toBe(n);
    });

    test("the candle feed fails: a message and a retry, nothing made up in its place", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, async (p) => {
        await p.route("**/api/candles**", (r) => r.fulfill({ status: 502, json: { source: "unavailable" } }));
      });
      await expect(page.getByTestId("tech-error")).toContainText("does not make numbers up");
      await expect(page.getByTestId("tech-counts")).toHaveCount(0);
      await expect(page.getByTestId("tech-pivots")).toHaveCount(0);
    });

    test("it fits the screen: nothing sideways, every control is 44 px high, and tapping an event opens its explanation", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => dailyScenario(OPEN_DAY)));
      await expect(page.getByTestId("tech-events")).toBeVisible();
      const over = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth, content: document.querySelector('[data-testid="app-content"]')!.scrollWidth, contentW: document.querySelector('[data-testid="app-content"]')!.clientWidth }));
      expect(over.doc).toBeLessThanOrEqual(over.win);
      expect(over.content).toBeLessThanOrEqual(over.contentW);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll('[data-testid="technicals"] button, [data-testid="technicals"] summary')]
          .map((b) => ({ id: b.getAttribute("data-testid") ?? b.textContent?.trim().slice(0, 30), h: b.getBoundingClientRect().height, w: b.getBoundingClientRect().width }))
          .filter((b) => b.h < 43.5 || b.w < 43.5)
      );
      expect(small).toEqual([]);
      // the pivot number line and the event charts sit inside the screen
      const box = (await page.getByTestId("pivot-line").boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(w);
      const first = page.getByTestId("tech-events").locator("li").first();
      await first.getByRole("button").click();
      await expect(first.locator('[data-testid^="event-how-"]')).toBeVisible();
      const how = (await first.locator('[data-testid^="event-how-"] svg').boundingBox())!;
      expect(how.x + how.width).toBeLessThanOrEqual(w);
    });

    test("screenshots for the report", async ({ page }) => {
      await openApp(page, "/app/technicals/RELIANCE", undefined, (p) => candlesFor(p, () => dailyScenario(OPEN_DAY)));
      await expect(page.getByTestId("tech-events")).toBeVisible();
      const SHOTS = "test-results/technicals";
      await page.screenshot({ path: `${SHOTS}/top-${w}.png` });
      await page.getByTestId("tech-pivots").scrollIntoViewIfNeeded();
      await page.getByTestId("tech-pivots").screenshot({ path: `${SHOTS}/pivots-${w}.png` });
      await page.getByTestId("tech-watch").screenshot({ path: `${SHOTS}/watch-${w}.png` });
      await page.getByTestId("tech-events").locator('[data-testid^="event-breakout-breakout-up-"]').getByRole("button").click();
      await page.getByTestId("tech-events").locator('[data-testid^="event-breakout-breakout-up-"]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/event-${w}.png` });
    });
  });
}

test.describe("how Technicals is reached", () => {
  test.use(phone(390, 844));

  test("Explore has a Technicals tile, and the Watchlist row sheet has a Technicals link beside Option chain", async ({ page }) => {
    await openApp(page, "/app/explore", undefined, (p) => candlesFor(p, () => dailyScenario(OPEN_DAY)));
    await page.getByTestId("explore-technicals").click();
    await expect(page).toHaveURL(/\/app\/technicals\/NIFTY50$/);
    await expect(page.getByTestId("tech-symbol")).toContainText("NIFTY50");

    await page.goto("/app/watchlist", { waitUntil: "domcontentloaded" }); // raw goto: a second page in the same test, the app shell is already hydrated by the first
    await openSheet(page, "RELIANCE");
    const sheet = page.getByTestId("symbol-sheet");
    await expect(sheet.getByTestId("sheet-technicals")).toHaveText("Technicals");
    const a = (await sheet.getByTestId("sheet-technicals").boundingBox())!;
    const b = (await sheet.getByTestId("sheet-chain").boundingBox())!;
    expect(Math.abs(a.y - b.y)).toBeLessThan(2); // the same row
    await sheet.getByTestId("sheet-technicals").click();
    await expect(page).toHaveURL(/\/app\/technicals\/RELIANCE$/);
    await expect(page.getByTestId("tech-counts")).toBeVisible();
  });

  test("any symbol that can open a chart opens Technicals; an address that is not a symbol is a 404", async ({ page }) => {
    await openApp(page, "/app/technicals/PERSISTENT", undefined, (p) => candlesFor(p, () => dailyScenario(OPEN_DAY)));
    await expect(page.getByTestId("tech-counts")).toBeVisible();
    await expect(page.getByTestId("tech-symbol")).toContainText("PERSISTENT");
    await gotoHydrated(page, "/app/technicals/IDX%20NIFTY%20IT");
    await expect(page.getByTestId("tech-symbol")).toContainText("NIFTY IT");
    const res = await page.goto("/app/technicals/NOT%20A%20SYMBOL!", { waitUntil: "domcontentloaded" }); // raw goto: a 404 has no app shell to wait for
    expect(res?.status()).toBe(404);
  });
});
