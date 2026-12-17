import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CONTRACT_DEFAULT, NO_CANDLES, contractView, isContractKey } from "./chart/contract";
import { CONTRACT_NO_LONG, CONTRACT_RANGES, VALID_INTERVALS, intervalAvailability, isValidSelection, parseUpstoxRows, rowsToCandles, selectionFrom } from "./chart/intervals";
import { REQUIRES_OI, STUDY_MAP, STUDIES, computeStudies, studyAvailability } from "./chart/studies";

/** Rows as the feed sends them: [ISO time, open, high, low, close, volume, open interest], newest first. */
const rows = [
  ["2026-12-17T09:20:00+05:30", 150, 160, 148, 155, 2000, 5_100_000],
  ["2026-12-17T09:15:00+05:30", 145, 189.85, 130, 143, 6_551_220, 3_390_985],
];

describe("a contract's candles", () => {
  it("a contract is known by its instrument key, and a share, an index or a made-up id is not", () => {
    assert.equal(isContractKey("NSE_FO|58620"), true);
    assert.equal(isContractKey("BSE_FO|1234"), true);
    assert.equal(isContractKey("NSE_EQ|INE002A01018"), false);
    assert.equal(isContractKey("NIFTY50"), false);
    assert.equal(isContractKey("NSE_FO|"), false);
    assert.equal(isContractKey(undefined), false);
  });
  it("open interest is kept for a contract, and never for a share (its rows have none)", () => {
    const withOi = parseUpstoxRows(rows, true);
    assert.equal(withOi.length, 2);
    assert.equal(withOi[0][6], 3_390_985);
    assert.equal(withOi[1][6], 5_100_000);
    // without the flag (a share, an index) the seventh number is left out, even when a row has one
    assert.equal(parseUpstoxRows(rows)[0].length, 6);
  });
  it("a missing or broken open interest is left out of the bar, never made 0", () => {
    const r = parseUpstoxRows([["2026-12-17T09:15:00+05:30", 1, 2, 1, 2, 10], ["2026-12-17T09:20:00+05:30", 1, 2, 1, 2, 10, "x"], ["2026-12-17T09:25:00+05:30", 1, 2, 1, 2, 10, null]], true);
    assert.equal(r.length, 3);
    for (const b of r) assert.equal(b.length, 6);
    const c = rowsToCandles(r);
    for (const x of c) assert.equal("oi" in x, false);
  });
  it("the candles carry the oi, the volume and the time on the chart's clock", () => {
    const c = rowsToCandles(parseUpstoxRows(rows, true));
    assert.equal(c[0].oi, 3_390_985);
    assert.equal(c[0].volume, 6_551_220);
    assert.equal(c[1].close, 155);
    assert.ok(c[0].t! < c[1].t!);
  });
  it("a row that is not a real bar is dropped, as for any chart", () => {
    assert.equal(parseUpstoxRows([["2026-12-17T09:15:00+05:30", 0, 2, 1, 2, 10, 5]], true).length, 0);
    assert.equal(parseUpstoxRows([["2026-12-17T09:15:00+05:30", 1, 1, 2, 2, 10, 5]], true).length, 0);
  });
});

describe("what a contract's chart offers", () => {
  it("the intraday intervals and daily are offered; weekly and monthly are off, with the reason", () => {
    const a = intervalAvailability("contract");
    for (const id of ["1m", "5m", "15m", "1h", "1D"]) assert.equal(a.find((i) => i.id === id)!.reason, null, id);
    for (const id of ["1W", "1M"]) assert.equal(a.find((i) => i.id === id)!.reason, CONTRACT_NO_LONG, id);
  });
  it("the ranges are the short ones, and each has an interval that is not weekly or monthly", () => {
    assert.deepEqual(CONTRACT_RANGES, ["1D", "5D", "1M", "3M"]);
    for (const r of CONTRACT_RANGES) assert.ok(VALID_INTERVALS[r].some((i) => i !== "1W" && i !== "1M"), r);
  });
  it("the chart opens on today's session in 5-minute candles, a valid view", () => {
    assert.deepEqual(CONTRACT_DEFAULT, { interval: "5m", range: "1D" });
    assert.equal(isValidSelection(CONTRACT_DEFAULT), true);
    assert.deepEqual(selectionFrom("15m", "5D"), { interval: "15m", range: "5D" });
  });
});

describe("the choice between the full chart and the small one", () => {
  it("candles: the full chart", () => {
    assert.equal(contractView({ status: "ready", barCount: 40 }, true), "chart");
    assert.equal(contractView({ status: "loading", barCount: 40 }, false), "chart");
  });
  it("nothing yet while it loads: a placeholder, not the small chart", () => {
    assert.equal(contractView({ status: "loading", barCount: 0 }, true), "loading");
    assert.equal(contractView({ status: "idle", barCount: 0 }, true), "loading");
  });
  it("the feed answered with nothing, or failed, for the opening view: the small chart with a plain message", () => {
    assert.equal(contractView({ status: "ready", barCount: 0 }, true), "fallback");
    assert.equal(contractView({ status: "error", barCount: 0 }, true), "fallback");
    assert.match(NO_CANDLES, /No candles are available/);
  });
  it("a view picked later that has no candles keeps the full chart (so the interval bar stays), it does not swap to the small one", () => {
    assert.equal(contractView({ status: "ready", barCount: 0 }, false), "chart");
    assert.equal(contractView({ status: "error", barCount: 0 }, false), "chart");
  });
});

describe("open interest study", () => {
  const bars = Array.from({ length: 12 }, (_, i) => ({ t: 86_400 * 100 + i * 300, open: 10, high: 11, low: 9, close: 10 + (i % 3), volume: 100, oi: 1000 + i * 10 }));
  it("is a pane study that needs open interest, and says why it is off without it", () => {
    assert.equal(STUDY_MAP.oi.placement, "pane");
    assert.deepEqual(studyAvailability(STUDY_MAP.oi, { hasVolume: true, intraday: true }), { ok: false, reason: REQUIRES_OI });
    assert.deepEqual(studyAvailability(STUDY_MAP.oi, { hasVolume: true, intraday: true, hasOi: true }), { ok: true });
    assert.equal(REQUIRES_OI, "Futures and options only");
  });
  it("shows the exchange's numbers as they are, and nothing for a bar without one", () => {
    const withGap = bars.map((b, i) => (i === 4 ? { ...b, oi: undefined } : b));
    const out = computeStudies([{ uid: 1, id: "oi", params: {} }], withGap, { hasVolume: true, intraday: true, hasOi: true })[0].values.oi;
    assert.equal(out[0], 1000);
    assert.equal(out[11], 1110);
    assert.equal(out[4], null);
  });
  it("is off on a share's candles (they never carry it), whatever the volume", () => {
    const share = bars.map(({ oi: _o, ...b }) => (void _o, b));
    const r = computeStudies([{ uid: 1, id: "oi", params: {} }], share, { hasVolume: true, intraday: true, hasOi: share.some((b) => "oi" in b) })[0];
    assert.equal(r.availability.ok, false);
    assert.deepEqual(r.values, {});
  });
  it("is in the list the Studies menu shows", () => {
    assert.ok(STUDIES.some((s) => s.id === "oi"));
  });
});

describe("the contract's screen is wired to the full chart, and the candle route accepts a contract key", () => {
  it("the screen uses the contract chart, which keeps the small chart only as the fallback", () => {
    const screen = fs.readFileSync("components/action/ContractChartScreen.tsx", "utf8");
    assert.match(screen, /<ContractChart liveKey=\{leg\.key\}/);
    assert.match(screen, /contract-chart-buy/);
    const chart = fs.readFileSync("components/chart/ContractChart.tsx", "utf8");
    assert.match(chart, /ChartWithTools/);
    assert.match(chart, /view === "fallback"/);
    assert.match(chart, /<ChartsTab /);
  });
  it("the candle route takes a contract key by itself, keeps the open interest for it, and refuses long ranges and weekly or monthly bars", () => {
    const route = fs.readFileSync("app/api/candles/route.ts", "utf8");
    assert.match(route, /const contract = isContractKey\(symbol\)/);
    assert.match(route, /key = contract \? symbol : await equityKey\(symbol\)/);
    assert.match(route, /parseUpstoxRows\(rows, contract\)/);
    assert.match(route, /!CONTRACT_RANGES\.includes\(range\)/);
  });
});
