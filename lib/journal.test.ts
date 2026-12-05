import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CSV_HEADER, JOURNAL_MAX_ENTRIES, allTags, buildTrades, computeStats, csvCell, journalMap, normTag, tagStats, tradesCsv, withEntry, type Journal } from "./journal";
import { EQUITY_RATES, chargeKind, estimateTradeCharges } from "./journal-charges";
import type { OrderLogEntry } from "./types";

let n = 0;
/** a filled order; the log below is written oldest first and reversed, the way the app keeps it (newest first) */
const f = (symbol: string, side: "buy" | "sell", qty: number, price: number, date: string, extra: Partial<OrderLogEntry> = {}): OrderLogEntry => ({
  id: ++n, symbol, side, qty, price, mode: "market", time: `10:00:${String(n % 60).padStart(2, "0")} am`, orderType: "MARKET", status: "filled", date, ...extra,
});
const newestFirst = (...fills: OrderLogEntry[]) => [...fills].reverse();

// Hand-worked account (oldest first):
//   TCS    buy 10 @ 50, sell 10 @ 60                                  -> +100
//   INFY   buy 4 @ 100, sell 4 @ 90                                   -> -40
//   RELIANCE buy 10 @ 100, buy 10 @ 120 (average 110), sell 5 @ 130 (+100), sell 15 @ 100 (-150)  -> -50
//   SBIN   buy 5 @ 10, sell 5 @ 10                                    -> 0
//   HDFCBANK buy 3 @ 200 (still open)
const LOG = newestFirst(
  f("TCS", "buy", 10, 50, "2026-11-02"), f("TCS", "sell", 10, 60, "2026-11-03"),
  f("INFY", "buy", 4, 100, "2026-11-04"), f("INFY", "sell", 4, 90, "2026-11-05"),
  f("RELIANCE", "buy", 10, 100, "2026-11-06"), f("RELIANCE", "buy", 10, 120, "2026-11-09"), f("RELIANCE", "sell", 5, 130, "2026-11-11"), f("RELIANCE", "sell", 15, 100, "2026-11-12"),
  f("SBIN", "buy", 5, 10, "2026-11-13"), f("SBIN", "sell", 5, 10, "2026-11-13"),
  f("HDFCBANK", "buy", 3, 200, "2026-11-16"),
);

describe("buildTrades", () => {
  const { trades, unpriced, fills } = buildTrades(LOG);
  const by = (s: string) => trades.find((t) => t.symbol === s)!;
  it("groups fills into round trips, open ones first and closed ones newest first", () => {
    assert.deepEqual(trades.map((t) => [t.symbol, t.status]), [["HDFCBANK", "open"], ["SBIN", "closed"], ["RELIANCE", "closed"], ["INFY", "closed"], ["TCS", "closed"]]);
    assert.equal(fills, 11);
    assert.equal(unpriced, 0);
  });
  it("prices a sale against the average cost: the Reliance trade is -50 over two buys and two sells", () => {
    const r = by("RELIANCE");
    assert.equal(r.qty, 20);
    assert.equal(r.soldQty, 20);
    assert.equal(r.avgEntry, 110);
    assert.equal(r.avgExit, 107.5);
    assert.equal(r.pnl, -50);
    assert.ok(Math.abs(r.pnlPct! - (-50 / 2200) * 100) < 1e-9);
    assert.deepEqual([r.buyOrders, r.sellOrders, r.sellDays], [2, 2, 2]);
    assert.equal(r.entryDate, "2026-11-06");
    assert.equal(r.exitDate, "2026-11-12");
  });
  it("a simple win and a simple loss", () => {
    assert.equal(by("TCS").pnl, 100);
    assert.equal(by("INFY").pnl, -40);
    assert.equal(by("SBIN").pnl, 0);
  });
  it("an open trade has no exit and no percentage, and carries what it has bought", () => {
    const o = by("HDFCBANK");
    assert.deepEqual([o.qty, o.soldQty, o.avgEntry, o.avgExit, o.pnl, o.pnlPct, o.exitDate], [3, 0, 200, null, 0, null, null]);
  });
  it("a trade taken part off is still open, with the profit made so far", () => {
    const t = buildTrades(newestFirst(f("TCS", "buy", 10, 50, "2026-11-02"), f("TCS", "sell", 4, 60, "2026-11-03"))).trades[0];
    assert.deepEqual([t.status, t.qty, t.soldQty, t.pnl, t.avgExit], ["open", 10, 4, 40, 60]);
  });
  it("a second trade in the same instrument starts fresh with its own average", () => {
    const t = buildTrades(newestFirst(f("TCS", "buy", 1, 50, "2026-11-02"), f("TCS", "sell", 1, 60, "2026-11-03"), f("TCS", "buy", 1, 70, "2026-11-04"), f("TCS", "sell", 1, 65, "2026-11-05"))).trades;
    assert.deepEqual(t.map((x) => x.pnl), [-5, 10]);
  });
  it("ignores orders that never filled", () => {
    const t = buildTrades(newestFirst(f("TCS", "buy", 1, 50, "2026-11-02"), f("TCS", "buy", 99, 1, "2026-11-02", { status: "cancelled" }), f("TCS", "sell", 1, 60, "2026-11-03", { status: "expired" }))).trades;
    assert.deepEqual([t.length, t[0].status, t[0].qty], [1, "open", 1]);
  });
  it("a sale with no buy in the history is left out and counted, never guessed", () => {
    const b = buildTrades(newestFirst(f("TCS", "sell", 10, 60, "2026-11-03")));
    assert.deepEqual([b.trades.length, b.unpriced], [0, 1]);
    const c = buildTrades(newestFirst(f("TCS", "buy", 6, 50, "2026-11-02"), f("TCS", "sell", 10, 60, "2026-11-03")));
    assert.equal(c.unpriced, 1); // 4 of the 10 had no buy
    assert.deepEqual([c.trades[0].status, c.trades[0].qty, c.trades[0].pnl], ["closed", 6, 60]);
  });
  it("keys are the same on every read, and two identical entries get different keys", () => {
    assert.deepEqual(buildTrades(LOG).trades.map((t) => t.key), buildTrades(LOG).trades.map((t) => t.key));
    const twin = (id: number): OrderLogEntry => ({ id, symbol: "TCS", side: "buy", qty: 1, price: 50, mode: "market", time: "10:00:00 am", date: "2026-11-02", status: "filled" });
    const sell = (id: number): OrderLogEntry => ({ ...twin(id), side: "sell", time: "11:00:00 am" });
    const keys = buildTrades(newestFirst(twin(1), sell(2), twin(3), sell(4))).trades.map((t) => t.key);
    assert.equal(new Set(keys).size, 2);
  });
  it("a simulated (candle-filled) fill is flagged on its trade", () => {
    const t = buildTrades(newestFirst(f("TCS", "buy", 1, 50, "2026-11-02"), f("TCS", "sell", 1, 45, "2026-11-03", { simulated: true }))).trades[0];
    assert.equal(t.simulated, true);
  });
  it("a contract is named by its label", () => {
    const id = "NIFTY 03 NOV 22900 CE#NSE_FO|12345";
    assert.equal(buildTrades(newestFirst(f(id, "buy", 10, 100, "2026-11-02"))).trades[0].name, "NIFTY 03 NOV 22900 CE");
  });
});

describe("computeStats", () => {
  const { trades } = buildTrades(LOG);
  const s = computeStats(trades);
  it("counts wins, losses and flat trades; the open one is not in it", () => {
    assert.deepEqual([s.closed, s.wins, s.losses, s.flat], [4, 1, 2, 1]);
    assert.equal(s.winRate, 0.25);
  });
  it("average win 100, average loss 45 (a positive number), payoff 100/45", () => {
    assert.equal(s.avgWin, 100);
    assert.equal(s.avgLoss, 45);
    assert.ok(Math.abs(s.payoff! - 100 / 45) < 1e-12);
  });
  it("expectancy is win rate x average win - loss rate x average loss, which is the mean trade: 2.5", () => {
    assert.equal(s.expectancy, 0.25 * 100 - 0.5 * 45);
    assert.equal(s.expectancy, s.totalPnl / s.closed);
    assert.equal(s.totalPnl, 10);
  });
  it("best 100, worst -50", () => {
    assert.deepEqual([s.best, s.worst], [100, -50]);
  });
  it("maximum drawdown is the biggest fall of the running profit from its peak: 100 -> 60 -> 10 is 90", () => {
    assert.equal(s.maxDrawdown, 90);
  });
  it("drawdown starts from zero: a run of losses is a drawdown from the start, and an unbroken run of wins has none", () => {
    const loss = buildTrades(newestFirst(f("TCS", "buy", 1, 50, "2026-11-02"), f("TCS", "sell", 1, 40, "2026-11-03"), f("INFY", "buy", 1, 50, "2026-11-04"), f("INFY", "sell", 1, 45, "2026-11-05")));
    assert.equal(computeStats(loss.trades).maxDrawdown, 15);
    const win = buildTrades(newestFirst(f("TCS", "buy", 1, 50, "2026-11-02"), f("TCS", "sell", 1, 60, "2026-11-03")));
    assert.equal(computeStats(win.trades).maxDrawdown, 0);
  });
  it("with no closed trade there are no rates, only zeros", () => {
    const e = computeStats(buildTrades([]).trades);
    assert.deepEqual([e.closed, e.winRate, e.avgWin, e.avgLoss, e.payoff, e.expectancy, e.best, e.worst, e.totalPnl, e.maxDrawdown], [0, null, null, null, null, null, null, null, 0, 0]);
  });
  it("all wins: no average loss and no payoff ratio", () => {
    const w = computeStats(buildTrades(newestFirst(f("TCS", "buy", 1, 50, "2026-11-02"), f("TCS", "sell", 1, 60, "2026-11-03"))).trades);
    assert.deepEqual([w.avgLoss, w.payoff, w.expectancy], [null, null, 10]);
  });
});

describe("estimated charges", () => {
  const eq = { symbol: "TCS", buyValue: 500, sellValue: 600, buyOrders: 1, sellOrders: 1, sellDays: 1 };
  it("equity delivery: STT, exchange fee, SEBI fee, stamp, GST and the depository charge, worked by hand", () => {
    // 1.1 + 0.03377 + 0.0011 + 0.075 + 0.18 x (0.03377 + 0.0011) + 15.34
    assert.ok(Math.abs(estimateTradeCharges(eq, 0)! - 16.5561466) < 1e-6);
  });
  it("brokerage per order is added with its GST: 10 an order on two orders is 20 + 3.60", () => {
    assert.ok(Math.abs(estimateTradeCharges(eq, 10)! - (16.5561466 + 23.6)) < 1e-6);
  });
  it("the depository charge is per selling day", () => {
    assert.ok(Math.abs(estimateTradeCharges({ ...eq, sellDays: 3 }, 0)! - estimateTradeCharges(eq, 0)! - 2 * EQUITY_RATES.dpPerSellDay) < 1e-9);
  });
  it("an option contract uses the F&O analyzer's rates: buy 1000, sell 1500", () => {
    // STT 2.25 + exchange 0.88825 + SEBI 0.0025 + stamp 0.03 + GST 0.160335
    const c = estimateTradeCharges({ symbol: "NIFTY 03 NOV 22900 CE#NSE_FO|12345", buyValue: 1000, sellValue: 1500, buyOrders: 1, sellOrders: 1, sellDays: 1 }, 0);
    assert.ok(Math.abs(c! - 3.331085) < 1e-9);
  });
  it("an index and crypto get no estimate", () => {
    assert.equal(chargeKind("NIFTY50"), null);
    assert.equal(chargeKind("BTC"), null);
    assert.equal(estimateTradeCharges({ ...eq, symbol: "BTC" }, 0), null);
    assert.equal(chargeKind("TCS"), "equity");
    assert.equal(chargeKind("ITC"), "equity"); // any NSE stock
  });
  it("the totals add the estimates of the trades that have one and count the rest", () => {
    const b = buildTrades(newestFirst(f("TCS", "buy", 10, 50, "2026-11-02"), f("TCS", "sell", 10, 60, "2026-11-03"), f("BTC", "buy", 1, 100, "2026-11-04"), f("BTC", "sell", 1, 110, "2026-11-05")));
    const s = computeStats(b.trades);
    assert.ok(Math.abs(s.charges - 16.5561466) < 1e-6);
    assert.equal(s.unestimated, 1);
  });
});

describe("notes and tags", () => {
  it("normTag trims, lower-cases, drops commas and control characters, and cuts at 24", () => {
    assert.equal(normTag("  Break-Out,  Setup "), "break-out setup");
    assert.equal(normTag("a\u0000b"), "a b");
    assert.equal(normTag("x".repeat(40)).length, 24);
    assert.equal(normTag(" , "), "");
  });
  it("journalMap keeps good entries and drops the rest", () => {
    const j = journalMap({
      good: { note: "bought the dip", tags: ["Dip", "dip", "swing", "", 5, "a", "b", "c", "d"], at: 5 },
      empty: { note: "   ", tags: [] },
      notObject: "x",
      list: [1],
      ["k".repeat(121)]: { note: "too long a key" },
      long: { note: "x".repeat(900), at: 1 },
    });
    assert.deepEqual(Object.keys(j).sort(), ["good", "long"]);
    assert.deepEqual(j.good.tags, ["dip", "swing", "a", "b", "c"]); // de-duplicated, at most five
    assert.equal(j.long.note!.length, 500);
    assert.deepEqual(journalMap(null), {});
    assert.deepEqual(journalMap([1, 2]), {});
    assert.deepEqual(journalMap("x"), {});
  });
  it("withEntry sets one trade's entry, removes it when both are empty, and keeps the newest 300", () => {
    let j: Journal = {};
    for (let i = 0; i < JOURNAL_MAX_ENTRIES + 5; i++) j = withEntry(j, `k${i}`, `n${i}`, [], 1000 + i);
    assert.equal(Object.keys(j).length, JOURNAL_MAX_ENTRIES);
    assert.ok(!("k0" in j) && !("k4" in j));
    assert.ok("k5" in j && `k${JOURNAL_MAX_ENTRIES + 4}` in j);
    assert.ok(!("k10" in withEntry(j, "k10", "  ", [], 9)));
  });
  it("profit by tag: a trade with two tags counts under both, one with none is untagged, biggest profit first", () => {
    const { trades } = buildTrades(LOG);
    const key = (s: string) => trades.find((t) => t.symbol === s)!.key;
    const j: Journal = { [key("TCS")]: { tags: ["breakout", "swing"] }, [key("INFY")]: { tags: ["swing"] }, [key("RELIANCE")]: { tags: ["breakout"] } };
    assert.deepEqual(tagStats(trades, j), [
      { tag: "breakout", trades: 2, winRate: 0.5, pnl: 50 },
      { tag: "swing", trades: 2, winRate: 0.5, pnl: 60 },
      { tag: "untagged", trades: 1, winRate: 0, pnl: 0 },
    ].sort((a, b) => b.pnl - a.pnl));
  });
  it("allTags lists every tag in use, most used first", () => {
    assert.deepEqual(allTags({ a: { tags: ["x", "y"] }, b: { tags: ["y"] } }), ["y", "x"]);
  });
});

describe("CSV", () => {
  it("quotes commas, quotes and line breaks", () => {
    assert.equal(csvCell("a,b"), '"a,b"');
    assert.equal(csvCell('say "hi"'), '"say ""hi"""');
    assert.equal(csvCell("one\ntwo"), '"one\ntwo"');
    assert.equal(csvCell(null), "");
  });
  it("a text cell that a spreadsheet would run as a formula gets an apostrophe; a number never does", () => {
    for (const bad of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=x"]) assert.ok(csvCell(bad).startsWith("'") || csvCell(bad).startsWith('"\''), bad);
    assert.equal(csvCell({ num: "-50.00" }), "-50.00");
    assert.equal(csvCell(-3), "-3");
  });
  it("one header and one row per trade, with the note and tags and the estimate", () => {
    const { trades } = buildTrades(LOG);
    const tcs = trades.find((t) => t.symbol === "TCS")!;
    const csv = tradesCsv(trades, { [tcs.key]: { note: "=cmd, \"quoted\"", tags: ["breakout", "swing"] } });
    const lines = csv.trimEnd().split("\r\n");
    assert.equal(lines[0], CSV_HEADER.join(","));
    assert.equal(lines.length, 1 + trades.length);
    const row = lines.find((l) => l.startsWith("TCS,"))!;
    assert.equal(row, 'TCS,closed,2026-11-02,2026-11-03,10,50.00,60.00,100.00,20.00,16.56,83.44,breakout; swing,"\'=cmd, ""quoted"""');
    assert.ok(lines.find((l) => l.startsWith("RELIANCE,"))!.includes(",-50.00,-2.27,"));
    assert.ok(lines.find((l) => l.startsWith("HDFCBANK,"))!.startsWith("HDFCBANK,open,2026-11-16,,3,200.00,,0.00,,,,,"));
  });
  it("charges are blank where there is no estimate", () => {
    const { trades } = buildTrades(newestFirst(f("BTC", "buy", 1, 100, "2026-11-04"), f("BTC", "sell", 1, 110, "2026-11-05")));
    assert.ok(tradesCsv(trades, {}).includes("BTC,closed,2026-11-04,2026-11-05,1,100.00,110.00,10.00,10.00,,,,"));
  });
});
