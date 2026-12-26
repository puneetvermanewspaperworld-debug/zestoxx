import { test, expect } from "@playwright/test";
import { account, phone, type PortfolioBlob } from "./action-helpers";
import { OPEN, openTrade } from "./chart-helpers";

/**
 * Two resting orders must never share an id. They used to be given `Date.now() + Math.random()`, and a number that size has room for only 4,096 different
 * fractions, so orders made in the same millisecond (the orders of an account being read back when the app opens) were given one id about once in 4,096 pairs:
 * the chart then drew one line twice, on the same spot ("SL 1,495.00" twice, covering itself: the failure seen once in chart-room.spec.ts), and cancelling or
 * filling one took the other with it. Here the random numbers are all the same, which is the worst case of that, and the ids must still differ, in the order the
 * orders were saved in. (Before the change: four tags with one id, the first line's words on all of them, one on top of another.)
 */
test.use(phone(390, 844));

const PLACED = OPEN.getTime();
const gtt = (side: "buy" | "sell", limitPrice: number, trigger: "above" | "below") => ({ symbol: "RELIANCE", side, qty: 10, limitPrice, time: "10:00:00", orderType: "GTT", placedDate: "2026-11-11", trigger, placedAtMs: PLACED });
const limit = (side: "buy" | "sell", limitPrice: number) => ({ symbol: "RELIANCE", side, qty: 10, limitPrice, time: "10:00:00", orderType: "LIMIT", placedDate: "2026-11-11" });
const FIVE: PortfolioBlob = account({ holdings: { RELIANCE: { qty: 10, avgPrice: 1520 } }, openOrders: [gtt("sell", 1495, "below"), gtt("sell", 1600, "above"), limit("sell", 1550), gtt("buy", 1580, "above")] });

test("orders read back together get different ids even if every random number is the same, so no two tags are one on top of the other", async ({ page }) => {
  await page.addInitScript(() => {
    Math.random = () => 0.5;
  });
  await page.route("**/api/portfolio", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: { ok: true } }) : r.fulfill({ json: FIVE })));
  await openTrade(page, "RELIANCE");
  await page.getByTestId("trade-lines").waitFor({ timeout: 15_000 });
  await expect.poll(() => page.locator('[data-testid^="trade-tag-"]').count()).toBe(5);
  // one look at all five at the same instant (not one after another, while the chart may still be settling)
  const tags = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid^="trade-tag-"]')].map((e) => {
      const b = e.getBoundingClientRect();
      return { id: e.getAttribute("data-testid"), kind: e.getAttribute("data-kind"), text: (e.textContent ?? "").trim(), x: b.x, y: b.y, w: b.width, h: b.height };
    })
  );
  expect(new Set(tags.map((t) => t.id)).size, "five different ids").toBe(5);
  expect(new Set(tags.map((t) => t.text)).size, "five different texts").toBe(5);
  // the lines come in the order the orders were saved in: average, stop-loss, target, limit order, GTT
  expect(tags.map((t) => t.kind)).toEqual(["avg", "stop", "target", "order", "gtt"]);
  for (let i = 0; i < tags.length; i++)
    for (let j = i + 1; j < tags.length; j++) {
      const a = tags[i];
      const b = tags[j];
      expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `"${a.text}" and "${b.text}" do not cover each other`).toBe(false);
    }
});
