import test from "node:test";
import assert from "node:assert/strict";
import { dayReport, holdingsAnalytics, type HeldRow } from "./portfolio-report";
import { buildTrades, computeStats } from "./journal";
import { estimateTradeCharges } from "./journal-charges";
import type { OrderLogEntry } from "./types";

const held = (id: string, qty: number, avgPrice: number, last: number, prevClose: number | null): HeldRow => ({ id, name: id, qty, avgPrice, last, prevClose });

test("analytics: invested, current, total profit and loss, and the day's over the rows that have a previous close", () => {
  const a = holdingsAnalytics([held("AAA", 10, 100, 120, 118), held("BBB", 5, 200, 180, 190), held("CCC", 2, 50, 55, null)]);
  assert.equal(a.invested, 1000 + 1000 + 100);
  assert.equal(a.current, 1200 + 900 + 110);
  assert.equal(a.pnl, 110);
  assert.ok(Math.abs(a.pnlPct! - (110 / 2100) * 100) < 1e-9);
  assert.equal(a.dayPnl, 10 * 2 + 5 * -10); // CCC has no previous close: left out, said so
  assert.equal(a.dayRows, 2);
  assert.equal(a.rows, 3);
  assert.ok(Math.abs(a.dayPct! - (-30 / (1180 + 950)) * 100) < 1e-9);
});

test("analytics: no previous close anywhere means no day figure, never 0", () => {
  const a = holdingsAnalytics([held("AAA", 1, 10, 11, null)]);
  assert.equal(a.dayPnl, null);
  assert.equal(a.dayPct, null);
  assert.equal(a.dayRows, 0);
});

test("analytics: allocation is each stock's share of the current value, largest first, and adds up to 100", () => {
  const a = holdingsAnalytics([held("AAA", 1, 1, 100, null), held("BBB", 1, 1, 300, null), held("CCC", 1, 1, 600, null)]);
  assert.deepEqual(a.allocation.map((r) => [r.id, r.share]), [["CCC", 60], ["BBB", 30], ["AAA", 10]]);
  assert.ok(Math.abs(a.allocation.reduce((s, r) => s + r.share, 0) - 100) < 1e-9);
});

test("analytics: top gainers and losers by per cent, three at most each, none when nothing gained or lost", () => {
  const rows = [held("A", 1, 100, 110, null), held("B", 1, 100, 150, null), held("C", 1, 100, 101, null), held("D", 1, 100, 130, null), held("E", 1, 100, 90, null), held("F", 1, 100, 100, null)];
  const a = holdingsAnalytics(rows);
  assert.deepEqual(a.gainers.map((r) => r.id), ["B", "D", "A"]);
  assert.deepEqual(a.losers.map((r) => r.id), ["E"]);
  assert.deepEqual(holdingsAnalytics([held("F", 1, 100, 100, null)]).gainers, []);
  assert.deepEqual(holdingsAnalytics([]).allocation, []);
});

const fill = (id: number, symbol: string, side: "buy" | "sell", qty: number, price: number, date: string): OrderLogEntry => ({ id, symbol, side, qty, price, mode: "market", time: "10:00:00", date });
/** newest first, as the app keeps it */
const log = (...oldestFirst: OrderLogEntry[]) => [...oldestFirst].reverse();

test("day report: a sale today realises (price - average cost) x quantity against every earlier buy", () => {
  const l = log(fill(1, "RELIANCE", "buy", 10, 1400, "2026-11-10"), fill(2, "RELIANCE", "buy", 10, 1500, "2026-11-11"), fill(3, "RELIANCE", "sell", 5, 1600, "2026-11-11"));
  const r = dayReport(l, [{ id: "RELIANCE", name: "RELIANCE", qty: 15, avgPrice: 1450, last: 1550 }], "2026-11-11");
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].realised, 5 * (1600 - 1450));
  assert.equal(r.rows[0].unrealised, 15 * (1550 - 1450));
  assert.equal(r.net, 750 + 1500);
});

test("day report: a sale made on an earlier day is not today's, and a position bought and sold today still shows", () => {
  const l = log(fill(1, "TCS", "buy", 4, 4000, "2026-11-09"), fill(2, "TCS", "sell", 4, 4100, "2026-11-10"), fill(3, "SBIN", "buy", 10, 800, "2026-11-11"), fill(4, "SBIN", "sell", 10, 790, "2026-11-11"));
  const r = dayReport(l, [], "2026-11-11", 0, (id) => id);
  assert.deepEqual(r.rows.map((x) => [x.id, x.realised, x.unrealised, x.qty]), [["SBIN", -100, 0, 0]]);
});

test("day report: charges are the journal's own estimate for the day's orders, labelled null where the app makes none", () => {
  const l = log(fill(1, "SBIN", "buy", 10, 800, "2026-11-11"), fill(2, "SBIN", "sell", 10, 810, "2026-11-11"), fill(3, "NIFTY50", "buy", 1, 100, "2026-11-11"), fill(4, "NIFTY50", "sell", 1, 110, "2026-11-11"));
  const r = dayReport(l, [], "2026-11-11");
  const sbin = r.rows.find((x) => x.id === "SBIN")!;
  assert.equal(sbin.charges, estimateTradeCharges({ symbol: "SBIN", buyValue: 8000, sellValue: 8100, buyOrders: 1, sellOrders: 1, sellDays: 1 }, 0));
  assert.ok(sbin.charges! > 0);
  assert.equal(r.rows.find((x) => x.id === "NIFTY50")!.charges, null);
  assert.equal(r.unestimated, 1);
  assert.ok(Math.abs(r.afterCharges - (r.net - r.charges)) < 1e-9);
});

test("day report agrees with the journal: all realised profit over every day equals the closed trades' profit", () => {
  const l = log(fill(1, "A", "buy", 10, 100, "2026-11-09"), fill(2, "A", "buy", 10, 120, "2026-11-10"), fill(3, "A", "sell", 8, 130, "2026-11-10"), fill(4, "A", "sell", 12, 90, "2026-11-11"));
  const journal = computeStats(buildTrades(l).trades).totalPnl;
  const total = ["2026-11-09", "2026-11-10", "2026-11-11"].reduce((s, d) => s + dayReport(l, [], d).realised, 0);
  assert.ok(Math.abs(journal - total) < 1e-9, `${journal} vs ${total}`);
});

test("day report: unfilled and cancelled orders count for nothing", () => {
  const l = log(fill(1, "A", "buy", 1, 100, "2026-11-11"), { ...fill(2, "A", "sell", 1, 200, "2026-11-11"), status: "cancelled" });
  assert.equal(dayReport(l, [], "2026-11-11").realised, 0);
});
