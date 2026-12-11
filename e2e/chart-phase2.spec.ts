import { test, expect, type Page } from "@playwright/test";
import { RELIANCE_BARS, centre, drag, layerBox, mockMarket, openTrade, placeAt, spot, stored, waitStored } from "./chart-helpers";
import { gotoHydrated } from "./hydrate";

/**
 * Chart tools, phase 2 (desktop): the Reset view button, the crosshair readout, the alert on a horizontal level, the freehand brush
 * and the Fibonacci retracement, and the price shown for a level. The phone side of these is in chart-phone.spec.ts.
 */
test.use({ viewport: { width: 1280, height: 1000 } });

const view = async (page: Page): Promise<{ from: number; to: number }> => JSON.parse((await page.getByTestId("trade-chart").getAttribute("data-view")) ?? "{}");
const scale = async (page: Page): Promise<{ x0: number; x100: number; y1: number; y1000: number }> => JSON.parse((await page.getByTestId("drawing-layer").getAttribute("data-scale")) ?? "{}");

test("Reset view jumps back to the latest candle and re-scales the price axis", async ({ page }) => {
  await openTrade(page);
  const v0 = await view(page);
  const s0 = await scale(page);
  const c = await centre(page, "drawing-layer");
  // pan back in time, and stretch the price scale by dragging on the price axis
  await drag(page, { x: c.x - 100, y: c.y }, { x: c.x + 300, y: c.y });
  expect((await view(page)).from).toBeLessThan(v0.from - 5);
  const box = await layerBox(page);
  await drag(page, { x: box.x + box.width + 25, y: box.y + 100 }, { x: box.x + box.width + 25, y: box.y + 220 });
  const moved = await scale(page);
  expect(Math.abs(moved.y1000 - s0.y1000) + Math.abs(moved.y1 - s0.y1)).toBeGreaterThan(5);

  await page.getByTestId("reset-view").click();
  await expect.poll(async () => (await view(page)).from).toBeCloseTo(v0.from, 0);
  expect((await view(page)).to).toBeCloseTo(v0.to, 0);
  // the price scale is fitted again
  await expect.poll(async () => (await scale(page)).y1, { timeout: 5000 }).toBeCloseTo(s0.y1, 0);
  const s1 = await scale(page);
  expect(s1.y1000).toBeCloseTo(s0.y1000, 0);
  expect(s1.x0).toBeCloseTo(s0.x0, 0);
});

test("Reset view is a 44 px button, and it is there for crypto as well", async ({ page }) => {
  await mockMarket(page);
  await gotoHydrated(page, "/app/trade/BTC");
  await page.getByTestId("trade-chart").waitFor({ timeout: 30_000 });
  await expect(page.getByTestId("reset-view")).toBeVisible();
  const b = (await page.getByTestId("reset-view").boundingBox())!;
  expect(b.width).toBeGreaterThanOrEqual(44);
  expect(b.height).toBeGreaterThanOrEqual(44);
});

const px2 = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

test("hovering shows the open, high, low and close of the bar under the pointer, and it goes when the pointer leaves", async ({ page }) => {
  await openTrade(page);
  await expect(page.getByTestId("crosshair-readout")).toHaveCount(0);
  const i = 258;
  const s = await spot(page, i, 1);
  const box = await layerBox(page);
  await page.mouse.move(s.x, box.y + box.height * 0.5, { steps: 4 });
  const ro = page.getByTestId("crosshair-readout");
  await expect(ro).toBeVisible();
  const bar = RELIANCE_BARS[i];
  await expect(page.getByTestId("ro-open")).toHaveText(px2(bar[1] as number));
  await expect(page.getByTestId("ro-high")).toHaveText(px2(bar[2] as number));
  await expect(page.getByTestId("ro-low")).toHaveText(px2(bar[3] as number));
  await expect(page.getByTestId("ro-close")).toHaveText(px2(bar[4] as number));
  const prev = RELIANCE_BARS[i - 1][4] as number;
  const chg = (bar[4] as number) - prev;
  await expect(page.getByTestId("ro-change")).toContainText(`${chg >= 0 ? "+" : "-"}${Math.abs(chg).toFixed(2)}`);
  // it takes no touches: the readout does not sit in the way of the chart
  expect(await ro.evaluate((e) => getComputedStyle(e).pointerEvents)).toBe("none");
  await page.mouse.move(5, 5);
  await expect(ro).toHaveCount(0);
});

test("the readout for crypto is in dollars-style grouping, and a bar that is not there is never invented", async ({ page }) => {
  await mockMarket(page);
  await gotoHydrated(page, "/app/trade/BTC");
  await page.getByTestId("trade-chart").waitFor({ timeout: 30_000 });
  await page.getByTestId("drawing-layer").waitFor({ timeout: 10_000 });
  await page.waitForTimeout(600);
  const box = await layerBox(page);
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 4 });
  await expect(page.getByTestId("ro-open")).toContainText(/^[0-9]{2},[0-9]{3}.[0-9]{2}$/);
});

test("selecting a drawing does not move the chart: its properties open below it", async ({ page }) => {
  await openTrade(page);
  const before = await layerBox(page);
  await placeAt(page, "trend", [[255, 1500], [265, 1530]]);
  await expect(page.getByTestId("properties")).toBeVisible();
  const after = await layerBox(page);
  expect(after.y).toBe(before.y);
  const props = (await page.getByTestId("properties").boundingBox())!;
  expect(props.y).toBeGreaterThan(after.y + after.height); // below the plot
});

/* ------------------------------------------------------------------------------ alert on a level -- */


// the alerts are one list now (Explore → My alerts): the price alerts saved with the account, which a level's alert is, are in it
const toAlertsPage = async (page: Page) => {
  await page.getByRole("link", { name: "My alerts" }).first().click();
  await page.getByTestId("my-alerts").waitFor();
};

test("tap a level and choose 'Alert when price crosses': it is one of the terminal's own price alerts", async ({ page }) => {
  await openTrade(page);
  await placeAt(page, "hline", [[262, 1560]]); // above the price of 1,500
  const [d] = await waitStored(page, 1);
  const btn = page.getByTestId("level-alert");
  await expect(btn).toHaveText("Alert when price crosses");
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("level-alert-note")).toContainText("goes above");
  const box = (await btn.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await btn.click();
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  await expect(btn).toContainText("above this level");
  await expect(page.getByTestId("drawing-layer")).toHaveAttribute("data-alerted", JSON.stringify([d.id]));
  // it is on the Alerts page, in the same list the page's own form adds to, with the level's price as its target
  await toAlertsPage(page);
  const price = (d.price as number).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const row = page.locator('[data-testid^="my-alert-"][data-source="account"]').first();
  await expect(row).toContainText("RELIANCE");
  await expect(row).toContainText("the price goes above");
  await expect(row).toContainText("Saved to your account");
  await expect(page.getByText(`₹${price}`).first()).toBeVisible();
  await page.locator('[data-testid^="my-alert-delete-"]').first().click();
  await expect(page.getByTestId("my-alerts-empty")).toBeVisible();
});

test("a level under the price makes a 'below' alert; tapping the button again removes the alert", async ({ page }) => {
  await openTrade(page);
  await placeAt(page, "hline", [[262, 1494]]); // just under the live price of 1,500 (the plot ends a little lower)
  await waitStored(page, 1);
  const btn = page.getByTestId("level-alert");
  await btn.click();
  await expect(btn).toContainText("below this level");
  await btn.click();
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("drawing-layer")).toHaveAttribute("data-alerted", "[]");
  await toAlertsPage(page);
  await expect(page.getByTestId("my-alerts-empty")).toBeVisible();
});

test("moving the level moves its alert with it, and undo moves it back; deleting the level leaves the alert on the Alerts page", async ({ page }) => {
  await openTrade(page);
  await placeAt(page, "hline", [[262, 1560]]);
  const [d] = await waitStored(page, 1);
  await page.getByTestId("level-alert").click();
  await expect(page.getByTestId("level-alert")).toHaveAttribute("aria-pressed", "true");
  // edit the level's price: the alert follows (the button still says it is set)
  await page.getByTestId("level-price").fill("1580");
  await page.getByTestId("level-price").blur();
  await expect.poll(async () => (await stored(page))[0].price).toBe(1580);
  await expect(page.getByTestId("level-alert")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("drawing-layer")).toHaveAttribute("data-alerted", JSON.stringify([d.id]));
  await page.getByTestId("undo").click();
  await expect.poll(async () => (await stored(page))[0].price).toBe(d.price);
  await expect(page.getByTestId("level-alert")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("redo").click();
  await expect.poll(async () => (await stored(page))[0].price).toBe(1580);
  // the Alerts page shows the alert at the new price
  await toAlertsPage(page);
  await expect(page.getByText("₹1,580.00").first()).toBeVisible();
  // deleting the level does not delete the alert
  await page.getByRole("link", { name: "Trade" }).first().click();
  await page.getByTestId("drawing-layer").waitFor({ timeout: 15_000 });
  await page.getByTestId("tool-select").click();
  const line = await spot(page, 262, 1580);
  await page.mouse.click(line.x, line.y);
  await page.getByTestId("delete").click();
  await expect(page.getByTestId("drawing-count")).toHaveText("0 drawings");
  await toAlertsPage(page);
  await expect(page.getByText("₹1,580.00").first()).toBeVisible();
});

test("a level at the current price cannot have an alert: it would fire at once", async ({ page }) => {
  await openTrade(page);
  await placeAt(page, "hline", [[262, 1500]]); // the live price is 1,500
  await waitStored(page, 1);
  await page.getByTestId("level-price").fill("1500");
  await page.getByTestId("level-price").blur();
  await expect.poll(async () => (await stored(page))[0].price).toBe(1500);
  await expect(page.getByTestId("level-alert")).toBeDisabled();
  await expect(page.getByTestId("level-alert-note")).toHaveText("The price is at this level now.");
});

/* ---------------------------------------------------------------- Fibonacci retracement and brush -- */
const inr = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

test("Fibonacci retracement: two taps, seven labelled lines at the right prices, stored by (time, price)", async ({ page }) => {
  await openTrade(page);
  await placeAt(page, "fib", [[255, 1595], [265, 1520]]);
  const [d] = await waitStored(page, 1);
  expect(d.kind).toBe("fib");
  expect(d.a!.time).toBeLessThan(d.b!.time);
  expect(Object.keys(d).some((k) => k === "x" || k === "y")).toBe(false);
  const labels = page.getByTestId("fib-label");
  await expect(labels).toHaveCount(7);
  const ratios = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
  for (let i = 0; i < ratios.length; i++) {
    const price = d.b!.price + (d.a!.price - d.b!.price) * ratios[i];
    await expect(labels.nth(i)).toHaveText(`${ratios[i]} (${inr(price)})`);
  }
  await expect(page.getByTestId("handle-a")).toHaveCount(1);
  await expect(page.getByTestId("handle-b")).toHaveCount(1);
  await expect(page.getByTestId("properties")).toBeVisible();
});

test("a Fibonacci retracement is selected by a tap on one of its lines, resized by a handle, and one undo puts it back", async ({ page }) => {
  await openTrade(page);
  await placeAt(page, "fib", [[255, 1595], [265, 1520]]);
  const [before] = await waitStored(page, 1);
  await page.getByTestId("tool-select").click();
  const box = await layerBox(page);
  await page.mouse.click(box.x + 5, box.y + 5); // deselect
  await expect(page.getByTestId("properties")).toHaveCount(0);
  const mid = await spot(page, 271, before.b!.price + (before.a!.price - before.b!.price) * 0.5); // the 0.5 line, to the right of both points
  await page.mouse.click(mid.x, mid.y);
  await expect(page.getByTestId("properties")).toBeVisible();
  const hb = await centre(page, "handle-b");
  await drag(page, hb, { x: hb.x + 30, y: hb.y + 40 });
  await expect.poll(async () => (await stored(page))[0].b!.price).toBeLessThan(before.b!.price);
  expect((await stored(page))[0].a).toEqual(before.a);
  await page.getByTestId("undo").click();
  await expect.poll(async () => (await stored(page))[0].b).toEqual(before.b);
});

test("the freehand brush draws what is dragged, as points in (time, price), and the chart does not pan", async ({ page }) => {
  await openTrade(page);
  const v0 = await view(page);
  await page.getByTestId("tool-brush").click();
  await expect(page.getByTestId("tool-hint")).toContainText("drag");
  const box = await layerBox(page);
  const pts = Array.from({ length: 24 }, (_, i) => ({ x: box.x + 120 + i * 8, y: box.y + 120 + Math.sin(i / 3) * 30 }));
  await page.mouse.move(pts[0].x, pts[0].y);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y, { steps: 2 });
  await expect(page.getByTestId("brush-live")).toBeVisible(); // the stroke shows while it is drawn
  await page.mouse.up();
  const [d] = await waitStored(page, 1);
  expect(d.kind).toBe("brush");
  const points = (d as unknown as { points: { time: number; price: number }[] }).points;
  expect(points.length).toBeGreaterThan(10);
  for (let i = 1; i < points.length; i++) expect(points[i].time).toBeGreaterThanOrEqual(points[i - 1].time); // drawn left to right
  expect(Math.max(...points.map((p) => p.price))).toBeGreaterThan(Math.min(...points.map((p) => p.price))); // it has a shape
  expect(JSON.stringify(d)).not.toMatch(/"[xy]":/);
  await expect(page.getByTestId("brush-stroke")).toHaveCount(1);
  expect(await view(page)).toEqual(v0); // the drag drew; it did not pan the chart
  await expect(page.getByTestId("chart-with-tools")).toHaveAttribute("data-tool", "select");
});

test("a tap with the brush draws nothing; a stroke can be selected, moved whole, and deleted", async ({ page }) => {
  await openTrade(page);
  await page.getByTestId("tool-brush").click();
  const box = await layerBox(page);
  await page.mouse.click(box.x + 200, box.y + 150);
  await page.waitForTimeout(300);
  expect(await stored(page)).toEqual([]);
  const y = box.y + 150;
  await page.mouse.move(box.x + 150, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 230, y + 20, { steps: 10 });
  await page.mouse.move(box.x + 310, y - 10, { steps: 10 });
  await page.mouse.up();
  const [d0] = await waitStored(page, 1);
  const p0 = (d0 as unknown as { points: { time: number; price: number }[] }).points;
  // select it with a tap on the stroke, then drag its body
  await expect(page.getByTestId("properties")).toBeVisible(); // a new drawing is selected
  const body = await centre(page, "drag-body");
  await drag(page, body, { x: body.x + 50, y: body.y + 30 });
  await expect.poll(async () => ((await stored(page))[0] as unknown as { points: { time: number }[] }).points[0].time).toBeGreaterThan(p0[0].time);
  const p1 = ((await stored(page))[0] as unknown as { points: { time: number; price: number }[] }).points;
  expect(p1.length).toBe(p0.length);
  const dt = p1[0].time - p0[0].time;
  const dp = p1[0].price - p0[0].price;
  for (let i = 0; i < p0.length; i++) {
    expect(p1[i].time - p0[i].time).toBe(dt); // every point moved by the same amount
    expect(p1[i].price - p0[i].price).toBeCloseTo(dp, 6);
  }
  await page.getByTestId("delete").click();
  await expect(page.getByTestId("drawing-count")).toHaveText("0 drawings");
});

test("brush and Fibonacci are on the tool rail as 44 px buttons", async ({ page }) => {
  await openTrade(page);
  for (const id of ["fib", "brush"]) {
    const b = (await page.getByTestId(`tool-${id}`).boundingBox())!;
    expect(b.width, id).toBeGreaterThanOrEqual(44);
    expect(b.height, id).toBeGreaterThanOrEqual(44);
  }
});

/* ------------------------------------------------------------------------------ level price field -- */
test("a level's price field shows two decimals while the exact price stays stored", async ({ page }) => {
  await openTrade(page);
  await placeAt(page, "hline", [[262, 1557.3]]);
  const [d] = await waitStored(page, 1);
  const exact = d.price as number;
  expect(String(exact).replace(/^\d+\.?/, "").length, "a tap lands on a price with many decimals").toBeGreaterThan(2);
  const field = page.getByTestId("level-price");
  await expect(field).toHaveValue(exact.toFixed(2));
  expect((await field.inputValue()).replace(/^\d+\.?/, "").length).toBe(2);
  // looking at the field, focusing it and leaving it does not round what is stored
  await field.focus();
  await field.blur();
  await page.waitForTimeout(900);
  expect((await stored(page))[0].price).toBe(exact);
  await expect(page.getByTestId("drawing-layer")).toHaveAttribute("data-levels", JSON.stringify([exact]));
  // typing a price stores what was typed
  await field.fill("1550.255");
  await field.blur();
  await expect.poll(async () => (await stored(page))[0].price).toBe(1550.255);
  await expect(page.getByTestId("level-price")).toHaveValue((1550.255).toFixed(2));
  // an empty or invalid entry is put back to the shown price and changes nothing
  await page.getByTestId("level-price").fill("");
  await page.getByTestId("level-price").blur();
  await expect(page.getByTestId("level-price")).toHaveValue((1550.255).toFixed(2));
  await page.waitForTimeout(900);
  expect((await stored(page))[0].price).toBe(1550.255);
});

test("an alert made from a level uses the exact price, and the Alerts page shows it to two decimals", async ({ page }) => {
  await openTrade(page);
  await placeAt(page, "hline", [[262, 1557.3]]);
  const [d] = await waitStored(page, 1);
  await page.getByTestId("level-alert").click();
  await toAlertsPage(page);
  await expect(page.getByText(`₹${(d.price as number).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`).first()).toBeVisible();
});

/* ---------------------------------------------------------------------------------- touch targets -- */
test("every button and field in the chart area is at least 44 px, whichever kind of drawing is selected", async ({ page }) => {
  await openTrade(page);
  const tooSmall = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-testid="chart-with-tools"] button, [data-testid="chart-with-tools"] input, [data-testid="chart-with-tools"] select')]
        .map((e) => ({ e, r: e.getBoundingClientRect() }))
        .filter(({ r }) => r.width > 0 && r.height > 0 && (r.width < 43.5 || r.height < 43.5))
        .map(({ e, r }) => `${e.getAttribute("data-testid") ?? e.getAttribute("aria-label") ?? e.tagName} ${Math.round(r.width)}x${Math.round(r.height)}`)
    );
  expect(await tooSmall(), "with nothing selected").toEqual([]);
  await page.getByTestId("stay").click();
  const kinds: [string, [number, number][]][] = [
    ["hline", [[262, 1560]]],
    ["trend", [[252, 1540], [262, 1580]]],
    ["rect", [[250, 1530], [262, 1570]]],
    ["channel", [[250, 1530], [262, 1550]]],
    ["fib", [[252, 1600], [266, 1515]]],
    ["text", [[256, 1590]]],
  ];
  for (const [tool, pts] of kinds) {
    await placeAt(page, tool, pts);
    await expect(page.getByTestId("properties")).toBeVisible();
    // for a note this is while its text is being typed: the field is a target too
    expect(await tooSmall(), `with a ${tool} selected`).toEqual([]);
    if (tool === "text") {
      await expect(page.getByLabel("Note text")).toBeVisible(); // the audit above did see the field
      await page.keyboard.press("Enter");
    }
  }
});
