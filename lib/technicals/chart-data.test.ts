import { test } from "node:test";
import assert from "node:assert/strict";
import { THEMES } from "../chart/theme";
import { contrast } from "../chart/theme";
import { analyze } from "./analyze";
import { AVERAGE_LENGTHS, DEFAULT_SHOW, chartColors, chartModel, chartSummary, drawnNames, numberHidden, tagLayout } from "./chart-data";
import { frameOf } from "./frames";
import type { TBar } from "./indicators";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 5, -5, -30); // 00:00 IST on Mon 5 Jan 2026
const daily = (n: number, close = (i: number) => 100 + i): TBar[] => Array.from({ length: n }, (_, i) => ({ t: T0 + i * DAY, o: close(i) - 0.5, h: close(i) + 1, l: close(i) - 1, c: close(i), v: 1000 }));
const SHUT = { open: false, label: "Market closed" };
const AFTER = (bars: TBar[]) => bars[bars.length - 1].t + 14 * 3600_000;

test("chartModel: candles on the IST-shifted clock, averages from closed bars with hand-checked last values", () => {
  const bars = daily(30);
  const m = chartModel(analyze(bars, frameOf("1D"), AFTER(bars), SHUT));
  assert.equal(m.candles.length, 30);
  assert.equal(m.candles[0].time, Math.floor(T0 / 1000) + 19_800); // the shift the Trade chart uses
  assert.equal(m.candles[0].time % 86_400, 0); // a daily bar sits at midnight of its own date on that clock
  const by = Object.fromEntries(m.averages.map((x) => [x.len, x]));
  assert.equal(by[5].last, 127); // closes 125..129: mean 127
  assert.equal(by[20].last, 119.5); // closes 110..129
  assert.equal(by[50].last, null); // 30 bars is not 50
  assert.equal(by[50].points.length, 0);
  assert.equal(by[5].points.length, 26); // from the 5th bar on
  assert.equal(by[20].points[0].time, m.candles[19].time);
  assert.deepEqual(m.range, { high: 130, low: 109 }); // last 20 closed bars: highs up to 129 + 1, lows from 110 - 1
  assert.deepEqual(AVERAGE_LENGTHS, [5, 20, 50, 200]);
});
test("chartModel: the bar still forming is drawn but in no average and not in the range", () => {
  const bars = daily(30);
  const now = bars[29].t + 3 * 3600_000; // inside the last daily bar, market open
  const a = analyze(bars, frameOf("1D"), now, { open: true, label: "Market open" });
  const m = chartModel(a);
  assert.equal(m.forming, true);
  assert.equal(m.candles.length, 30);
  assert.equal(m.candles[29].forming, true);
  assert.equal(m.candles[28].forming, false);
  assert.equal(m.closedBars, 29);
  const a5 = m.averages.find((x) => x.len === 5)!;
  assert.equal(a5.last, 126); // closes 124..128, not 125..129
  assert.equal(a5.points[a5.points.length - 1].time, m.candles[28].time);
});
test("chartModel: pivots are the seven levels of the day the page shows, in order", () => {
  const bars = daily(5);
  const m = chartModel(analyze(bars, frameOf("1D"), AFTER(bars), SHUT));
  assert.deepEqual(m.pivots.map((p) => p.name), ["S3", "S2", "S1", "P", "R1", "R2", "R3"]);
  assert.equal(m.pivotDate, "2026-01-09"); // shut: the latest whole day, for the next session
  const p = m.pivots.find((x) => x.name === "P")!.value;
  assert.ok(Math.abs(p - (105 + 103 + 104) / 3) < 1e-9); // (high + low + close) / 3 of the last day: 105, 103, 104
});
test("chartModel: no candles, nothing drawn, and a sentence that says so", () => {
  const m = chartModel(analyze([], frameOf("1D"), T0, SHUT));
  assert.equal(m.candles.length, 0);
  assert.equal(m.range, null);
  assert.deepEqual(m.pivots, []);
  assert.match(chartSummary(m, DEFAULT_SHOW, frameOf("1D")), /no candles to draw/);
});

test("chartSummary: says what is drawn, with the numbers, and what is not and why", () => {
  const bars = daily(30);
  const m = chartModel(analyze(bars, frameOf("1D"), AFTER(bars), SHUT));
  const s = chartSummary(m, DEFAULT_SHOW, frameOf("1D"));
  assert.match(s, /^Candle chart, 1D candles: 30 from 5 Jan 2026 to 3 Feb 2026\./);
  assert.match(s, /Averages drawn: 5-bar 127\.00, 20-bar 119\.50 \(at the last closed bar\)\./);
  assert.match(s, /Not drawn, too few closed bars \(30\): 50-bar, 200-bar\./);
  assert.doesNotMatch(s, /Pivot|range/); // only the averages are on by default
  const all = chartSummary(m, { averages: true, pivots: true, range: true }, frameOf("1D"));
  assert.match(all, /20-bar range drawn: high 130\.00, low 109\.00/);
  assert.match(all, /Pivot levels drawn, from 3 Feb 2026: R3 .*, R2 .*, R1 .*, P .*, S1 .*, S2 .*, S3 .*\./);
  assert.match(chartSummary(m, { averages: false, pivots: false, range: false }, frameOf("1D")), /No lines are switched on\./);
  const few = chartModel(analyze(daily(8), frameOf("1D"), AFTER(daily(8)), SHUT));
  assert.match(chartSummary(few, { averages: false, pivots: false, range: true }, frameOf("1D")), /20-bar range not drawn: needs 20 closed bars, has 8\./);
  assert.match(chartSummary(few, { averages: false, pivots: true, range: false }, frameOf("1D")), /Pivot levels drawn/); // 8 whole days and the market shut: there is a day to work from
});
test("chartSummary: a forming bar is said to be forming; the frame is named", () => {
  const bars = daily(30);
  const a = analyze(bars, frameOf("1D"), bars[29].t + 3 * 3600_000, { open: true, label: "Market open" });
  assert.match(chartSummary(chartModel(a), DEFAULT_SHOW, frameOf("1D")), /the last one is still forming and is paler/);
  assert.match(chartSummary(chartModel(analyze(bars, frameOf("5m"), AFTER(bars), SHUT)), DEFAULT_SHOW, frameOf("5m")), /^Candle chart, 5m candles: 30 from 5 Jan 2026 00:00 to 3 Feb 2026 00:00\./);
  // an intraday candle at 09:15 IST is at 09:15 on the chart's clock, not 03:45
  const am = [{ t: Date.UTC(2026, 0, 5, 3, 45), o: 1, h: 2, l: 1, c: 1.5, v: 1 }];
  assert.match(chartSummary(chartModel(analyze(am, frameOf("5m"), am[0].t + 14 * 3600_000, SHUT)), DEFAULT_SHOW, frameOf("5m")), /from 5 Jan 2026 09:15 to 5 Jan 2026 09:15\./);
});
test("drawnNames: the switched-on overlays in a fixed order; only the averages by default", () => {
  assert.deepEqual(drawnNames(DEFAULT_SHOW), ["averages"]);
  assert.deepEqual(drawnNames({ averages: true, pivots: true, range: true }), ["averages", "pivots", "range"]);
  assert.deepEqual(drawnNames({ averages: false, pivots: false, range: false }), []);
});

test("chartColors: every line reads against the chart's background in the light and the dark look, and the colour-blind look changes up and down", () => {
  for (const mode of ["light", "dark"] as const) {
    for (const cb of [false, true]) {
      const c = chartColors(mode, cb);
      assert.equal(c.background, THEMES[mode].background);
      for (const len of AVERAGE_LENGTHS) assert.ok(contrast(c.average[len], c.background) >= 3, `${mode} ${len}-bar average ${c.average[len]} ${contrast(c.average[len], c.background).toFixed(2)}`);
      assert.ok(contrast(c.range, c.background) >= 3, `${mode} range`);
      assert.ok(contrast(c.pivot, c.background) >= 3, `${mode} pivot`);
      assert.ok(contrast(c.text, c.background) >= 4.5, `${mode} text`);
      // the four averages are told apart from each other
      assert.equal(new Set(AVERAGE_LENGTHS.map((l) => c.average[l])).size, 4);
    }
  }
  assert.notEqual(chartColors("dark", true).up, chartColors("dark", false).up);
  assert.equal(chartColors("dark", true).up, "#5AA3F8");
  assert.equal(chartColors("light", true).down, "#7A0C3C");
  assert.equal(chartColors("dark", false).down, "#FB7185");
});

import fs from "node:fs";
import path from "node:path";
test("the chart library is loaded on the Technicals page only: a dynamic import, and nothing else imports the chart component", () => {
  const view = fs.readFileSync("components/views/TechnicalsView.tsx", "utf8");
  assert.match(view, /dynamic\(\(\) => import\("@\/components\/technicals\/PriceChart"\)/);
  assert.doesNotMatch(view, /from "lightweight-charts"/);
  assert.doesNotMatch(view, /import PriceChart/);
  const importers: string[] = [];
  const walk = (dir: string) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) {
        if (!["node_modules", ".next", "test-results", ".git"].includes(f.name)) walk(p);
      } else if (/\.(ts|tsx)$/.test(f.name) && !p.endsWith("chart-data.test.ts") && /technicals\/PriceChart"/.test(fs.readFileSync(p, "utf8"))) importers.push(p.replace(/\\/g, "/"));
    }
  };
  for (const d of ["app", "components", "lib"]) walk(d);
  assert.deepEqual(importers, ["components/views/TechnicalsView.tsx"]);
});
test("the chart leaves vertical touch drags and the mouse wheel to the page", () => {
  const src = fs.readFileSync("components/technicals/PriceChart.tsx", "utf8");
  assert.match(src, /vertTouchDrag: false/);
  assert.match(src, /mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true/);
  assert.doesNotMatch(src, /touchAction/);
});
test("no event markers on the chart: they were tried at 360 px and were unreadable (the reason is in PriceChart.tsx)", () => {
  const src = fs.readFileSync("components/technicals/PriceChart.tsx", "utf8");
  assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g, ""), /createSeriesMarkers|setMarkers/);
  assert.match(src, /There are no event markers on the candles, on purpose/);
});


test("tags that would sit on each other are folded into one", () => {
  const out = tagLayout([
    { id: "r1", title: "R1", y: 40 },
    { id: "high", title: "20-bar high", y: 41 },
    { id: "p", title: "P", y: 120 },
    { id: "s1", title: "S1", y: 200 },
    { id: "low", title: "20-bar low", y: 199 },
  ]);
  const by = Object.fromEntries(out.map((x) => [x.id, x]));
  assert.deepEqual([by.r1.show, by.high.show], [true, false]);
  assert.equal(by.r1.title, "R1 · 20-bar high");
  assert.deepEqual([by.s1.show, by.low.show], [true, false]);
  assert.equal(by.s1.title, "S1 · 20-bar low");
  assert.deepEqual([by.p.show, by.p.title], [true, "P"]);
});

test("tags far enough apart are all kept, and a line the chart cannot place keeps its own tag", () => {
  const out = tagLayout([
    { id: "a", title: "R2", y: 10 },
    { id: "b", title: "R1", y: 60 },
    { id: "c", title: "S1", y: null },
  ]);
  assert.deepEqual(out.map((x) => [x.show, x.title]), [[true, "R2"], [true, "R1"], [true, "S1"]]);
});

test("a long run of tags is named by its first two and a count", () => {
  const out = tagLayout([0, 1, 2, 3, 4].map((i) => ({ id: `t${i}`, title: `L${i}`, y: 50 + i * 3 })));
  assert.equal(out[0].title, "L0 · L1 +3");
  assert.deepEqual(out.map((x) => x.show), [true, false, false, false, false]);
});

test("a plain axis number close to a tag is left out; one clear of every tag stays", () => {
  assert.equal(numberHidden(100, [95, 300]), true);
  assert.equal(numberHidden(150, [95, 300]), false);
  assert.equal(numberHidden(null, [95]), false);
  assert.equal(numberHidden(100, []), false);
});
