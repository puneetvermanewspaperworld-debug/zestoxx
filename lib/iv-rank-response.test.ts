import { test } from "node:test";
import assert from "node:assert/strict";
import { ivRankResponse, ivSymbolOf } from "./iv-rank-response";
import type { IvHistoryReader, IvPoint } from "./iv-rank";

/** n trading days of ATM IV for a symbol, newest first (the order the store gives), each a month from its expiry so none is left out */
function days(n: number): IvPoint[] {
  const out: IvPoint[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
    const e = new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10);
    out.push({ date: d, iv: 10 + i * 0.1, expiry: e });
  }
  return out.reverse();
}
const store = (rows: IvPoint[], seen?: string[]): IvHistoryReader => ({
  async history(symbol) {
    seen?.push(symbol);
    return rows;
  },
});

test("with 20 or more stored days the answer is ok, with the percentile of the latest", async () => {
  const r = await ivRankResponse(store(days(25)), "NIFTY");
  assert.equal(r.status, "ok");
  if (r.status === "ok") {
    assert.equal(r.days, 25);
    assert.equal(r.percentile, 100); // the latest is the highest of the window
    assert.equal(r.date, "2026-10-25");
  }
});

test("before 20 days it says so, and gives no percentile", async () => {
  const r = await ivRankResponse(store(days(19)), "NIFTY");
  assert.deepEqual(r, { status: "not-enough-data", days: 19, needed: 20 });
});

test("the Nifty 50 is looked up under the name the ingest stores it by", async () => {
  const seen: string[] = [];
  await ivRankResponse(store(days(25), seen), "NIFTY50");
  assert.deepEqual(seen, ["NIFTY"]);
  assert.equal(ivSymbolOf("RELIANCE"), "RELIANCE");
});

test("a bad symbol, or a store that fails, is unavailable and never an error", async () => {
  assert.deepEqual(await ivRankResponse(store(days(25)), null), { status: "unavailable" });
  assert.deepEqual(await ivRankResponse(store(days(25)), "a b; drop"), { status: "unavailable" });
  const broken: IvHistoryReader = { history: async () => Promise.reject(new Error("no database")) };
  assert.deepEqual(await ivRankResponse(broken, "NIFTY"), { status: "unavailable" });
});

test("an ok answer carries the rank and the low and high it is placed between", async () => {
  const r = await ivRankResponse(store(days(25)), "NIFTY");
  assert.equal(r.status, "ok");
  if (r.status === "ok") {
    assert.equal(r.rank, 100); // the latest is the highest
    assert.ok(Math.abs(r.low - 10) < 1e-9);
    assert.ok(Math.abs(r.high - 12.4) < 1e-9);
    assert.ok(Math.abs(r.current - 12.4) < 1e-9);
  }
});
