/**
 * How long the Buildup page takes to show a new time window, in a phone-sized Chrome, against a running `next start` with the real feeds.
 *
 *   npx next start -p 3500
 *   BASE=http://localhost:3500 THROTTLE=1 npx tsx --tsconfig tsconfig.json scripts/perf-buildup.ts
 *
 * Nothing is mocked except the account. For each tap on a window chip it times how long until the chart shows that window with its bars drawn (no
 * "Loading…", the window text changed, and the bars' drawing differs from before). The first tap needs the minute bars; the taps after it should not.
 * THROTTLE=1 adds a phone-ish network (100 ms round trip, 4 Mbit/s down, 1.5 up) and a 4x slower CPU. TAPS is a comma list of chip labels.
 */
import { chromium } from "@playwright/test";

const BASE = process.env.BASE ?? "http://localhost:3500";
const THROTTLE = process.env.THROTTLE === "1";
const TAPS = (process.env.TAPS ?? "30m,5m,1h,100m,10m,Since prev close,1m,30m").split(",");

async function main() {
  const browser = await chromium.launch({ channel: "chrome" });
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.addInitScript("window.__name = (f) => f;");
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
  const reqs: { url: string; at: number; ms: number; bytes: number }[] = [];
  const t0 = Date.now();
  page.on("requestfinished", async (rq) => {
    const u = rq.url();
    if (!/\/api\/(buildup|options-chain)/.test(u)) return;
    const sizes = await rq.sizes().catch(() => null);
    const t = rq.timing();
    reqs.push({ url: u.replace(BASE, "").slice(0, 70), at: Date.now() - t0, ms: Math.round(t.responseEnd), bytes: sizes?.responseBodySize ?? 0 });
  });

  const state = () =>
    page.evaluate(() => {
      const svg = document.querySelector('[data-testid="oi-svg"]');
      const h = svg ? svg.innerHTML : "";
      let x = 0;
      for (let i = 0; i < h.length; i++) x = (x * 31 + h.charCodeAt(i)) | 0;
      return {
        text: document.querySelector('[data-testid="oi-window"]')?.textContent ?? "",
        loading: !!document.querySelector('[data-testid="oi-loading"]'),
        sig: svg ? `${h.length}:${x}` : "",
        unavailable: /unavailable|rate-limiting|couldn't|no minute data|has no data/i.test(document.body.innerText),
      };
    });

  const loadStart = Date.now();
  await page.goto("/app/buildup", { waitUntil: "commit" });
  for (;;) {
    const s = await state().catch(() => null);
    if (s && s.sig && !s.loading) break;
    if (Date.now() - loadStart > 60_000) throw new Error("the chart never appeared");
    await page.waitForTimeout(25);
  }
  console.log(`chart first drawn (Since prev close): ${Date.now() - loadStart} ms after navigation${THROTTLE ? " (throttled)" : ""}`);
  await page.waitForTimeout(2500); // let any prefetch settle before the first tap

  for (const label of TAPS) {
    const before = await state();
    const t1 = Date.now();
    await page.getByRole("button", { name: label, exact: true }).click();
    let after = before;
    for (;;) {
      after = await state();
      if (!after.loading && after.sig && after.text !== before.text && after.sig !== before.sig) break;
      if (after.unavailable && !after.loading) break;
      if (Date.now() - t1 > 40_000) {
        after = { ...after, text: "TIMED OUT" };
        break;
      }
      await page.waitForTimeout(10);
    }
    console.log(`tap ${label.padEnd(16)} -> chart shows it after ${String(Date.now() - t1).padStart(6)} ms   (${after.text.slice(0, 60)})`);
    await page.waitForTimeout(600);
  }
  console.log("buildup requests:", reqs.map((r) => `${r.url} @${r.at}ms ${r.bytes}B`).join(" | "));
  await browser.close();
}
main();
