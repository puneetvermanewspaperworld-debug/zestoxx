import { test, expect, type Page } from "@playwright/test";
import { simulateChain } from "../lib/options";
import { bsm } from "../lib/fno/pricing";
import { account, openApp } from "./action-helpers";
import { ROUTES } from "../scripts/mobile-audit";

/**
 * The tab sweep: on every route, at 320, 360, 390, 768 and 1280 wide, no tab, pill or chip, and no button or select the size of one, may have text
 * that clips or overflows its box. A tab grows to fit its text, or its row scrolls sideways; text that does not fit inside its box fails here.
 *
 * What counts as one: a button, link, tab, radio, summary or select up to 52px tall; and a small badge (a rounded-full span, a Chip). What is
 * checked: the text is not drawn outside its box (a button's own scrollWidth is not used: the 44px tap area every phone button gets is a pseudo-element
 * that counts toward it), a badge's box is not narrower than its content, a child that clips its own text (overflow hidden, an ellipsis) is not
 * clipping it, the control is on the screen (or inside a row that scrolls sideways, which is what a long row of tabs should do), no ancestor
 * clips it, and a select is wide enough for its longest option, since any of them can be the one it shows (selects hide their overflow, so that
 * one is measured).
 */
const WIDTHS = [320, 360, 390, 768, 1280];
const EXPIRIES = ["2026-11-12", "2026-11-19", "2026-11-26"];

/** the page-side check: returns a line for every tab-like thing whose text does not fit */
async function overflowing(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const seen = new Set<Element>();
    const text = (el: Element) => (el.textContent ?? "").trim().replace(/\s+/g, " ");
    const name = (el: Element) => `${el.tagName.toLowerCase()}${el.getAttribute("data-testid") ? `[${el.getAttribute("data-testid")}]` : ""} "${text(el).slice(0, 44)}"`;
    const shown = (el: Element) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && cs.display !== "contents";
    };
    const skip = (el: Element) => !!el.closest(".ticker-strip, svg, .sr-only, [aria-hidden='true'], canvas, [data-testid='trade-chart'], #chart-container, .tv-lightweight-charts");
    const candidates = document.querySelectorAll('button, a[href], [role="tab"], [role="radio"], summary, select, [class*="rounded-full"], [class~="rounded"]');
    const canvas = document.createElement("canvas").getContext("2d")!;
    for (const el of candidates) {
      if (seen.has(el) || skip(el) || !shown(el)) continue;
      seen.add(el);
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const isControl = el.matches('button, a[href], [role="tab"], [role="radio"], summary, select');
      const label = text(el);
      if (el.tagName !== "SELECT" && (!label || label.length > 60)) continue;
      if (isControl && r.height > 52) continue; // a list row or a card that is a button, not a tab
      if (!isControl && (r.height > 40 || el.children.length > 2)) continue; // a badge is small and plain
      const fit: string[] = [];
      if (el.tagName === "SELECT") {
        const s = el as HTMLSelectElement;
        canvas.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 20; // the arrow
        for (const o of s.options) {
          const need = canvas.measureText(o.textContent ?? "").width;
          if (need > room + 1) fit.push(`the option "${o.textContent}" needs ${Math.ceil(need)}px, the select has ${Math.floor(room)}px`);
        }
      } else if (cs.display !== "inline") {
        if (!isControl && el.scrollWidth > el.clientWidth + 1) fit.push(`content ${el.scrollWidth}px in a ${el.clientWidth}px box`);
        if (!isControl && cs.overflowY !== "visible" && el.scrollHeight > el.clientHeight + 1) fit.push(`content ${el.scrollHeight}px high in a ${el.clientHeight}px box`);
        const range = document.createRange();
        range.selectNodeContents(el);
        const tr = range.getBoundingClientRect();
        if (tr.width > 0 && (tr.right > r.right + 1 || tr.left < r.left - 1)) fit.push(`its text is drawn from ${Math.round(tr.left)} to ${Math.round(tr.right)}, outside its box ${Math.round(r.left)} to ${Math.round(r.right)}`);
        for (const d of el.querySelectorAll("*")) {
          const dc = getComputedStyle(d);
          if ((dc.overflowX === "hidden" || dc.overflowX === "clip") && d.scrollWidth > d.clientWidth + 1 && text(d)) fit.push(`"${text(d).slice(0, 30)}" is clipped inside it`);
        }
      }
      // on the screen, and not cut off by an ancestor: unless it is in a row that really scrolls sideways (a tab strip with more tabs than room is meant to)
      let scrolls = false;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const ac = getComputedStyle(a);
        if ((ac.overflowX === "auto" || ac.overflowX === "scroll") && a.scrollWidth > a.clientWidth + 1) { scrolls = true; break; }
      }
      if (!scrolls) {
        if (r.right > window.innerWidth + 1 || r.left < -1) fit.push(`it is drawn from ${Math.round(r.left)} to ${Math.round(r.right)} on a ${window.innerWidth}px screen`);
        for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
          const ac = getComputedStyle(a);
          if (ac.overflowX === "hidden" || ac.overflowX === "clip") {
            const ar = a.getBoundingClientRect();
            if (r.right > ar.right + 1 || r.left < ar.left - 1) { fit.push(`cut off by its container (${Math.round(ar.left)} to ${Math.round(ar.right)})`); break; }
          }
        }
      }
      if (fit.length) out.push(`${name(el)}: ${fit.join("; ")}`);
    }
    return out;
  });
}

/** an F&O snapshot for the analyzer, with a few expiries */
function snapshot() {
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

async function mocks(page: Page) {
  await page.route("**/api/fno/snapshot**", (r) => r.fulfill({ json: snapshot() }));
  await page.route("**/api/options-chain**", (r) => {
    const e = new URL(r.request().url()).searchParams.get("expiry") ?? EXPIRIES[0];
    return r.fulfill({ json: { ...simulateChain("NIFTY50", 25250, e, new Date("2026-11-11T08:20:00Z")), source: "live", expiry: e, expiries: EXPIRIES } });
  });
  await page.route("**/api/option-expiries**", (r) => r.fulfill({ json: { source: "live", expiries: EXPIRIES, lot: 65 } }));
  await page.route("**/api/option-quote**", (r) => r.fulfill({ json: { source: "unavailable" } }));
}

test.describe("no tab, pill or chip has text that does not fit its box", () => {
  for (const r of ROUTES) {
    test(r.name, async ({ page }) => {
      test.setTimeout(240_000);
      const problems: string[] = [];
      for (const w of WIDTHS) {
        const phone = w < 768;
        await page.setViewportSize({ width: w, height: 800 });
        if (r.path === "/") {
          await page.goto("/", { waitUntil: "domcontentloaded" }); // raw goto: the landing page has no app shell to wait for
          await page.waitForTimeout(1500);
        } else {
          await openApp(page, r.path, account(), mocks);
          if (r.ready) await page.waitForSelector(r.ready, { timeout: 30_000 }).catch(() => {});
          await page.waitForTimeout(800);
        }
        void phone;
        for (const p of await overflowing(page)) problems.push(`${r.name} @${w}: ${p}`);
      }
      expect(problems, problems.join("\n")).toEqual([]);
    });
  }

  // states that show more tabs than the first view
  test("the option chain's expiry and underlying controls, the chart screen's chain tab and the movers tabs", async ({ page }) => {
    test.setTimeout(600_000);
    const problems: string[] = [];
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 800 });
      await openApp(page, "/app/trade/NIFTY50", account(), mocks);
      await page.waitForTimeout(800);
      const chainTab = page.getByTestId("tab-chain");
      if (await chainTab.isVisible().catch(() => false)) {
        await chainTab.click();
        await page.getByTestId("chain-spot-row").waitFor({ timeout: 15_000 }).catch(() => {});
        await page.waitForTimeout(500);
      }
      for (const p of await overflowing(page)) problems.push(`trade chain tab @${w}: ${p}`);
      await openApp(page, "/app/movers", account(), mocks);
      for (const sub of await page.getByRole("tab").all()) {
        if (!(await sub.isVisible())) continue;
        await sub.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(150);
        for (const p of await overflowing(page)) problems.push(`movers tab @${w}: ${p}`);
      }
    }
    expect([...new Set(problems)], [...new Set(problems)].join("\n")).toEqual([]);
  });
});

test("the sweep itself: it catches a clipped button, a clipped chip, a select too narrow for its option and a tab off the screen, and passes a row that scrolls", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.setContent(`
    <body style="margin:0;font:16px sans-serif">
      <button id="a" style="width:30px;height:32px;overflow:hidden;white-space:nowrap">A long tab label</button>
      <div><span id="b" class="rounded-full" style="display:inline-block;width:20px;height:20px;overflow:hidden;white-space:nowrap">chip text</span></div>
      <div><select id="c" style="width:60px"><option>12 Nov · 1d</option><option>29 Dec · 48d</option></select></div>
      <div style="position:absolute;left:340px;top:200px"><button id="d" style="white-space:nowrap">Off the screen</button></div>
      <div style="overflow-x:auto;width:200px;white-space:nowrap" id="row"><button style="margin-left:300px">Scrolls into view</button></div>
      <div><button id="ok" style="padding:4px 12px">A tab that fits</button></div>
    </body>`);
  const found = await overflowing(page);
  const text = found.join("\n");
  expect(text).toContain("A long tab label");
  expect(text).toContain("chip text");
  expect(text).toContain("12 Nov");
  expect(text).toContain("Off the screen");
  expect(text).not.toContain("Scrolls into view");
  expect(text).not.toContain("A tab that fits");
});
