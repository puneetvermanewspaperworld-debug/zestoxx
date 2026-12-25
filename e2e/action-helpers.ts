import { expect, type Locator, type Page } from "@playwright/test";
import { mockMarket } from "./chart-helpers";
import { gotoHydrated, hydrated } from "./hydrate";

/** Shared by the specs for the phone's action screens: the app on a phone, with the market and the server mocked, and the live price changeable. */
export const phone = (w = 390, h = 844) => ({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true });

export interface Mocked {
  puts: Record<string, unknown>[];
  px: { RELIANCE: number; TCS: number };
}

export interface PortfolioBlob {
  watchlist?: string[];
  cash?: number;
  holdings?: Record<string, { qty: number; avgPrice: number }>;
  orderLog?: unknown[];
  alerts?: unknown[];
  openOrders?: unknown[];
  notes?: Record<string, string>;
  sips?: unknown[];
  lists?: { name: string; symbols: string[] }[];
}

export const account = (o: PortfolioBlob = {}): PortfolioBlob => ({ watchlist: ["RELIANCE", "TCS"], cash: 1_000_000, holdings: {}, orderLog: [], alerts: [], ...o });

export async function openApp(page: Page, path = "/app/watchlist", portfolio: PortfolioBlob = account(), extra?: (page: Page) => Promise<void>): Promise<Mocked> {
  await mockMarket(page);
  const puts: Record<string, unknown>[] = [];
  const px = { RELIANCE: 1500, TCS: 4200 };
  await page.route("**/api/portfolio", (r) => {
    if (r.request().method() === "PUT") {
      puts.push(JSON.parse(r.request().postData() ?? "{}"));
      return r.fulfill({ json: { ok: true } });
    }
    return r.fulfill({ json: portfolio });
  });
  await page.route("**/api/market-data?asset=equity", (r) => r.fulfill({ json: { RELIANCE: { price: px.RELIANCE, prevClose: 1490 }, TCS: { price: px.TCS, prevClose: 4100 }, NIFTY50: { price: 25250, prevClose: 25200 } } }));
  await page.route("**/api/symbol-detail**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  await page.route("**/api/quotes**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  await page.route("**/api/watchlist?symbols=**", (r) => r.fulfill({ json: { source: "unavailable" } }));
  if (extra) await extra(page);
  await gotoHydrated(page, path);
  await page.getByTestId("app-content").waitFor();
  await hydrated(page.getByTestId("app-content"));
  // (on a screen without the notice, such as the option chain, it is in the page but hidden: only a visible one is dismissed)
  const x = page.getByTestId("guest-notice-dismiss");
  // (a click event rather than a mouse click: once the page is hydrated the notice is drawn, and on an address that opens an action
  // screen that layer covers it, so a real click would be refused as "intercepted" although the notice only has to be dismissed)
  if (await x.isVisible()) await x.dispatchEvent("click");
  await page.waitForTimeout(1000);
  return { puts, px };
}

export const lastPut = (puts: Record<string, unknown>[]) =>
  puts[puts.length - 1] as { cash?: number; holdings?: Record<string, { qty: number; avgPrice: number }>; openOrders?: Record<string, unknown>[]; alerts?: Record<string, unknown>[]; notes?: Record<string, string>; sips?: unknown[]; orderLog?: Record<string, unknown>[] } | undefined;

/** the row sheet of a watchlist symbol */
export async function openSheet(page: Page, symbol: string) {
  await page.getByTestId(`wl-open-${symbol}`).click();
  await expect(page.getByTestId("symbol-sheet")).toBeVisible();
}

export const screen = (page: Page) => page.getByTestId("action-screen");

/** Type into a field one character at a time, letting the app's 2 s price tick run between characters: the field must keep focus and end with the whole text. */
export async function typeKeepingFocus(page: Page, field: Locator, text: string): Promise<string> {
  await field.tap();
  await field.press("Control+a");
  await field.press("Backspace");
  let typed = "";
  for (const ch of text) {
    await page.keyboard.type(ch);
    typed += ch;
    await page.clock.runFor(2600);
    await page.waitForTimeout(100);
    expect(await field.evaluate((e) => e === document.activeElement), `still focused after typing "${typed}"`).toBe(true);
  }
  return field.inputValue();
}

/** let the clock run so the app's next price pull and tick happen */
export async function tick(page: Page) {
  await page.clock.runFor(30_000);
  await page.clock.runFor(5_000);
  await page.waitForTimeout(400);
}

/**
 * A message that shows for a few seconds (a toast) can come and go while the clock is being run, before a locator polling the page has looked.
 * Start recording what is added to the page before running the clock, then ask whether the text was seen: the recording does not depend on the
 * clock or on when the page is drawn.
 */
export async function recordAdded(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __added?: string[] };
    w.__added = [];
    new MutationObserver((ms) => {
      for (const m of ms) m.addedNodes.forEach((n) => w.__added!.push(n.textContent ?? ""));
    }).observe(document.body, { childList: true, subtree: true });
  });
}

export const sawAdded = (page: Page, text: RegExp, timeout = 15_000) =>
  expect.poll(() => page.evaluate(() => ((window as unknown as { __added?: string[] }).__added ?? []).join(" ")), { timeout, message: `the page never showed ${text}` }).toMatch(text);

/**
 * Start a page with an underlying already picked in the visit, as if it had been chosen on one of the three option pages (Buildup, Option chain, F&O
 * analyzer) a moment before. Without it those pages open on the Nifty 50. Set before any page script runs.
 */
export async function visitUnderlying(page: Page, id: string): Promise<void> {
  await page.addInitScript((v) => window.sessionStorage.setItem("zestoxx:underlying:visit", v), id);
}

/** the order ticket's "More options" fold: open it if it is closed */
export async function openMore(page: Page): Promise<void> {
  if (!(await page.getByTestId("more-options-body").isVisible())) await page.getByTestId("more-options-toggle").click();
}

/** the one small line under the ticket's button has an info icon with the long notes (the market-closed note and the paper-trading note): open it */
export async function openNoteInfo(page: Page): Promise<void> {
  await page.getByTestId("ticket-note-info").click();
  await page.getByTestId("ticket-note-sheet").waitFor();
}

/**
 * Put a sale on a stop-loss or a target, the way the ticket does it: the switches under "More options". Only the ones asked for are on (the stop-loss and the target are
 * switched off when they are not wanted); withTarget keeps a target on beside the stop-loss, which makes the pair.
 */
export async function setExit(page: Page, mode: "stoploss" | "target", withTarget = false): Promise<void> {
  await openMore(page);
  const want = { stoploss: mode === "stoploss", target: mode === "target" || withTarget };
  for (const id of ["stoploss", "target"] as const) {
    const sw = page.getByTestId(`switch-${id}`);
    if (((await sw.getAttribute("aria-checked")) === "true") !== want[id]) await sw.click();
  }
}
