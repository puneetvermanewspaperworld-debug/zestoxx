import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createFakePrisma } from "./testing/fake-prisma";
import type { PortfolioBlob } from "./portfolio";

/** A trailing stop-loss keeps its state when the account is saved and read back (and a bad one is not kept half-made), with no database. */
const fake = createFakePrisma();
(globalThis as unknown as { prisma: unknown }).prisma = fake.db;
type Route = Record<string, (req: Request) => Promise<Response>>;
let portfolio: Route;
before(async () => {
  portfolio = (await import("../app/api/portfolio/route")) as unknown as Route;
});
beforeEach(() => {
  for (const t of Object.keys(fake.tables)) fake.tables[t].length = 0;
});
const HOST = "zestoxx.test";
const req = (method: string, o: { cookie?: string; body?: unknown } = {}) =>
  new Request(`https://${HOST}/api/portfolio`, { method, headers: { host: HOST, ...(o.cookie ? { cookie: o.cookie } : {}), "x-forwarded-for": "198.51.100.1", ...(o.body !== undefined ? { "content-type": "application/json" } : {}) }, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) });
async function save(blob: Partial<PortfolioBlob>): Promise<string> {
  const res = await portfolio.PUT(req("PUT", { body: { watchlist: [], cash: 1_000_000, holdings: {}, orderLog: [], alerts: [], ...blob } }));
  assert.equal(res.status, 200);
  return res.headers.getSetCookie().find((c) => c.startsWith("zx_guest="))!.split(";")[0];
}
const read = async (cookie: string): Promise<PortfolioBlob> => (await portfolio.GET(req("GET", { cookie }))).json();

const trail = { by: "rupees" as const, amount: 5, tick: 0.05, high: 310, at: 1_700_000_000_000 };
const base = { symbol: "RELIANCE", side: "sell" as const, qty: 5, time: "x", orderType: "GTT" as const, placedDate: "2026-12-28", placedAtMs: 1_700_000_000_000, trigger: "below" as const, limitPrice: 305 };

describe("a trailing stop-loss is saved with the account", () => {
  it("keeps its trail (the highest price and when it moved), its pair, and the level it is at now", async () => {
    const a = await save({ openOrders: [{ ...base, pairId: "p1", trail }, { ...base, trigger: "above", limitPrice: 330, pairId: "p1" }] });
    const open = (await read(a)).openOrders!;
    const stop = open.find((o) => o.trigger === "below")!;
    assert.deepEqual(stop.trail, trail);
    assert.equal(stop.limitPrice, 305);
    assert.equal(stop.pairId, "p1");
    assert.equal(open.find((o) => o.trigger === "above")!.trail, undefined);
  });
  it("an order with no trail never writes the column", async () => {
    await save({ openOrders: [base] });
    const rows = fake.tables["order"] ?? fake.tables["Order"] ?? Object.values(fake.tables).find((t) => t.some((r) => r.status === "open")) ?? [];
    assert.ok(rows.length >= 1);
    assert.ok(rows.every((r) => !("trail" in r) || r.trail == null));
  });
  it("a trail on a target, on a buy, on a stop-loss with a limit, or one that is malformed, is dropped with its order, not saved half-made", async () => {
    const a = await save({
      openOrders: [
        { ...base, trigger: "above", limitPrice: 330, trail },
        { ...base, side: "buy", trail },
        { ...base, stopLimit: 300, trail },
        { ...base, trail: { ...trail, amount: 0 } },
        { ...base, trail: { ...trail, by: "ticks" as never } },
        { ...base, trail: "5" as never },
        { ...base, limitPrice: 304, trail },
      ],
    });
    const open = (await read(a)).openOrders!;
    assert.equal(open.length, 1);
    assert.equal(open[0].limitPrice, 304);
    assert.deepEqual(open[0].trail, trail);
  });
});
