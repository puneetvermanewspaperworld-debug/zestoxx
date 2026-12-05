/**
 * Runs the order-history flows against a REAL Postgres, through the real /api/portfolio handlers and the real Prisma client, and prints how long a
 * load (GET) and a save (PUT) take with 100 and with ORDER_LOG_LIMIT orders. A check to run by hand against a throwaway database, not part of
 * `npm test` (which uses an in-memory stand-in and needs no database):
 *
 *   DATABASE_URL=postgresql://user:pw@localhost:5432/scratch DIRECT_URL=<same> npx prisma migrate deploy
 *   DATABASE_URL=... DIRECT_URL=... npx tsx --tsconfig tsconfig.json scripts/order-window-db-check.ts
 *
 * It refuses to run against any host but localhost, because it writes and deletes rows. The timings are the handler's own (the database round
 * trips, Prisma, the guest lookup), with no network and no serverless cold start; on a laptop's loopback they are a floor, not what a phone sees.
 */
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

const url = process.env.DATABASE_URL ?? "";
if (!/^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
  console.error("Refusing to run: DATABASE_URL must point at localhost (this script writes and deletes rows).");
  process.exit(2);
}
process.env.GUEST_IP_SECRET = "a-server-side-secret-for-hashing-addresses";

async function main() {
  const { prisma } = await import("../lib/db");
  const portfolio = await import("../app/api/portfolio/route");
  const { ORDER_LOG_LIMIT } = await import("../lib/orders");

  const HOST = "zestoxx.test";
  const req = (method: string, o: { cookie?: string; ip?: string; body?: unknown } = {}) =>
    new Request(`https://${HOST}/api/portfolio`, { method, headers: { host: HOST, ...(o.cookie ? { cookie: o.cookie } : {}), "x-forwarded-for": o.ip ?? "198.51.100.1", ...(o.body !== undefined ? { "content-type": "application/json" } : {}) }, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const put = (cookie: string | undefined, body: unknown, ip?: string) => portfolio.PUT(req("PUT", { cookie, ip, body }));
  type Back = { orderLog: { qty: number }[]; openOrders: unknown[] };
  const get = async (cookie: string) => (await portfolio.GET(req("GET", { cookie }))).json() as Promise<Back>;

  type Entry = Record<string, unknown>;
  /** n orders, newest first; qty is the order's age rank (the oldest has qty 1); a third are cancelled GTTs with a reason, the rest filled */
  const history = (n: number): Entry[] =>
    Array.from({ length: n }, (_, i) => {
      const cancelled = i % 3 === 0;
      return { id: `o${n - i}`, symbol: ["RELIANCE", "TCS", "INFY", "SBIN"][i % 4], side: i % 2 ? "sell" : "buy", qty: n - i, price: 100 + (i % 50), mode: "market", time: "10:00:00 AM", orderType: cancelled ? "GTT" : "MARKET", status: cancelled ? "cancelled" : "filled", date: "2026-11-02", ...(cancelled ? { reason: "the other order of its pair filled" } : {}) };
    });
  const gtt = (i: number) => ({ symbol: "RELIANCE", side: "sell", qty: 1 + i, limitPrice: 1400 + i, time: "10:00:00 am", orderType: "GTT", placedDate: "2026-11-11", trigger: "below", placedAtMs: 1_794_385_000_000 + i });
  const limit = { symbol: "TCS", side: "buy", qty: 2, limitPrice: 4000, time: "10:00:00 am", orderType: "LIMIT", placedDate: "2026-11-11" };
  const open = [limit, ...Array.from({ length: 20 }, (_, i) => gtt(i))];
  const base = { watchlist: ["RELIANCE", "TCS", "INFY"], cash: 900_000, holdings: { RELIANCE: { qty: 10, avgPrice: 1400 }, TCS: { qty: 5, avgPrice: 4000 } }, alerts: [] };
  const qtys = (log: { qty: number }[]) => log.map((o) => o.qty);
  const range = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => from - i);
  const newGuest = async (ip: string) => (await put(undefined, { ...base, orderLog: [] }, ip)).headers.getSetCookie().find((c) => c.startsWith("zx_guest="))!.split(";")[0];
  let passed = 0;
  const ok = (s: string) => console.log(`  ok ${++passed} ${s}`);

  console.log("what is kept and what loads back");
  const a = await newGuest("198.51.100.11");
  assert.equal((await put(a, { ...base, orderLog: history(ORDER_LOG_LIMIT + 1) })).status, 200);
  let back = await get(a);
  assert.deepEqual(qtys(back.orderLog), range(ORDER_LOG_LIMIT + 1, 2));
  ok(`${ORDER_LOG_LIMIT + 1} orders saved: the newest ${ORDER_LOG_LIMIT} come back in order, the oldest is gone`);
  assert.equal((await put(a, { ...base, orderLog: history(600) })).status, 200);
  assert.deepEqual(qtys((await get(a)).orderLog), range(600, 101));
  ok("600 saved: the newest 500 come back");
  const withOpen = await put(a, { ...base, orderLog: history(ORDER_LOG_LIMIT), openOrders: open });
  assert.equal(withOpen.status, 200, `PUT ${withOpen.status}: ${await withOpen.clone().text()}`);
  back = await get(a);
  assert.deepEqual(qtys(back.orderLog), range(ORDER_LOG_LIMIT, 1));
  assert.equal(back.openOrders.length, 21);
  const user = await prisma.user.findFirstOrThrow({ where: { kind: "guest" }, orderBy: { createdAt: "desc" } });
  assert.equal(await prisma.order.count({ where: { userId: user.id } }), ORDER_LOG_LIMIT + 21);
  assert.equal(await prisma.order.count({ where: { userId: user.id, status: "open" } }), 21);
  ok(`${ORDER_LOG_LIMIT} orders and 21 resting orders (20 GTT, 1 limit) saved in one statement set, no bind-parameter error; all ${ORDER_LOG_LIMIT + 21} rows are in the table; all ${ORDER_LOG_LIMIT} and all 21 load`);
  const again = await put(a, back);
  assert.equal(again.status, 200);
  assert.deepEqual(qtys((await get(a)).orderLog), range(ORDER_LOG_LIMIT, 1));
  ok("a second save of what was loaded changes nothing");

  console.log("\ntimings (milliseconds, the handler only: database, Prisma and the guest lookup; no network, no cold start)");
  const median = (xs: number[]) => [...xs].sort((p, q) => p - q)[Math.floor(xs.length / 2)];
  const worst = (xs: number[]) => Math.max(...xs);
  const results: { n: number; bytes: number; put: number[]; get: number[] }[] = [];
  for (const n of [100, ORDER_LOG_LIMIT]) {
    const c = await newGuest(`198.51.100.${20 + n % 200}`);
    const body = { ...base, orderLog: history(n), openOrders: open };
    const bytes = Buffer.byteLength(JSON.stringify(body));
    await put(c, body); // warm-up: the first call opens the connection and plans the statements
    await get(c);
    const p: number[] = [];
    const g: number[] = [];
    for (let i = 0; i < 15; i++) {
      let t = performance.now();
      assert.equal((await put(c, body)).status, 200);
      p.push(performance.now() - t);
      t = performance.now();
      const r = await get(c);
      g.push(performance.now() - t);
      assert.equal(r.orderLog.length, n);
    }
    results.push({ n, bytes, put: p, get: g });
  }
  for (const r of results) {
    console.log(`  ${String(r.n).padStart(3)} orders + 21 resting (${(r.bytes / 1024).toFixed(1)} KB body):  PUT median ${median(r.put).toFixed(1)}  max ${worst(r.put).toFixed(1)}   GET median ${median(r.get).toFixed(1)}  max ${worst(r.get).toFixed(1)}   (15 runs each)`);
  }
  console.log(`\n${passed} checks passed`);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
