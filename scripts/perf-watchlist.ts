/**
 * Time to the first real price for each row of the starter Watchlist, in a phone-sized Chrome, against a running `next start`.
 *
 *   npx next start -p 3500
 *   BASE=http://localhost:3500 RUNS=3 THROTTLE=1 npx tsx --tsconfig tsconfig.json scripts/perf-watchlist.ts
 *
 * Nothing is mocked except the account (/api/portfolio answers an empty account), so every price is the real feed's. Every row's price text is
 * sampled for a few seconds; the real price is the text each row settles on (the feeds poll every 15-25 s, so nothing moves again inside the
 * window), and the time it first showed that text is the row's time to the real price. The time anything with a digit first showed is printed too:
 * before the fix a row showed a seeded simulation price at once, which is not a real price. THROTTLE=1 adds a phone-ish network (100 ms round
 * trip, 4 Mbit/s down, 1.5 up) and a 4x slower CPU.
 */
import { chromium } from "@playwright/test";

const BASE = process.env.BASE ?? "http://localhost:3500";
const RUNS = Number(process.env.RUNS ?? 3);
const THROTTLE = process.env.THROTTLE === "1";
/** LASTKNOWN=1: a returning visitor, whose device already holds a real quote from earlier for each row (a different price, so the live one is told apart) */
const LASTKNOWN = process.env.LASTKNOWN === "1";
const ROWS = ["NIFTY50", "BANKNIFTY", "SENSEX", "BTC", "IDX INDIA VIX"];
const short = (s: string) => s.replace("IDX ", "");

const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

async function once(browser: Awaited<ReturnType<typeof chromium.launch>>) {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.addInitScript("window.__name = (f) => f;");
  if (LASTKNOWN) {
    const at = Date.now() - 2 * 3_600_000;
    const saved = Object.fromEntries(ROWS.map((s, i) => [s, { price: 1000 + i, changePct: 0.5, at }]));
    await ctx.addInitScript(([k, v]) => window.localStorage.setItem(k, v), ["zx.last-quotes.v1", JSON.stringify(saved)] as const);
  }
  const page = await ctx.newPage();
  await page.route("**/api/portfolio", (r) =>
    r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: { cash: 1_000_000, holdings: {}, orderLog: [], alerts: [] } })
  );
  const cdp = await ctx.newCDPSession(page);
  if (THROTTLE) {
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 100, downloadThroughput: (4 * 1024 * 1024) / 8, uploadThroughput: (1.5 * 1024 * 1024) / 8 });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  }
  const reqs: { url: string; end: number }[] = [];
  const t0 = Date.now();
  page.on("requestfinished", (rq) => {
    const u = rq.url();
    if (/\/api\/(market-data|watchlist|quotes)/.test(u)) reqs.push({ url: u.replace(BASE, ""), end: Date.now() - t0 });
  });
  const first: Record<string, { t: number; text: string }> = {};
  const last: Record<string, { t: number; text: string }> = {};
  await page.goto("/app/watchlist", { waitUntil: "commit" });
  const end = Date.now() + (THROTTLE ? 14_000 : 6_000);
  while (Date.now() < end) {
    const texts = await page
      .evaluate((rows) => Object.fromEntries(rows.map((s) => [s, document.querySelector(`[data-testid="wl-price-${s}"]`)?.textContent ?? null])), ROWS)
      .catch(() => null);
    const t = Date.now() - t0;
    if (texts)
      for (const s of ROWS) {
        const v = texts[s];
        if (!v || !/[0-9]/.test(v)) continue;
        if (first[s] === undefined) first[s] = { t, text: v };
        if (last[s] === undefined || last[s].text !== v) last[s] = { t, text: v };
      }
    await page.waitForTimeout(20);
  }
  await ctx.close();
  return { first, last, reqs };
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  const real: Record<string, number[]> = Object.fromEntries(ROWS.map((s) => [s, []]));
  const anyDigit: Record<string, number[]> = Object.fromEntries(ROWS.map((s) => [s, []]));
  for (let i = 0; i < RUNS; i++) {
    const { first, last, reqs } = await once(browser);
    console.log(`run ${i + 1} real price at (ms):`, ROWS.map((s) => `${short(s)}=${last[s]?.t ?? "never"}`).join("  "));
    console.log("   first digit on screen (ms:text):", ROWS.map((s) => `${short(s)}=${first[s] ? `${first[s].t}:${first[s].text}` : "none"}`).join("  "));
    console.log("   requests done at:", reqs.map((r) => `${r.url.replace("/api/", "").slice(0, 40)}=${r.end}`).join(" | "));
    for (const s of ROWS) {
      if (last[s]) real[s].push(last[s].t);
      if (first[s]) anyDigit[s].push(first[s].t);
    }
  }
  console.log("median real price ms:", ROWS.map((s) => `${short(s)}=${real[s].length ? median(real[s]) : "never"}`).join("  "));
  console.log("median first digit ms:", ROWS.map((s) => `${short(s)}=${anyDigit[s].length ? median(anyDigit[s]) : "never"}`).join("  "));
  await browser.close();
})();
