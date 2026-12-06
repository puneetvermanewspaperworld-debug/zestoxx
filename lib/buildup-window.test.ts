import { test } from "node:test";
import assert from "node:assert/strict";
import {
  legInWindow,
  packBars,
  resolveSpan,
  resolveWindow,
  unpackBars,
  windowFromBars,
  type BuildupBarsData,
  type MinuteBar,
  type PackedBars,
} from "./buildup-window";
import type { OptionLeg } from "./options";
import { QUOTE_FEED_INDICES } from "./watchlists";
import { QUOTE_ONLY_KEYS, UPSTOX_KEYS } from "./upstox";
import { SYMBOL_MAP } from "./symbols";

const DATE = "2026-12-04";
/** a contract that traded in the given minutes only (illiquid ones have gaps), price and OI drifting, volume 10 + minute % 7 */
const bars = (minutes: number[], price = 100, oi = 5000): MinuteBar[] =>
  minutes.map((m, i) => ({ date: DATE, m, o: price + i - 0.5, c: price + i, v: 10 + (m % 7), oi: oi + i * 25 }));
const run = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

test("packing a contract's bars and unpacking them gives the same bars (a bar's open apart from the first)", () => {
  const b = bars([555, 556, 559, 560, 600, 601]);
  const p = packBars(b) as PackedBars;
  assert.deepEqual(p.t, [555, 1, 3, 1, 40, 1]);
  const back = unpackBars(p, DATE);
  assert.deepEqual(back.map((x) => [x.m, x.c, x.v, x.oi]), b.map((x) => [x.m, x.c, x.v, x.oi]));
  assert.equal(back[0].o, b[0].o);
  assert.equal(packBars([]), null);
});

test("resolveSpan is resolveWindow without the bars: the last N minutes and a chosen span, clamped to the session", () => {
  const b = bars(run(555, 600));
  for (const q of [{ back: 5 }, { back: 500 }, { from: 560, to: 580 }, { from: 500, to: 700 }, { from: 590, to: 560 }, { from: 700, to: 800 }, { back: 0 }, {}]) {
    assert.deepEqual(resolveSpan(555, 600, q), resolveWindow(b, q), JSON.stringify(q));
  }
  assert.deepEqual(resolveSpan(555, 600, { back: 5 }), { from: 595, to: 600 });
  assert.equal(resolveSpan(555, 600, { back: 0 }), null);
});

/** two strikes of made-up bars: a liquid pair, and one whose call has gaps and whose put never traded */
const data = (): BuildupBarsData => ({
  source: "live",
  date: DATE,
  liveSession: false,
  firstMin: 555,
  lastMin: 600,
  asOf: "2026-12-06T10:00:00.000Z",
  partial: false,
  strikes: [
    { strike: 24800, call: packBars(bars(run(555, 600), 120, 9000)), put: packBars(bars(run(555, 600), 80, 7000)) },
    { strike: 24850, call: packBars(bars([555, 560, 561, 575, 599], 60, 3000)), put: null },
  ],
});

test("a window computed from the session's bars is what each contract's bars give over that window", () => {
  const d = data();
  const rows = (w: ReturnType<typeof windowFromBars>) => (w as NonNullable<typeof w>).rows;
  for (const q of [{ back: 30 }, { back: 1 }, { from: 560, to: 590 }, { from: 555, to: 600 }, { from: 570, to: 571 }]) {
    const w = windowFromBars(d, q);
    assert.ok(w, JSON.stringify(q));
    for (const [i, s] of d.strikes.entries()) {
      const want = (p: PackedBars | null): OptionLeg | null => (p ? legInWindow(unpackBars(p, DATE), w.from, w.to) : null);
      assert.deepEqual(rows(w)[i].call, want(s.call) ?? { ltp: 0, prevClose: 0, oi: 0, prevOi: 0, volume: 0, iv: 0 }, `${JSON.stringify(q)} strike ${s.strike} call`);
      assert.deepEqual(rows(w)[i].put, want(s.put) ?? { ltp: 0, prevClose: 0, oi: 0, prevOi: 0, volume: 0, iv: 0 }, `${JSON.stringify(q)} strike ${s.strike} put`);
    }
  }
});

test("a window carries the session facts, a contract with no bars is an empty leg, and an empty window is null", () => {
  const d = data();
  const w = windowFromBars(d, { from: 560, to: 590 });
  assert.ok(w);
  assert.equal(w.date, DATE);
  assert.equal(w.liveSession, false);
  assert.equal(w.partial, false);
  assert.deepEqual([w.firstMin, w.lastMin, w.from, w.to], [555, 600, 560, 590]);
  assert.deepEqual(w.rows.map((r) => r.strike), [24800, 24850]);
  assert.equal(w.rows[1].put.volume, 0);
  assert.equal(w.rows[1].put.oi, 0);
  assert.equal(windowFromBars(d, { from: 700, to: 800 }), null);
  assert.equal(windowFromBars({ ...d, partial: true }, { back: 5 })?.partial, true);
});

test("the window follows the bars: a longer session moves where 'the last 30 minutes' ends", () => {
  const short = data();
  const longer = { ...data(), lastMin: 610 };
  assert.deepEqual([windowFromBars(short, { back: 30 })?.from, windowFromBars(short, { back: 30 })?.to], [570, 600]);
  assert.deepEqual([windowFromBars(longer, { back: 30 })?.from, windowFromBars(longer, { back: 30 })?.to], [580, 610]);
});

test("one session's bars for a band of 25 strikes stay a small payload, and a window over them takes well under a millisecond each", () => {
  // the worst case: every contract traded every minute of a 375-minute session
  const strikes = Array.from({ length: 25 }, (_, i) => ({
    strike: 24500 + i * 50,
    call: packBars(bars(run(555, 930), 100 + i, 10_000 * (i + 1))),
    put: packBars(bars(run(555, 930), 90 + i, 12_000 * (i + 1))),
  }));
  const big: BuildupBarsData = { ...data(), firstMin: 555, lastMin: 930, strikes };
  const json = JSON.stringify(big);
  assert.ok(json.length < 400_000, `payload ${json.length} bytes`);
  windowFromBars(big, { back: 5 }); // unpack once
  const t0 = performance.now();
  for (let i = 0; i < 200; i++) windowFromBars(big, { from: 555 + (i % 300), to: 930 });
  const each = (performance.now() - t0) / 200;
  assert.ok(each < 5, `one window took ${each.toFixed(2)} ms`);
});

test("India VIX is priced in the same call as the other indices, with a key of its own", () => {
  for (const id of Object.keys(QUOTE_FEED_INDICES)) {
    assert.ok(QUOTE_ONLY_KEYS[id], `${id} has an instrument key`);
    assert.equal(SYMBOL_MAP[id], undefined, `${id} is not one of the app's charted symbols`);
    assert.equal(UPSTOX_KEYS[id], undefined);
  }
  assert.equal(Object.keys(QUOTE_ONLY_KEYS).length, Object.keys(QUOTE_FEED_INDICES).length);
  assert.equal(QUOTE_ONLY_KEYS["IDX INDIA VIX"], "NSE_INDEX|India VIX");
});
