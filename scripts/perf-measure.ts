/**
 * Phone smoothness measurements (npm run perf). Repeatable: the same screens, the same mocked data and the same throttling every time, so a number from
 * before a change can be set against one from after it.
 *
 *   needs: a production build running, e.g.  npm run build && npx next start -p 3101
 *   run:   PERF_BASE_URL=http://localhost:3101 PERF_TAG=before npm run perf
 *   out:   test-results/perf-<tag>.json, or PERF_OUT (and a table on the console). Nothing here is committed or compared with a pass mark.
 *
 * What is measured, on a 390x844 phone (touch, 2x), with the CPU slowed 4x (Chrome's own throttle) and the market "open" (the page's clock is moved to
 * 11 Nov 2026, 13:50 IST, so the 3 s quote poll runs). The server answers every /api call from the same canned data (nothing leaves the machine, no real
 * feed is asked), so the numbers are the app's own cost, not the network's.
 *
 *   a  tabMs        tap on a bottom-bar tab -> the new screen's content is drawn (first visit, and median of the revisits)
 *   b  inp          Event Timing duration of a tap (input delay + handlers + next paint), and tap -> result drawn, for a row, a button and a sheet
 *   c  scroll/tick  long tasks (>50 ms) and dropped frames while a list is scrolled, and while quotes update with the page otherwise idle
 *   d  cls          layout shift of a cold load
 *   e  js           JS the route loads (gzip, from the build's own chunks), what is shared by every route and what is the route's own
 *   f  renders      components that re-rendered, rows that re-rendered, DOM nodes touched, per quote tick (React's commit hook)
 *   g  polls        requests per minute by endpoint, over 30 s of the screen sitting open
 */
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import path from "node:path";
import { simulateChain, type OptionChain } from "../lib/options";
import { candleRows } from "../e2e/chart-helpers";
import { chainFor as buildupChain, barsFor } from "../e2e/buildup-fixtures";
import { bsm } from "../lib/fno/pricing";

const BASE = process.env.PERF_BASE_URL ?? "http://localhost:3101";
const TAG = process.env.PERF_TAG ?? "run";
const ONLY = (process.env.PERF_ONLY ?? "").split(",").filter(Boolean);
const RUNS = Number(process.env.PERF_RUNS ?? 3);
const THROTTLE = Number(process.env.PERF_CPU ?? 4);
export const W = 390;
const H = 844;
const OPEN_AT = Date.parse("2026-11-11T13:50:00+05:30");

// ---------------------------------------------------------------------------------------------------------------- canned data

const FEED_PRICE: Record<string, [number, number]> = {
  RELIANCE: [1500, 1490], TCS: [4200, 4100], INFY: [1842, 1830], HDFCBANK: [1679, 1665], SBIN: [812, 808], TATAMOTORS: [968, 960],
  NIFTY50: [25250, 25200], SENSEX: [82000, 81500], BANKNIFTY: [56000, 55800], "IDX INDIA VIX": [13.42, 13.72],
};
const OTHERS = ["ITC", "LT", "WIPRO", "AXISBANK", "MARUTI", "TITAN", "ONGC", "NTPC", "COALINDIA", "BHARTIARTL"];
const WATCH = ["NIFTY50", "BANKNIFTY", "SENSEX", "IDX INDIA VIX", "RELIANCE", "TCS", "INFY", "HDFCBANK", "SBIN", "TATAMOTORS", "BTC", "ETH", "SOL", ...OTHERS];
const HOLD = ["RELIANCE", "TCS", "INFY", "HDFCBANK", "SBIN", "TATAMOTORS", ...OTHERS];

const holdings = Object.fromEntries(HOLD.map((s, i) => [s, { qty: 5 + i * 3, avgPrice: Math.round((FEED_PRICE[s]?.[0] ?? 300 + i * 90) * (0.9 + (i % 5) * 0.03)) }]));
const orderLog = Array.from({ length: 60 }, (_, i) => ({
  id: 1000 + i, symbol: HOLD[i % HOLD.length], side: i % 3 === 0 ? "sell" : "buy", qty: 1 + (i % 7), price: 400 + i * 11, mode: "market", orderType: "MARKET", status: "EXECUTED",
  time: `1${i % 10}:${String(10 + (i % 50)).padStart(2, "0")}:00`, date: "2026-11-1" + (i % 2),
}));
const openOrders = Array.from({ length: 6 }, (_, i) => ({ id: 2000 + i, symbol: HOLD[i], side: "buy", qty: 2 + i, limitPrice: 100 + i * 7, time: "10:15:00", orderType: i % 2 ? "GTT" : "LIMIT", placedDate: "2026-11-11", trigger: i % 2 ? "below" : undefined, placedAtMs: OPEN_AT - 3_600_000 }));
const PORTFOLIO = { watchlist: WATCH, cash: 1_000_000, holdings, orderLog, alerts: [], openOrders, lists: [{ name: "Banks", symbols: ["HDFCBANK", "SBIN", "AXISBANK"] }, { name: "IT", symbols: ["TCS", "INFY", "WIPRO"] }] };

const EXPIRIES = ["2026-11-12", "2026-11-19", "2026-11-26"];
const relChain = (): OptionChain => {
  const c = simulateChain("RELIANCE", 1500, EXPIRIES[0], new Date("2026-11-11T08:20:00Z"));
  for (const r of c.rows) {
    r.call.key = `NSE_FO|C${r.strike}`;
    r.put.key = `NSE_FO|P${r.strike}`;
  }
  return { ...c, underlying: "RELIANCE", source: "live", expiry: EXPIRIES[0], expiries: EXPIRIES } as OptionChain;
};
const liveQuote = { source: "live", ltp: 18.35, change: 2.1, changePct: 12.92, open: 16.5, high: 19.4, low: 15.9, prevClose: 16.25, bids: [], asks: [], totalBuyQty: 40000, totalSellQty: 52000, volume: 123000, oi: 410000, avgPrice: 17.8, lowerCircuit: 0, upperCircuit: 0 };
const optBars = (n = 60) =>
  Array.from({ length: n }, (_, i) => {
    const t = Date.UTC(2026, 10, 11, 3, 45 + i * 5);
    const c = 16 + Math.sin(i / 5) * 2 + i * 0.03;
    return [t, c - 0.2, c + 0.6, c - 0.7, c, 1000 + i * 10, 400_000 + i * 120];
  });
function fnoSnapshot() {
  const spot = 25255.05;
  const now = "2026-11-11T13:50:12+05:30";
  const T = 5.9 / 365;
  const leg = (type: "CE" | "PE", k: number) => {
    const p = bsm(type, spot, k, T, 0.16, 0.065, 0.013).price;
    return { ltp: p, bid: p - 0.5, ask: p + 0.5, oi: 1000, iv: 16, delta: null, gamma: null, theta: null, vega: null, lastTrade: now };
  };
  const chain = [];
  for (let k = 24500; k <= 26000; k += 50) chain.push({ strike: k, ce: leg("CE", k), pe: leg("PE", k) });
  return { asOf: now, feedAsOf: now, source: "live", underlying: "NIFTY", expiry: "2026-11-17", expiries: ["2026-11-17", "2026-11-24", "2026-12-29"], spot, vix: 16, vixPrevClose: 15.5, vixPercentile: 50, atmIv: 16, lot: 65, step: 50, pcr: 1, chain, indexPE: null };
}

/** Every /api call is answered here, never by the server: the same answer shape the real routes give. `ticks` counts the quote answers (what a "quote tick" is). */
async function mock(page: Page, state: { ticks: number }, calls: { t: number; url: string; syms?: number }[]) {
  const t0 = Date.now();
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/")) calls.push({ t: Date.now() - t0, url: u.pathname + (u.searchParams.get("asset") ? `?asset=${u.searchParams.get("asset")}` : ""), syms: u.searchParams.get("symbols") ? u.searchParams.get("symbols")!.split(",").length : undefined });
  });
  await page.route("**/api/**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  const drift = (base: number, i: number) => +(base * (1 + 0.0008 * Math.sin(state.ticks * 1.7 + i))).toFixed(2);
  await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: PORTFOLIO })));
  await page.route("**/api/market-data?asset=equity", (r) => {
    state.ticks++;
    return r.fulfill({ json: Object.fromEntries(Object.entries(FEED_PRICE).map(([s, [p, c]], i) => [s, { price: drift(p, i), prevClose: c }])) });
  });
  await page.route("**/api/market-data?asset=crypto", (r) => r.fulfill({ json: { BTC: { price: drift(91500, 1), prevClose: 90500 }, ETH: { price: drift(3125, 2), prevClose: 3100 }, SOL: { price: drift(178, 3), prevClose: 175 } } }));
  await page.route("**/api/market-data?asset=equity-ohlc", (r) => r.fulfill({ json: { RELIANCE: candleRows("RELIANCE", "1D", "1Y"), TCS: candleRows("TCS", "1D", "1Y"), NIFTY50: candleRows("NIFTY50", "1D", "1Y") } }));
  await page.route("**/api/market-data?asset=crypto-ohlc", (r) => r.fulfill({ json: {} }));
  await page.route("**/api/watchlist?symbols=**", (r) => {
    const syms = decodeURIComponent(new URL(r.request().url()).searchParams.get("symbols") ?? "").split(",").filter(Boolean);
    return r.fulfill({
      json: { source: "live", asOf: new Date().toISOString(), rows: syms.map((s, i) => ({ symbol: s, name: s, ltp: drift(300 + i * 90, i), change: 3.2, changePct: 0.8, volume: 100000, at: Date.now() })) },
    });
  });
  // the held, ordered and alerted symbols the app asks about itself, every 3 s: answered as the real route does (/api/quotes), the same prices /api/watchlist gives
  await page.route("**/api/quotes**", (r) => {
    const syms = decodeURIComponent(new URL(r.request().url()).searchParams.get("symbols") ?? "").split(",").filter(Boolean);
    return r.fulfill({ json: { source: "live", quotes: Object.fromEntries(syms.map((s, i) => [s, { state: "live", ltp: drift(300 + i * 90, i), prevClose: 300 + i * 90 - 3.2, name: s, at: Date.now() }])) } });
  });
  await page.route("**/api/candles**", (r) => {
    const u = new URL(r.request().url());
    const symbol = u.searchParams.get("symbol") ?? "RELIANCE";
    if (symbol.includes("|") || symbol.includes("_")) return r.fulfill({ json: { source: "live", symbol, bars: optBars() } });
    return r.fulfill({ json: { source: "live", symbol, bars: candleRows(symbol, u.searchParams.get("interval") ?? "1D", u.searchParams.get("range") ?? "1Y") } });
  });
  await page.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: EXPIRIES, lot: 250 } }));
  await page.route("**/api/options-chain**", (r) => {
    const q = new URL(r.request().url()).searchParams;
    if (q.get("underlying") === "NIFTY") return r.fulfill({ json: buildupChain() });
    return r.fulfill({ json: relChain() });
  });
  await page.route("**/api/option-quote**", (r) => r.fulfill({ json: liveQuote }));
  await page.route("**/api/option-candles**", (r) => r.fulfill({ json: { source: "live", bars: optBars() } }));
  await page.route("**/api/buildup-bars**", (r) => r.fulfill({ json: barsFor() }));
  await page.route("**/api/fno/snapshot**", (r) => r.fulfill({ json: fnoSnapshot() }));
  await page.route("**/api/watchlist-search**", (r) => r.fulfill({ json: { results: [{ symbol: "RELIANCE", name: "Reliance Industries", kind: "equity", fno: true }, { symbol: "NIFTY50", name: "Nifty 50 Index", kind: "index", fno: true }] } }));
}

// ---------------------------------------------------------------------------------------------------------------- in the page

/** Installed before the app's own scripts: observers for long tasks, layout shift and event timing, a frame recorder, and (when asked) the commit hook React reports to. */
function pageProbe(opts: { hook: boolean; openAt: number }) {
  const w = window as unknown as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  // the market is open: only Date moves, timers and performance.now() are the real ones
  const RealDate = Date;
  const off = opts.openAt - RealDate.now();
  class Shifted extends RealDate {
    constructor(...a: unknown[]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (a.length === 0) super(RealDate.now() + off); else super(...(a as [any]));
    }
    static now() {
      return RealDate.now() + off;
    }
  }
  (window as unknown as { Date: unknown }).Date = Shifted;

  const P = (w.__perf = { long: [] as { s: number; d: number }[], shifts: [] as { s: number; v: number }[], events: [] as { n: string; s: number; d: number; id: number }[], frames: [] as number[], fcp: 0, lcp: 0, recording: false, commits: [] as { fibers: number; mounts: number; rows: number; hostProps: number }[], muts: 0, who: {} as Record<string, number>, rowRe: /^wl-row-/ });
  const watch = (type: string, cb: (e: any) => void, extra: object = {}) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      new PerformanceObserver((l) => l.getEntries().forEach(cb)).observe({ type, buffered: true, ...extra });
    } catch {}
  };
  watch("longtask", (e) => P.long.push({ s: e.startTime, d: e.duration }));
  watch("layout-shift", (e) => { if (!e.hadRecentInput) P.shifts.push({ s: e.startTime, v: e.value }); });
  watch("event", (e) => P.events.push({ n: e.name, s: e.startTime, d: e.duration, id: e.interactionId }), { durationThreshold: 16 });
  watch("paint", (e) => { if (e.name === "first-contentful-paint") P.fcp = e.startTime; });
  watch("largest-contentful-paint", (e) => { P.lcp = e.startTime; });
  // frames: the time between one animation frame and the next
  let last = 0;
  const loop = (t: number) => {
    if (P.recording) {
      if (last) P.frames.push(t - last);
      last = t;
    } else last = 0;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  // tap -> result drawn
  w.__tap = { t0: 0, t1: 0, sel: "" };
  addEventListener("pointerdown", (e) => { w.__tap.t0 = e.timeStamp; w.__tap.t1 = 0; }, { capture: true, passive: true });
  w.__waitFor = (sel: string) => {
    w.__tap.sel = sel;
    const seen = () => { const el = document.querySelector(sel); return !!el && (el as HTMLElement).getBoundingClientRect().height > 0; };
    const done = () => requestAnimationFrame(() => setTimeout(() => { w.__tap.t1 = performance.now(); }, 0));
    if (seen()) return done();
    const mo = new MutationObserver(() => { if (seen()) { mo.disconnect(); done(); } });
    mo.observe(document, { childList: true, subtree: true, attributes: true });
  };

  if (opts.hook) {
    // what React tells a devtools extension: after every commit, the tree. A component rendered when its fiber is flagged PerformedWork, and only the parts of
    // the tree that were cloned in this commit are walked (as React's own devtools do), so a branch that bailed out is not counted.
    const mo = new MutationObserver((l) => { P.muts += l.length; });
    addEventListener("DOMContentLoaded", () => mo.observe(document, { childList: true, subtree: true, attributes: true, characterData: true }));
    const isComp = (t: number) => t === 0 || t === 1 || t === 11 || t === 14 || t === 15;
    const walk = (next: any, prev: any, acc: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      if (isComp(next.tag)) {
        if (next.flags & 1) {
          acc.fibers++;
          // which component: its source text, to tell the minified names apart (what rendered how often)
          const t = next.type?.type ?? next.type?.render ?? next.type;
          const k = typeof t === "function" ? (t.displayName || t.name || "") + "|" + String(t).replace(/\\s+/g, " ").slice(0, 110) : String(next.tag);
          P.who[k] = (P.who[k] ?? 0) + 1;
        }
      }
      else if (next.tag === 5) {
        if (next.memoizedProps !== prev.memoizedProps) {
          acc.hostProps++;
          const id = next.memoizedProps?.["data-testid"];
          if (typeof id === "string" && P.rowRe.test(id)) acc.rows++;
        }
      }
      if (next.child !== prev.child) {
        for (let c = next.child; c; c = c.sibling) {
          if (c.alternate) walk(c, c.alternate, acc);
          else mount(c, acc);
        }
      }
    };
    const mount = (f: any, acc: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      acc.mounts++;
      for (let c = f.child; c; c = c.sibling) mount(c, acc);
    };
    const hook = {
      supportsFiber: true,
      renderers: new Map(),
      inject(r: unknown) { const id = this.renderers.size + 1; this.renderers.set(id, r); return id; },
      onCommitFiberRoot(_id: number, root: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
        if (!P.recording) return;
        const acc = { fibers: 0, mounts: 0, rows: 0, hostProps: 0 };
        const cur = root.current;
        if (cur.alternate) walk(cur, cur.alternate, acc);
        P.commits.push(acc);
      },
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      checkDCE() {},
      isDisabled: false,
    };
    Object.defineProperty(window, "__REACT_DEVTOOLS_GLOBAL_HOOK__", { value: hook, configurable: true, writable: true });
  }
}

// ---------------------------------------------------------------------------------------------------------------- driving

export interface Ctx { page: Page; cdp: CDPSession; ctx: BrowserContext; state: { ticks: number }; calls: { t: number; url: string; syms?: number }[] }

export async function newPage(browser: Browser, hook = false): Promise<Ctx> {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const state = { ticks: 0 };
  const calls: { t: number; url: string }[] = [];
  // (the TypeScript runner wraps named functions in a helper called __name: the page needs one too)
  await page.addInitScript(`window.__name = window.__name || ((f) => f); (${pageProbe.toString()})(${JSON.stringify({ hook, openAt: OPEN_AT })});`);
  await page.addInitScript(() => localStorage.setItem("zestoxx:guest-notice:v1", "1")); // (harmless if the key is not the app's)
  await mock(page, state, calls);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });
  return { page, cdp, ctx, state, calls };
}

const median = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)] : NaN);
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const r1 = (n: number) => Math.round(n * 10) / 10;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function load(c: Ctx, url: string, ready: string) {
  await c.page.goto(BASE + url, { waitUntil: "domcontentloaded" });
  await c.page.waitForSelector(ready, { state: "visible", timeout: 60_000 });
  // hydrated: React has put its props on the shell
  await c.page.waitForFunction(() => { const n = document.querySelector('[data-testid="app-content"]') ?? document.body.firstElementChild; return !!n && Object.keys(n).some((k) => k.startsWith("__reactProps")); }, undefined, { timeout: 60_000 });
  await sleep(1500);
  const x = c.page.getByTestId("guest-notice-dismiss");
  if (await x.isVisible().catch(() => false)) await x.dispatchEvent("click");
  await sleep(700);
}

/** a finger tap on an element's centre (real touch events, so the browser's own Event Timing sees it) */
export async function tapOn(c: Ctx, sel: string) {
  const el = c.page.locator(sel).first();
  await el.scrollIntoViewIfNeeded();
  const b = (await el.boundingBox())!;
  await c.page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
}

/** tap, and say how long until `ready` is drawn (tap time from the browser's own event stamp) and how long the tap's event took (Event Timing) */
export async function tapUntil(c: Ctx, tapSel: string, ready: string, timeoutMs = 20_000) {
  await c.page.evaluate(() => { (window as any).__perf.events.length = 0; }); // eslint-disable-line @typescript-eslint/no-explicit-any
  await c.page.evaluate((s) => (window as any).__waitFor(s), ready); // eslint-disable-line @typescript-eslint/no-explicit-any
  await tapOn(c, tapSel);
  await c.page.waitForFunction(() => (window as any).__tap.t1 > 0, undefined, { timeout: timeoutMs }); // eslint-disable-line @typescript-eslint/no-explicit-any
  await sleep(150);
  return c.page.evaluate(() => {
    const w = window as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    const ev = (w.__perf.events as { n: string; d: number }[]).filter((e) => e.n === "pointerup" || e.n === "click" || e.n === "pointerdown");
    return { ms: w.__tap.t1 - w.__tap.t0, eventMs: ev.length ? Math.max(...ev.map((e) => e.d)) : 0 };
  });
}

const busy = async (c: Ctx) => {
  const m = (await c.cdp.send("Performance.getMetrics")).metrics;
  const g = (n: string) => m.find((x) => x.name === n)?.value ?? 0;
  return { task: g("TaskDuration"), script: g("ScriptDuration"), layout: g("LayoutDuration"), style: g("RecalcStyleDuration"), at: g("Timestamp") };
};

async function record<T>(c: Ctx, fn: () => Promise<T>) {
  await c.cdp.send("Performance.enable");
  const b0 = await busy(c);
  await c.page.evaluate(() => { const p = (window as any).__perf; p.frames.length = 0; p.long.length = 0; p.commits.length = 0; p.muts = 0; p.recording = true; }); // eslint-disable-line @typescript-eslint/no-explicit-any
  const ticks0 = c.state.ticks;
  const out = await fn();
  const b1 = await busy(c);
  const wall = b1.at - b0.at;
  const cpu = { busyPct: r1((100 * (b1.task - b0.task)) / wall), scriptMs: Math.round((b1.script - b0.script) * 1000), layoutMs: Math.round((b1.layout - b0.layout) * 1000), styleMs: Math.round((b1.style - b0.style) * 1000), wallMs: Math.round(wall * 1000) };
  const m = await c.page.evaluate(() => {
    const p = (window as any).__perf; // eslint-disable-line @typescript-eslint/no-explicit-any
    p.recording = false;
    return { frames: p.frames as number[], long: p.long as { s: number; d: number }[], commits: p.commits as { fibers: number; mounts: number; rows: number; hostProps: number }[], muts: p.muts as number };
  });
  return { out, ticks: c.state.ticks - ticks0, cpu, ...m };
}

/** frames that took longer than one 60 Hz frame, as frames lost: a 50 ms frame is 2 lost (it should have been 16.7) */
function jank(frames: number[]) {
  const lost = sum(frames.map((d) => (d > 25 ? Math.round(d / 16.7) - 1 : 0)));
  const sorted = [...frames].sort((a, b) => a - b);
  return { frames: frames.length, lost, slow33: frames.filter((d) => d > 33).length, p95: r1(sorted[Math.floor(sorted.length * 0.95)] ?? 0), max: r1(sorted[sorted.length - 1] ?? 0) };
}
const longSummary = (l: { d: number }[]) => ({ n: l.length, totalMs: Math.round(sum(l.map((x) => x.d))), blockingMs: Math.round(sum(l.map((x) => Math.max(0, x.d - 50)))), maxMs: Math.round(Math.max(0, ...l.map((x) => x.d))) });

/** two flicks up and one down on a scroller with the finger (CDP's own scroll gesture: the browser scrolls it as it would for a thumb) */
export async function scrollList(c: Ctx, sel: string) {
  const b = (await c.page.locator(sel).first().boundingBox())!;
  const x = b.x + b.width / 2;
  const y = b.y + Math.min(b.height - 80, 500);
  for (const dist of [-700, -700, 900]) {
    await c.cdp.send("Input.synthesizeScrollGesture", { x, y, yDistance: dist, speed: 1800, gestureSourceType: "touch" });
    await sleep(350);
  }
}

// ---------------------------------------------------------------------------------------------------------------- screens

interface Screen {
  id: string;
  label: string;
  url: string;
  ready: string;
  /** a scroller to flick (a list), if the screen has one */
  scroller?: string;
  /** the rows that count in the render check */
  rowRe?: string;
  /** extra setup after load */
  prep?: (c: Ctx) => Promise<void>;
  /** buttons/sheet taps to time: [label, tap selector, ready selector, undo selector?] */
  taps?: [string, string, string, string?][];
  /** the page that is opened from another one (not a bottom-bar tab) */
  via?: { from: string; fromReady: string; tap: string };
}

const nav = (id: string) => `[data-testid="nav-${id}"]`;
const BAR_SCREENS: Screen[] = [
  { id: "watchlist", label: "Watchlist", url: "/app/watchlist", ready: '[data-testid^="wl-open-"]', scroller: '[data-testid="app-content"]', rowRe: "^wl-row-", taps: [["row tap -> sheet", '[data-testid="wl-open-RELIANCE"]', '[data-testid="symbol-sheet"]', '[data-testid="symbol-sheet"] [aria-label="Close"]'], ["button: Edit", '[data-testid="wl-edit"]', '[data-testid="wl-edit"][aria-pressed="true"]', '[data-testid="wl-edit"]']] },
  { id: "portfolio", label: "Portfolio", url: "/app/portfolio", ready: '[data-testid="pf-current"]', scroller: '[data-testid="app-content"]', rowRe: "^pf-row-" },
  { id: "orders", label: "Orders", url: "/app/orders", ready: '[data-testid="phone-orders"]', scroller: '[data-testid="app-content"]' },
  { id: "explore", label: "Explore", url: "/app/explore", ready: '[data-testid="phone-explore"]', scroller: '[data-testid="app-content"]' },
  { id: "account", label: "Account", url: "/app/account", ready: '[data-testid="phone-account"]' },
];
const OTHER_SCREENS: Screen[] = [
  { id: "chart", label: "Share chart (RELIANCE)", url: "/app/trade/RELIANCE", ready: '[data-testid="trade-chart"] canvas', via: { from: "/app/watchlist", fromReady: '[data-testid="wl-open-RELIANCE"]', tap: "SHEET" } },
  { id: "chain-oi", label: "Option chain (OI)", url: "/app/options", ready: '[data-testid="chain-spot-row"]', scroller: '[data-testid="chain-scroll"]', via: { from: "/app/explore", fromReady: '[data-testid="explore-options"]', tap: '[data-testid="explore-options"]' } },
  { id: "buildup", label: "Buildup page", url: "/app/buildup", ready: '[data-testid="oi-chart"]', scroller: '[data-testid="app-content"]', via: { from: "/app/explore", fromReady: '[data-testid="explore-buildup"]', tap: '[data-testid="explore-buildup"]' } },
  { id: "fno", label: "F&O analyzer", url: "/app/fno", ready: '[data-testid="priced-at"]', scroller: '[data-testid="app-content"]', via: { from: "/app/explore", fromReady: '[data-testid="explore-fno"]', tap: '[data-testid="explore-fno"]' } },
  { id: "technicals", label: "Technicals", url: "/app/technicals/RELIANCE", ready: '[data-testid="chart-chips"], [data-testid="reads-list"]', scroller: '[data-testid="app-content"]' },
];

// ---------------------------------------------------------------------------------------------------------------- static: JS size

function jsSizes() {
  const dir = path.resolve(".next");
  const stats = JSON.parse(readFileSync(path.join(dir, "diagnostics/route-bundle-stats.json"), "utf8")) as { route: string; firstLoadChunkPaths: string[] }[];
  const gz = new Map<string, number>();
  const size = (p: string) => {
    const f = path.resolve(p.replace(/\\/g, "/"));
    if (!gz.has(f)) gz.set(f, existsSync(f) ? gzipSync(readFileSync(f)).length : 0);
    return gz.get(f)!;
  };
  const raw = (p: string) => { const f = path.resolve(p.replace(/\\/g, "/")); return existsSync(f) ? readFileSync(f).length : 0; };
  const tabs = stats.filter((s) => s.route.startsWith("/app"));
  const counts = new Map<string, number>();
  for (const s of tabs) for (const p of new Set(s.firstLoadChunkPaths)) counts.set(p, (counts.get(p) ?? 0) + 1);
  const shared = [...counts].filter(([, n]) => n === tabs.length).map(([p]) => p);
  const out: Record<string, { gzipKB: number; rawKB: number; sharedKB: number; ownKB: number; chunks: number }> = {};
  for (const s of tabs) {
    const own = s.firstLoadChunkPaths.filter((p) => !shared.includes(p));
    out[s.route] = { gzipKB: r1(sum(s.firstLoadChunkPaths.map(size)) / 1024), rawKB: r1(sum(s.firstLoadChunkPaths.map(raw)) / 1024), sharedKB: r1(sum(shared.map(size)) / 1024), ownKB: r1(sum(own.map(size)) / 1024), chunks: s.firstLoadChunkPaths.length };
  }
  return { routes: out, sharedGzipKB: r1(sum(shared.map(size)) / 1024), sharedChunks: shared.length, routesCounted: tabs.length };
}

// ---------------------------------------------------------------------------------------------------------------- run

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  // (Playwright empties test-results/ when a test run starts: PERF_OUT keeps a result somewhere else)
  const file = process.env.PERF_OUT ?? `test-results/perf-${TAG}.json`;
  mkdirSync("test-results", { recursive: true });
  const prev = existsSync(file) && ONLY.length ? JSON.parse(readFileSync(file, "utf8")) : {};
  const save = () => writeFileSync(file, JSON.stringify(result, null, 2));
  const result: Record<string, any> = { ...prev, tag: TAG, base: BASE, cpuThrottle: THROTTLE, viewport: `${W}x${H}`, runs: RUNS, at: new Date().toISOString(), js: jsSizes(), screens: prev.screens ?? {}, tabs: prev.tabs ?? {} }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const want = (id: string) => !ONLY.length || ONLY.includes(id);

  // ---- a: the bottom-bar tabs, one session through them all, first time and revisits
  if (want("tabs")) {
    const c = await newPage(browser);
    await load(c, "/app/watchlist", '[data-testid^="wl-open-"]');
    const firsts: Record<string, number> = {};
    const again: Record<string, number[]> = {};
    const events: Record<string, number[]> = {};
    const order = ["orders", "portfolio", "explore", "account", "watchlist"];
    const ready = Object.fromEntries(BAR_SCREENS.map((s) => [s.id, s.ready]));
    for (let round = 0; round < 1 + RUNS; round++) {
      for (const id of order) {
        const r = await tapUntil(c, nav(id), ready[id]);
        if (round === 0) firsts[id] = r1(r.ms);
        else (again[id] ??= []).push(r1(r.ms));
        (events[id] ??= []).push(r1(r.eventMs));
        await sleep(600);
      }
    }
    result.tabs = Object.fromEntries(order.map((id) => [id, { firstVisitMs: firsts[id], revisitMs: median(again[id]), revisits: again[id], eventTimingMs: median(events[id]) }]));
    await c.ctx.close();
    save();
  }

  // ---- per screen
  for (const s of [...BAR_SCREENS, ...OTHER_SCREENS]) {
    if (!want(s.id)) continue;
    process.stderr.write(`-- ${s.id}\n`);
    const row: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any

    // cold load: FCP, LCP, layout shift, blocking time, bytes
    const cold: { fcp: number; lcp: number; cls: number; tbt: number; ready: number; js: number; hydrate: number }[] = [];
    for (let i = 0; i < RUNS; i++) {
      const c = await newPage(browser);
      const bytes = { js: 0 };
      c.page.on("response", async (res) => { if (res.url().includes("/_next/static/") && res.url().endsWith(".js")) { const h = await res.allHeaders(); bytes.js += Number(h["content-length"] ?? 0); } });
      const t0 = Date.now();
      await c.page.goto(BASE + s.url, { waitUntil: "domcontentloaded" });
      await c.page.waitForSelector(s.ready, { state: "visible", timeout: 60_000 });
      const readyMs = Date.now() - t0;
      await sleep(2500);
      const m = await c.page.evaluate(() => {
        const p = (window as any).__perf; // eslint-disable-line @typescript-eslint/no-explicit-any
        const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
        return { fcp: p.fcp, lcp: p.lcp, cls: p.shifts.reduce((a: number, b: { v: number }) => a + b.v, 0), tbt: p.long.reduce((a: number, b: { d: number }) => a + Math.max(0, b.d - 50), 0), hydrate: nav.domContentLoadedEventEnd };
      });
      cold.push({ ...m, ready: readyMs, js: bytes.js });
      await c.ctx.close();
    }
    row.cold = { fcpMs: Math.round(median(cold.map((x) => x.fcp))), lcpMs: Math.round(median(cold.map((x) => x.lcp))), readyMs: Math.round(median(cold.map((x) => x.ready))), cls: +median(cold.map((x) => x.cls)).toFixed(3), tbtMs: Math.round(median(cold.map((x) => x.tbt))), jsTransferKB: r1(median(cold.map((x) => x.js)) / 1024) };

    // the warm page: scrolling, quote ticks, polling, taps, renders
    let c = await newPage(browser);
    if (s.via) {
      // opened the way a person gets there: from the page before
      await load(c, s.via.from, s.via.fromReady);
      let r;
      if (s.via.tap === "SHEET") {
        await tapUntil(c, '[data-testid="wl-open-RELIANCE"]', '[data-testid="symbol-sheet"]');
        await sleep(500);
        r = await tapUntil(c, '[data-testid="sheet-chart"]', s.ready);
      } else r = await tapUntil(c, s.via.tap, s.ready);
      row.openFromAppMs = r1(r.ms);
      row.openEventMs = r1(r.eventMs);
      await sleep(2500);
    } else {
      await load(c, s.url, s.ready);
    }
    await s.prep?.(c);

    // quote ticks with the page idle
    const idle = await record(c, async () => { await sleep(10_500); });
    row.quoteTicks = {
      ticks: idle.ticks,
      long: longSummary(idle.long),
      jank: jank(idle.frames),
      cpu: idle.cpu,
    };
    await c.ctx.close();
    {
      const h = await newPage(browser, true);
      await load(h, s.url, s.ready);
      if (s.rowRe) await h.page.evaluate((re) => { (window as any).__perf.rowRe = new RegExp(re); }, s.rowRe); // eslint-disable-line @typescript-eslint/no-explicit-any
      const n = await record(h, async () => { await sleep(10_500); });
      Object.assign(row.quoteTicks, {
        commitsPerTick: r1(n.commits.length / Math.max(1, n.ticks)),
        componentRendersPerTick: r1(sum(n.commits.map((x) => x.fibers)) / Math.max(1, n.ticks)),
        rowsRerenderedPerTick: r1(sum(n.commits.map((x) => x.rows)) / Math.max(1, n.ticks)),
        domMutationsPerTick: r1(n.muts / Math.max(1, n.ticks)),
      });
      if (process.env.PERF_WHO) row.who = Object.entries(await h.page.evaluate(() => (window as any).__perf.who as Record<string, number>)).sort((a, b) => b[1] - a[1]).slice(0, 40); // eslint-disable-line @typescript-eslint/no-explicit-any
      await h.ctx.close();
    }
    // (the rest is timed on a fresh page, loaded straight at the screen)
    c = await newPage(browser);
    await load(c, s.url, s.ready);

    // polling: requests while the screen sits open for 30 s
    const n0 = c.calls.length;
    await sleep(30_000);
    const seen = c.calls.slice(n0);
    const by: Record<string, number> = {};
    for (const q of seen) by[q.url] = (by[q.url] ?? 0) + 1;
    row.requestsPerMin = Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v * 2]));
    // the symbols asked for in a request that names them (the share list of /api/watchlist, the held and ordered ones of /api/quotes), per minute
    row.symbolsPerMin = Object.fromEntries(Object.entries(Object.groupBy(seen.filter((q) => q.syms), (q) => q.url)).map(([k, v]) => [k, 2 * (v ?? []).reduce((s, q) => s + (q.syms ?? 0), 0)]));

    // scrolling
    if (s.scroller) {
      const sc = await record(c, () => scrollList(c, s.scroller!));
      row.scroll = { long: longSummary(sc.long), jank: jank(sc.frames), cpu: sc.cpu, commits: sc.commits.length };
    }

    // taps: a button, a row, a sheet
    if (s.taps) {
      row.taps = {};
      for (const [label, tap, ready, undo] of s.taps) {
        const ms: number[] = [];
        const ev: number[] = [];
        for (let i = 0; i < RUNS; i++) {
          const r = await tapUntil(c, tap, ready).catch(() => null);
          if (!r) break;
          ms.push(r1(r.ms));
          ev.push(r1(r.eventMs));
          await sleep(400);
          if (undo) { await tapOn(c, undo).catch(() => {}); await sleep(700); }
        }
        row.taps[label] = { tapToDrawnMs: median(ms), eventTimingMs: median(ev), samples: ms };
      }
    }
    // the first Buy of a visit, on a fresh page each time, a second after the sheet is up: the order screen's code may not be part of the page
    if (s.id === "watchlist") {
      const ms: number[] = [];
      const ev: number[] = [];
      for (let i = 0; i < RUNS; i++) {
        const f = await newPage(browser);
        await load(f, s.url, s.ready);
        await tapUntil(f, '[data-testid="wl-open-RELIANCE"]', '[data-testid="symbol-sheet"]');
        await sleep(1000);
        const r = await tapUntil(f, '[data-testid="sheet-buy"]', '[data-testid="action-submit"]').catch(() => null);
        if (r) {
          ms.push(r1(r.ms));
          ev.push(r1(r.eventMs));
        }
        await f.ctx.close();
      }
      row.taps = { ...row.taps, "sheet Buy -> order screen (first)": { tapToDrawnMs: median(ms), eventTimingMs: median(ev), samples: ms } };
    }
    result.screens[s.id] = row;
    save();
    await c.ctx.close();
  }

  // ---- the chain's three views and the contract chart, in one session
  if (want("chain")) {
    process.stderr.write("-- chain views\n");
    const c = await newPage(browser, true);
    await c.page.addInitScript(() => sessionStorage.setItem("zestoxx:underlying:visit", "RELIANCE"));
    await load(c, "/app/options", '[data-testid="chain-spot-row"]');
    const views: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
    for (const [id, ready] of [["greeks", '[data-testid="chain-view-greeks"][aria-checked="true"]'], ["buildup", '[data-testid="chain-legend"]'], ["oi", '[data-testid="chain-view-oi"][aria-checked="true"]']] as const) {
      const ms: number[] = [];
      const ev: number[] = [];
      for (let i = 0; i < RUNS; i++) {
        for (const other of ["oi", "greeks", "buildup"].filter((x) => x !== id)) { await tapOn(c, `[data-testid="chain-view-${other}"]`).catch(() => {}); await sleep(900); break; }
        const r = await tapUntil(c, `[data-testid="chain-view-${id}"]`, ready).catch(() => null);
        if (r) { ms.push(r1(r.ms)); ev.push(r1(r.eventMs)); }
        await sleep(500);
      }
      views[id] = { tapToDrawnMs: median(ms), eventTimingMs: median(ev), samples: ms };
    }
    for (const id of ["greeks", "buildup"]) {
      await tapOn(c, `[data-testid="chain-view-${id}"]`).catch(() => {});
      await sleep(1200);
      const sc = await record(c, () => scrollList(c, '[data-testid="chain-scroll"]'));
      views[id].scroll = { long: longSummary(sc.long), jank: jank(sc.frames) };
      const idle = await record(c, async () => { await sleep(10_500); });
      views[id].quoteTicks = { ticks: idle.ticks, long: longSummary(idle.long), jank: jank(idle.frames), componentRendersPerTick: r1(sum(idle.commits.map((x) => x.fibers)) / Math.max(1, idle.ticks)), domMutationsPerTick: r1(idle.muts / Math.max(1, idle.ticks)) };
    }
    // the contract chart: tap a strike, then its chart
    await tapOn(c, `[data-testid="chain-view-oi"]`).catch(() => {});
    await sleep(800);
    const k = await tapUntil(c, '[data-testid="chain-ce-1500"]', '[data-testid="contract-chart"]').catch(() => null);
    if (k) views.contractSheet = { tapToDrawnMs: r1(k.ms), eventTimingMs: r1(k.eventMs) };
    const cc = await tapUntil(c, '[data-testid="contract-chart"]', '[data-testid="contract-chart-full"] canvas').catch(() => null);
    if (cc) views.contractChart = { tapToDrawnMs: r1(cc.ms), eventTimingMs: r1(cc.eventMs) };
    await sleep(2500);
    const idle = await record(c, async () => { await sleep(10_500); });
    views.contractChartTicks = { ticks: idle.ticks, long: longSummary(idle.long), jank: jank(idle.frames), componentRendersPerTick: r1(sum(idle.commits.map((x) => x.fibers)) / Math.max(1, idle.ticks)) };
    result.chain = views;
    save();
    await c.ctx.close();
  }

  await browser.close();
  save();
  report(result);
  process.stderr.write(`wrote ${file}\n`);
}

function report(r: Record<string, any>) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const line = (...c: (string | number)[]) => console.log(c.map((x) => String(x).padEnd(14)).join(""));
  console.log(`\n== ${r.tag}: ${r.viewport}, CPU x${r.cpuThrottle}, ${r.runs} runs (median)\n`);
  console.log("-- JS per route (gzip KB): total / shared by all / own");
  for (const [k, v] of Object.entries<any>(r.js.routes)) line(k, v.gzipKB, v.sharedKB, v.ownKB); // eslint-disable-line @typescript-eslint/no-explicit-any
  console.log("\n-- bottom-bar tabs: first visit ms / revisit ms / event ms");
  for (const [k, v] of Object.entries<any>(r.tabs)) line(k, v.firstVisitMs, v.revisitMs, v.eventTimingMs); // eslint-disable-line @typescript-eslint/no-explicit-any
  console.log("\n-- screens: FCP / LCP / ready / CLS / TBT | idle long tasks / lost frames | renders per tick / rows / DOM | scroll long tasks / lost frames");
  for (const [k, v] of Object.entries<any>(r.screens)) // eslint-disable-line @typescript-eslint/no-explicit-any
    line(k, v.cold.fcpMs, v.cold.lcpMs, v.cold.readyMs, v.cold.cls, v.cold.tbtMs, "|", v.quoteTicks.long.n, v.quoteTicks.jank.lost, "|", v.quoteTicks.componentRendersPerTick, v.quoteTicks.rowsRerenderedPerTick, v.quoteTicks.domMutationsPerTick, "|", v.scroll?.long.n ?? "-", v.scroll?.jank.lost ?? "-");
}

// (run as a script; importing it, to reuse its page setup, must not start a run)
if (/perf-measure\.ts$/.test(process.argv[1] ?? "")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
