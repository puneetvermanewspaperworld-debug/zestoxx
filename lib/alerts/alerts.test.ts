import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildEvents, findBreakouts } from "../technicals/events";
import { rsi, type TBar } from "../technicals/indicators";
import { checkCandles, checkPrice, problemWith } from "./evaluate";
import { ALERTS_KEY, MAX_ALERTS, addAlert, arm, checkAgainstCandles, clearTriggered, fire, getAlerts, markAllSeen, pause, readStored, removeAlert, resetCache } from "./store";
import type { Alert, AlertSpec } from "./types";

/* A browser's localStorage, in memory, that can be told to refuse. The store reads `window` when it is called, so it is set up before any call. */
const mem = new Map<string, string>();
let refuse = false;
const fake = {
  getItem: (k: string) => (refuse ? (() => { throw new Error("blocked"); })() : (mem.get(k) ?? null)),
  setItem: (k: string, v: string) => (refuse ? (() => { throw new Error("full"); })() : void mem.set(k, v)),
};
(globalThis as unknown as { window: unknown }).window = { localStorage: fake, addEventListener: () => {} };
const wipe = () => {
  refuse = false;
  mem.clear();
  resetCache();
};

const MIN = 60_000;
const T0 = Date.UTC(2026, 10, 11, 4, 0);
const bar = (i: number, c: number, h = c + 1, l = c - 1): TBar => ({ t: T0 + i * 5 * MIN, o: c, h, l, c, v: 1000 });
const alert = (spec: AlertSpec, status: Alert["status"] = "active"): Alert => ({ id: "a", symbol: "RELIANCE", createdAt: 0, status, spec, seen: true });
const AT = 1_700_000_000_000;

/* ------------------------------------------------------------ price alerts ---- */
test("level: fires when the price reaches the level, not before, and says the real price", () => {
  const a = alert({ kind: "level", side: "above", level: 1600 });
  assert.equal(checkPrice(a, { price: 1599.95, prevClose: 1490 }, AT), null);
  const f = checkPrice(a, { price: 1600, prevClose: 1490 }, AT)!;
  assert.equal(f.price, 1600);
  assert.equal(f.at, AT);
  assert.match(f.text, /^Your alert fired: RELIANCE is above ₹1,600\.00, at ₹1,600\.00\.$/);
  const b = alert({ kind: "level", side: "below", level: 1400 });
  assert.equal(checkPrice(b, { price: 1400.05, prevClose: 1490 }, AT), null);
  assert.ok(checkPrice(b, { price: 1399, prevClose: 1490 }, AT));
});

test("move from the previous close: up, down and either, by the per cent", () => {
  const up = alert({ kind: "move", dir: "up", pct: 2, basis: "day", ref: null });
  assert.equal(checkPrice(up, { price: 101.9, prevClose: 100 }, AT), null);
  assert.match(checkPrice(up, { price: 102, prevClose: 100 }, AT)!.text, /up 2\.00% from the previous close \(₹100\.00\), at ₹102\.00/);
  assert.equal(checkPrice(up, { price: 90, prevClose: 100 }, AT), null, "a fall is not a rise");
  const down = alert({ kind: "move", dir: "down", pct: 3, basis: "day", ref: null });
  assert.equal(checkPrice(down, { price: 98, prevClose: 100 }, AT), null);
  assert.match(checkPrice(down, { price: 97, prevClose: 100 }, AT)!.text, /down 3\.00%/);
  const either = alert({ kind: "move", dir: "either", pct: 1, basis: "day", ref: null });
  assert.ok(checkPrice(either, { price: 99, prevClose: 100 }, AT));
  assert.ok(checkPrice(either, { price: 101, prevClose: 100 }, AT));
  assert.equal(checkPrice(either, { price: 100.5, prevClose: 100 }, AT), null);
});

test("move from the price when set: uses the stored reference, not the previous close", () => {
  const a = alert({ kind: "move", dir: "up", pct: 1, basis: "set", ref: 200 });
  assert.equal(checkPrice(a, { price: 201.9, prevClose: 100 }, AT), null);
  assert.match(checkPrice(a, { price: 202, prevClose: 100 }, AT)!.text, /from the price when you set the alert \(₹200\.00\)/);
});

test("no real price, no firing: null, zero, NaN and a missing reference never fire a price alert", () => {
  const specs: AlertSpec[] = [
    { kind: "level", side: "above", level: 1 },
    { kind: "level", side: "below", level: 1e9 },
    { kind: "move", dir: "either", pct: 0.01, basis: "day", ref: null },
    { kind: "move", dir: "either", pct: 0.01, basis: "set", ref: 100 },
  ];
  for (const s of specs) {
    for (const price of [null, 0, -5, NaN, Infinity * 0]) assert.equal(checkPrice(alert(s), { price, prevClose: 100 }, AT), null, `${s.kind} with price ${price}`);
  }
  assert.equal(checkPrice(alert(specs[2]), { price: 105, prevClose: null }, AT), null, "no previous close, nothing to measure from");
  assert.equal(checkPrice(alert({ kind: "move", dir: "up", pct: 1, basis: "set", ref: null }), { price: 105, prevClose: 100 }, AT), null);
});

test("a paused or already fired alert never fires", () => {
  for (const status of ["paused", "triggered"] as const) assert.equal(checkPrice(alert({ kind: "level", side: "above", level: 1 }, status), { price: 5, prevClose: 1 }, AT), null);
});

test("an alert that would fire at once is refused, with the reason", () => {
  assert.match(problemWith("RELIANCE", { kind: "level", side: "above", level: 1400 }, { price: 1500, prevClose: 1490 })!, /already at or above ₹1,400\.00, so this would fire at once/);
  assert.match(problemWith("RELIANCE", { kind: "level", side: "below", level: 1600 }, { price: 1500, prevClose: 1490 })!, /already at or below/);
  assert.equal(problemWith("RELIANCE", { kind: "level", side: "above", level: 1600 }, { price: 1500, prevClose: 1490 }), null);
  assert.equal(problemWith("RELIANCE", { kind: "level", side: "above", level: 1600 }, { price: null, prevClose: null }), null, "with no price it waits for one");
  assert.match(problemWith("RELIANCE", { kind: "level", side: "above", level: 0 }, { price: 1, prevClose: 1 })!, /above 0/);
  assert.match(problemWith("RELIANCE", { kind: "move", dir: "up", pct: 0.5, basis: "day", ref: null }, { price: 101, prevClose: 100 })!, /already moved/);
  assert.match(problemWith("RELIANCE", { kind: "move", dir: "up", pct: 1, basis: "set", ref: null }, { price: null, prevClose: 100 })!, /no live price to measure from/);
  assert.match(problemWith("RELIANCE", { kind: "move", dir: "up", pct: 0, basis: "day", ref: null }, { price: 1, prevClose: 1 })!, /above 0/);
  assert.match(problemWith("RELIANCE", { kind: "rsi", side: "above", level: 120, frame: "1D", armedT: null }, { price: 1, prevClose: 1 })!, /between 0 and 100/);
});

/* ---------------------------------------------------------- candle alerts ---- */
/** falling for 30 bars, then rising: the 5-bar average comes back above the 20-bar average on the way up */
const turn = (): TBar[] => [...Array.from({ length: 30 }, (_, i) => bar(i, 130 - i)), ...Array.from({ length: 25 }, (_, i) => bar(30 + i, 101 + i * 3))];

test("average cross: fires on a cross that came after it was armed, once, with the bar's close", () => {
  const bars = turn();
  const cross = buildEvents(bars).find((e) => e.kind === "cross-5-20-up")!;
  assert.ok(cross, "the series has an upward cross");
  const spec = (armedT: number | null): AlertSpec => ({ kind: "sma", pair: "5-20", side: "above", frame: "5m", armedT });
  const r = checkCandles(alert(spec(bars[cross.index - 1].t)), bars, "5m", AT);
  assert.equal(r.fired!.barT, bars[cross.index].t);
  assert.equal(r.fired!.price, bars[cross.index].c);
  assert.match(r.fired!.text, /^Your alert fired: on RELIANCE, the 5-bar average moved above the 20-bar average on the /);
  // armed on or after the cross bar: it is in the past, so it does not fire
  assert.equal(checkCandles(alert(spec(bars[cross.index].t)), bars, "5m", AT).fired, null);
  // the other side does not fire on an upward cross
  assert.equal(checkCandles(alert({ ...(spec(bars[cross.index - 1].t) as object), side: "below" } as AlertSpec), bars, "5m", AT).fired, null);
  // not armed yet: it starts watching from the last closed bar and fires nothing
  const first = checkCandles(alert(spec(null)), bars, "5m", AT);
  assert.equal(first.fired, null);
  assert.equal(first.armedT, bars[bars.length - 1].t);
  // another time frame is not looked at
  assert.equal(checkCandles(alert(spec(bars[cross.index - 1].t)), bars, "15m", AT).fired, null);
});

test("50 and 200 average: needs the 200 bars; a fall below fires the 'below' alert", () => {
  const bars = [...Array.from({ length: 230 }, (_, i) => bar(i, 100 + i * 0.5)), ...Array.from({ length: 60 }, (_, i) => bar(230 + i, 215 - i * 2))];
  const cross = buildEvents(bars).find((e) => e.kind === "cross-50-200-down");
  assert.ok(cross, "the 50-bar average falls through the 200-bar average");
  const r = checkCandles(alert({ kind: "sma", pair: "50-200", side: "below", frame: "5m", armedT: bars[cross.index - 1].t }), bars, "5m", AT);
  assert.equal(r.fired!.barT, bars[cross.index].t);
  assert.match(r.fired!.text, /50-bar average moved below the 200-bar average/);
  assert.equal(checkCandles(alert({ kind: "sma", pair: "50-200", side: "below", frame: "5m", armedT: bars[bars.length - 1].t }), bars, "5m", AT).fired, null);
});

test("RSI against a level: fires on the bar it moved through, from the library's own RSI", () => {
  const bars = [...Array.from({ length: 25 }, (_, i) => bar(i, 100 + (i % 2))), ...Array.from({ length: 15 }, (_, i) => bar(25 + i, 102 + i * 2))];
  const r = rsi(bars.map((b) => b.c), 14);
  const i = r.findIndex((v, k) => k > 0 && v !== null && r[k - 1] !== null && (r[k - 1] as number) < 70 && v >= 70);
  assert.ok(i > 0, "RSI rises through 70");
  const out = checkCandles(alert({ kind: "rsi", side: "above", level: 70, frame: "5m", armedT: bars[i - 1].t }), bars, "5m", AT);
  assert.equal(out.fired!.barT, bars[i].t);
  assert.match(out.fired!.text, /RSI \(14\) moved above 70, from \d+\.\d to \d+\.\d/);
  assert.equal(checkCandles(alert({ kind: "rsi", side: "below", level: 70, frame: "5m", armedT: bars[i - 1].t }), bars, "5m", AT).fired, null);
  assert.equal(checkCandles(alert({ kind: "rsi", side: "above", level: 70, frame: "5m", armedT: bars[i].t }), bars, "5m", AT).fired, null);
});

test("20-bar breakout: a close above the prior 20-bar high, or below the low; the bar still forming is not in the closed bars", () => {
  const flat = Array.from({ length: 25 }, (_, i) => bar(i, 99, 100, 98));
  const up = [...flat, bar(25, 105, 106, 104)];
  assert.equal(findBreakouts(up).length, 1);
  const spec = (dir: "up" | "down" | "either", armedT: number | null): AlertSpec => ({ kind: "breakout", dir, frame: "5m", armedT });
  const hit = checkCandles(alert(spec("up", up[24].t)), up, "5m", AT);
  assert.equal(hit.fired!.price, 105);
  assert.match(hit.fired!.text, /a bar closed above the prior 20-bar high \(₹100\.00\)/);
  assert.equal(checkCandles(alert(spec("down", up[24].t)), up, "5m", AT).fired, null);
  assert.ok(checkCandles(alert(spec("either", up[24].t)), up, "5m", AT).fired);
  assert.equal(checkCandles(alert(spec("up", up[25].t)), up, "5m", AT).fired, null, "armed after it: already in the past");
  const down = [...flat, bar(25, 92, 93, 91)];
  assert.match(checkCandles(alert(spec("down", down[24].t)), down, "5m", AT).fired!.text, /below the prior 20-bar low/);
  assert.equal(checkCandles(alert(spec("up", flat[24].t)), flat, "5m", AT).fired, null, "no breakout, nothing fires");
  assert.equal(checkCandles(alert(spec("up", null)), [], "5m", AT).armedT, null, "no candles: nothing to arm from");
});

/* ------------------------------------------------------------------ store ---- */
const LEVEL: AlertSpec = { kind: "level", side: "above", level: 1600 };
const NOW = { price: 1500, prevClose: 1490 };

test("store: an alert is saved to this device and survives a reload", () => {
  wipe();
  const r = addAlert("RELIANCE", LEVEL, NOW);
  assert.ok(r.ok);
  const stored = JSON.parse(mem.get(ALERTS_KEY)!);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].symbol, "RELIANCE");
  resetCache(); // a new page load: nothing in memory
  assert.deepEqual(getAlerts().map((a) => [a.symbol, a.status, a.spec.kind]), [["RELIANCE", "active", "level"]]);
});

test("store: pause, delete, fire once, re-arm", () => {
  wipe();
  const a = (addAlert("RELIANCE", LEVEL, NOW) as { alert: Alert }).alert;
  pause(a.id);
  assert.equal(getAlerts()[0].status, "paused");
  assert.equal(fire(a.id, { at: AT, price: 1601, text: "x" }), false, "a paused alert does not fire");
  assert.ok(arm(a.id, NOW).ok);
  assert.equal(getAlerts()[0].status, "active");
  assert.equal(fire(a.id, { at: AT, price: 1601, text: "x" }), true);
  assert.equal(fire(a.id, { at: AT + 1, price: 1602, text: "y" }), false, "fires once");
  const done = getAlerts()[0];
  assert.equal(done.status, "triggered");
  assert.equal(done.fired!.price, 1601);
  assert.equal(done.seen, false);
  // re-arm: refused while the price is still past the level (it would fire at once), allowed once it is back
  const refused = arm(a.id, { price: 1700, prevClose: 1490 });
  assert.equal(refused.ok, false);
  assert.equal(getAlerts()[0].status, "triggered");
  assert.ok(arm(a.id, NOW).ok);
  assert.equal(getAlerts()[0].status, "active");
  assert.equal(getAlerts()[0].fired, undefined);
  removeAlert(a.id);
  assert.deepEqual(getAlerts(), []);
  assert.deepEqual(JSON.parse(mem.get(ALERTS_KEY)!), []);
});

test("store: a fired alert is unseen until the list is looked at; clearing removes the triggered ones only", () => {
  wipe();
  const a = (addAlert("RELIANCE", LEVEL, NOW) as { alert: Alert }).alert;
  const b = (addAlert("TCS", { kind: "level", side: "below", level: 3000 }, { price: 4200, prevClose: 4100 }) as { alert: Alert }).alert;
  fire(a.id, { at: AT, price: 1601, text: "x" });
  assert.equal(getAlerts().filter((x) => x.status === "triggered" && !x.seen).length, 1);
  markAllSeen();
  assert.equal(getAlerts().filter((x) => !x.seen).length, 0);
  clearTriggered();
  assert.deepEqual(getAlerts().map((x) => x.id), [b.id]);
});

test("store: a move from the price now keeps that price; re-arming measures from the price then", () => {
  wipe();
  const a = (addAlert("RELIANCE", { kind: "move", dir: "up", pct: 1, basis: "set", ref: null }, NOW) as { alert: Alert }).alert;
  assert.equal((a.spec as { ref: number }).ref, 1500);
  fire(a.id, { at: AT, price: 1520, text: "x" });
  assert.ok(arm(a.id, { price: 1520, prevClose: 1490 }).ok);
  assert.equal((getAlerts()[0].spec as { ref: number }).ref, 1520);
});

test("store: a candle alert arms itself from the first candles it sees, then fires once on a later event", () => {
  wipe();
  const bars = Array.from({ length: 25 }, (_, i) => bar(i, 99, 100, 98));
  addAlert("RELIANCE", { kind: "breakout", dir: "up", frame: "5m", armedT: null }, NOW);
  assert.deepEqual(checkAgainstCandles("RELIANCE", "5m", bars, AT), [], "first sight: armed, nothing fired");
  assert.equal((getAlerts()[0].spec as { armedT: number }).armedT, bars[24].t);
  assert.deepEqual(checkAgainstCandles("RELIANCE", "15m", [...bars, bar(25, 110, 111, 109)], AT), [], "another time frame is not looked at");
  assert.deepEqual(checkAgainstCandles("TCS", "5m", [...bars, bar(25, 110, 111, 109)], AT), [], "another symbol is not looked at");
  const more = [...bars, bar(25, 110, 111, 109)];
  const texts = checkAgainstCandles("RELIANCE", "5m", more, AT);
  assert.equal(texts.length, 1);
  assert.deepEqual(checkAgainstCandles("RELIANCE", "5m", more, AT), [], "fired once: a second look says nothing");
  assert.equal(getAlerts()[0].status, "triggered");
  assert.equal(getAlerts()[0].fired!.price, 110);
});

test("store: storage that refuses, or holds rubbish, never throws and never shows a bad alert", () => {
  wipe();
  refuse = true;
  const r = addAlert("RELIANCE", LEVEL, NOW);
  assert.ok(r.ok, "kept in memory for this visit");
  assert.equal(getAlerts().length, 1);
  refuse = false;
  resetCache();
  mem.set(ALERTS_KEY, "{not json");
  assert.deepEqual(readStored(), []);
  mem.set(ALERTS_KEY, JSON.stringify([{ id: 1 }, null, "x", { id: "z", symbol: "TCS", createdAt: 1, status: "active", seen: true, spec: { kind: "level", side: "sideways", level: 5 } }]));
  assert.deepEqual(readStored(), []);
  mem.set(ALERTS_KEY, JSON.stringify({ not: "a list" }));
  assert.deepEqual(readStored(), []);
});

test("store: at most MAX_ALERTS are kept; a new one past that is refused", () => {
  wipe();
  for (let i = 0; i < MAX_ALERTS; i++) assert.ok(addAlert("RELIANCE", { kind: "level", side: "above", level: 1600 + i }, NOW).ok);
  const r = addAlert("RELIANCE", LEVEL, NOW);
  assert.equal(r.ok, false);
  assert.equal(getAlerts().length, MAX_ALERTS);
});

test("store: an alert that would fire at once is not saved", () => {
  wipe();
  const r = addAlert("RELIANCE", { kind: "level", side: "above", level: 1400 }, NOW);
  assert.equal(r.ok, false);
  assert.deepEqual(getAlerts(), []);
  assert.equal(mem.has(ALERTS_KEY), false);
});

/* ---------------------------------------------------------------- wording ---- */
test("wording: nothing about buying, selling, entries, targets or scores; no broker names; no claim of running in the background", () => {
  const files = [
    ...fs.readdirSync("lib/alerts").filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => path.join("lib/alerts", f)),
    ...fs.readdirSync("components/alerts").map((f) => path.join("components/alerts", f)),
    "components/views/MyAlertsView.tsx",
  ];
  const bad: string[] = [];
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    for (const m of src.matchAll(/\b(buy|sell|entry|entries|target|targets|score|recommend(?:ed|ation)?s?)\b/gi)) {
      const around = src.slice(Math.max(0, m.index - 30), m.index + 40);
      if (/not a recommendation/i.test(around)) continue;
      bad.push(`${f}: "${m[0]}" in ...${around.replace(/\s+/g, " ")}...`);
    }
    for (const m of src.matchAll(/zerodha|kite|groww|angel ?one|dhan|5paisa|tradingview|sensibull|chartink|push notification|background|in the background|sms|e-?mail/gi)) {
      const around = src.slice(Math.max(0, m.index - 30), m.index + 40);
      if (/no .*background|not .*background|only while/i.test(around)) continue;
      bad.push(`${f}: "${m[0]}" in ...${around.replace(/\s+/g, " ")}...`);
    }
  }
  assert.deepEqual(bad, []);
  const text = fs.readFileSync("lib/alerts/text.ts", "utf8");
  assert.ok(text.includes("Alerts work only while Zestoxx is open on this device."));
});
