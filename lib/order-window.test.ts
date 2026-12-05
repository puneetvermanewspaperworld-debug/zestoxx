import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakePrisma } from "./testing/fake-prisma";
import { ORDER_LIST_PAGE, ORDER_LOG_LIMIT } from "./orders";
import type { PortfolioBlob } from "./portfolio";

/**
 * The order history an account keeps (ORDER_LOG_LIMIT): what is saved, what is loaded back, and that resting orders never take a place in it.
 * Runs with no database (the in-memory Prisma stand-in); scripts/order-window-db-check.ts runs the same flows against a real Postgres.
 */
const fake = createFakePrisma();
(globalThis as unknown as { prisma: unknown }).prisma = fake.db;
type Route = Record<string, (req: Request) => Promise<Response>>;
let portfolio: Route;
let MAX_BODY_BYTES = 0;
before(async () => {
  portfolio = (await import("../app/api/portfolio/route")) as unknown as Route;
  MAX_BODY_BYTES = (await import("./portfolio")).MAX_BODY_BYTES; // imported after the stand-in is in place (a static import would open a real database client first)
});
beforeEach(() => {
  for (const t of Object.keys(fake.tables)) fake.tables[t].length = 0;
});

const HOST = "zestoxx.test";
const req = (method: string, o: { cookie?: string; body?: unknown } = {}) =>
  new Request(`https://${HOST}/api/portfolio`, { method, headers: { host: HOST, ...(o.cookie ? { cookie: o.cookie } : {}), "x-forwarded-for": "198.51.100.1", ...(o.body !== undefined ? { "content-type": "application/json" } : {}) }, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
const read = async (cookie: string): Promise<PortfolioBlob> => (await portfolio.GET(req("GET", { cookie }))).json();
async function save(blob: Partial<PortfolioBlob>, cookie?: string): Promise<string> {
  const res = await portfolio.PUT(req("PUT", { cookie, body: { watchlist: [], cash: 1_000_000, holdings: {}, orderLog: [], alerts: [], ...blob } }));
  assert.equal(res.status, 200, await res.clone().text());
  const set = res.headers.getSetCookie().find((c) => c.startsWith("zx_guest="));
  return set ? set.split(";")[0] : cookie!;
}

type Entry = PortfolioBlob["orderLog"][number];
/** n orders, newest first; the quantity is the order's age rank, so entry i has qty n - i and the oldest has qty 1 */
const history = (n: number, over: Partial<Entry> = {}): Entry[] =>
  Array.from({ length: n }, (_, i) => ({ id: `o${n - i}`, symbol: "RELIANCE", side: "buy" as const, qty: n - i, price: 100, mode: "market" as const, time: "10:00:00 AM", orderType: "MARKET" as const, status: "filled" as const, date: "2026-11-02", ...over }));
const qtys = (log: Entry[]) => log.map((o) => o.qty);
const range = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => from - i); // from down to to

describe("the order history window", () => {
  it("the limit is the one number the rest is built on", () => {
    assert.equal(ORDER_LOG_LIMIT, 500);
    assert.ok(ORDER_LIST_PAGE < ORDER_LOG_LIMIT);
  });

  it("one more than the limit saved: the newest ORDER_LOG_LIMIT come back, in order, and the oldest is gone", async () => {
    const a = await save({ orderLog: history(ORDER_LOG_LIMIT + 1) });
    const back = (await read(a)).orderLog;
    assert.equal(back.length, ORDER_LOG_LIMIT);
    assert.deepEqual(qtys(back), range(ORDER_LOG_LIMIT + 1, 2));
  });

  it("600 saved: 500 come back, the newest 500", async () => {
    const a = await save({ orderLog: history(600) });
    assert.deepEqual(qtys((await read(a)).orderLog), range(600, 101));
  });

  it("exactly the limit, and fewer, come back whole", async () => {
    const a = await save({ orderLog: history(ORDER_LOG_LIMIT) });
    assert.deepEqual(qtys((await read(a)).orderLog), range(ORDER_LOG_LIMIT, 1));
    const b = await save({ orderLog: history(7) }, a);
    assert.deepEqual(qtys((await read(b)).orderLog), range(7, 1));
  });

  it("20 GTT orders and a limit order open, and a full history: all 500 load, and all 21 resting orders", async () => {
    const gtt = (i: number) => ({ symbol: "RELIANCE", side: "sell" as const, qty: 1 + i, limitPrice: 1400 + i, time: "10:00:00 am", orderType: "GTT" as const, placedDate: "2026-11-11", trigger: "below" as const, placedAtMs: 1_794_385_000_000 + i });
    const limit = { symbol: "TCS", side: "buy" as const, qty: 2, limitPrice: 4000, time: "10:00:00 am", orderType: "LIMIT" as const, placedDate: "2026-11-11" };
    const log = [...history(250, { status: "cancelled", orderType: "GTT", reason: "the other order of its pair filled" }).map((o, i) => ({ ...o, qty: ORDER_LOG_LIMIT - i })), ...history(250).map((o, i) => ({ ...o, qty: 250 - i }))];
    const a = await save({ orderLog: log, openOrders: [limit, ...Array.from({ length: 20 }, (_, i) => gtt(i))] });
    const back = await read(a);
    assert.equal(back.orderLog.length, ORDER_LOG_LIMIT, "no resting order took a place in the history");
    assert.deepEqual(qtys(back.orderLog), range(ORDER_LOG_LIMIT, 1));
    assert.equal(back.openOrders!.length, 21);
    assert.equal(back.openOrders!.filter((o) => o.orderType === "GTT").length, 20);
    // and a second round trip changes nothing
    const again = await save(back, a);
    const back2 = await read(again);
    assert.deepEqual(qtys(back2.orderLog), qtys(back.orderLog));
    assert.equal(back2.openOrders!.length, 21);
  });

  it("the open-order limits are as they were: a 21st GTT order is dropped, the history is untouched", async () => {
    const gtt = (i: number) => ({ symbol: "RELIANCE", side: "sell" as const, qty: 1, limitPrice: 1400 + i, time: "10:00:00 am", orderType: "GTT" as const, placedDate: "2026-11-11", trigger: "below" as const, placedAtMs: 1_794_385_000_000 + i });
    const a = await save({ orderLog: history(ORDER_LOG_LIMIT), openOrders: Array.from({ length: 25 }, (_, i) => gtt(i)) });
    const back = await read(a);
    assert.equal(back.openOrders!.length, 20);
    assert.equal(back.orderLog.length, ORDER_LOG_LIMIT);
  });

  it("an account with only a resting order still loads (it is not read as empty)", async () => {
    const a = await save({ openOrders: [{ symbol: "TCS", side: "buy", qty: 2, limitPrice: 4000, time: "10:00:00 am", orderType: "LIMIT", placedDate: "2026-11-11" }] });
    const back = await read(a);
    assert.equal(back.openOrders!.length, 1);
    assert.equal(back.orderLog.length, 0);
  });

  it("a maxed-out account stays under the body limit and round-trips: 500 orders with long reasons, 300 journal entries, 100 notes, 500 holdings and watchlist symbols", async () => {
    const syms = (n: number, p: string) => Array.from({ length: n }, (_, i) => `${p}${i}`);
    const reason = "r".repeat(200);
    const journal = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`TCS|2026-11-02|10:00:${String(i).padStart(2, "0")} AM|${i + 1}`, { note: "n".repeat(500), tags: ["aaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbb", "cccccccccccccccccccccccc", "dddddddddddddddddddddddd", "eeeeeeeeeeeeeeeeeeeeeeee"], at: 1_794_385_000_000 + i }]));
    const blob: Partial<PortfolioBlob> = {
      watchlist: syms(500, "W"),
      cash: 123_456.78,
      holdings: Object.fromEntries(syms(500, "H").map((s, i) => [s, { qty: i + 1, avgPrice: 100.5 }])),
      orderLog: history(ORDER_LOG_LIMIT, { status: "cancelled", orderType: "GTT", reason, symbol: "NIFTY 03 NOV 22900 CE#NSE_FO|1234567" }),
      notes: Object.fromEntries(syms(100, "S").map((s) => [s, "x".repeat(500)])),
      journal,
      alerts: Array.from({ length: 200 }, (_, i) => ({ id: `a${i}`, symbol: "RELIANCE", condition: "above" as const, target: 1000 + i, createdAt: "10:00:00 AM" })),
    };
    const body = JSON.stringify({ ...blob, watchlist: blob.watchlist, alerts: blob.alerts });
    assert.ok(body.length < MAX_BODY_BYTES, `the maxed-out body is ${body.length} bytes, over the ${MAX_BODY_BYTES} limit`);
    assert.ok(Buffer.byteLength(body) < MAX_BODY_BYTES);
    const a = await save(blob);
    const back = await read(a);
    assert.equal(back.orderLog.length, ORDER_LOG_LIMIT);
    assert.equal(Object.keys(back.journal!).length, 300);
    assert.equal(Object.keys(back.holdings).length, 500);
  });
});
