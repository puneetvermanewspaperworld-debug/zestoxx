/**
 * Runs the implied-volatility store against a REAL Postgres, through the real Prisma client. It is a check to run by hand against a throwaway
 * database, not part of `npm test` (which uses an in-memory stand-in and needs no database):
 *
 *   DATABASE_URL=postgresql://user:pw@localhost:5432/scratch DIRECT_URL=<same> npx prisma migrate deploy
 *   DATABASE_URL=... npx tsx --tsconfig tsconfig.json scripts/iv-db-check.ts
 *
 * Expects the migrations applied (so it also proves migration 20261204000000_iv_history is valid SQL) and an empty IvDay table. It refuses to run
 * against any host but localhost, because it writes and deletes rows.
 */
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
if (!/^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
  console.error("Refusing to run: DATABASE_URL must point at localhost (this script writes and deletes rows).");
  process.exit(2);
}

let passed = 0;
const ok = (name: string) => {
  passed++;
  console.log(`  ok  ${name}`);
};

async function main() {
  const { prisma } = await import("../lib/db");
  const { prismaIvStore: store } = await import("../lib/iv-store");
  const { ingestIv, INDEX_UNDERLYINGS, STOCKS, VIX_SYMBOL } = await import("../lib/iv-history");
  const { ivStatsFor } = await import("../lib/iv-rank");
  type IvRow = import("../lib/iv-history").IvRow;
  type AtmReading = import("../lib/iv-history").AtmReading;
  const row = (symbol: string, date: string, iv: number, o: Partial<IvRow> = {}): IvRow => ({ symbol, date, kind: "atm-iv", iv, expiry: "2026-12-29", atmStrike: 100, spot: 101, ...o });

  console.log("the table");
  assert.equal(await prisma.ivDay.count(), 0, "start from an empty IvDay table");
  ok("the migration made the table, and it is empty");
  const cols = await prisma.$queryRawUnsafe<{ column_name: string; data_type: string; is_nullable: string }[]>(`SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'IvDay' ORDER BY ordinal_position`);
  assert.deepEqual(cols.map((c) => `${c.column_name}:${c.data_type}:${c.is_nullable}`), ["symbol:text:NO", "date:text:NO", "kind:text:NO", "iv:double precision:NO", "expiry:text:YES", "atmStrike:double precision:YES", "spot:double precision:YES", "fetchedAt:timestamp without time zone:NO"]);
  ok("its columns are the ones in the schema");
  await assert.rejects(() => prisma.$executeRawUnsafe(`INSERT INTO "IvDay" ("symbol","date","kind","iv") VALUES ('X','2026-12-03','atm-iv',1), ('X','2026-12-03','atm-iv',2)`), /23505|already exists|unique|duplicate/i); // Postgres' unique violation
  assert.equal(await prisma.ivDay.count(), 0, "the failed insert left nothing");
  ok("the primary key (symbol, date) refuses a duplicate on its own");

  console.log("saving the same symbol and day twice");
  const t1 = new Date("2026-12-03T14:00:00Z");
  const t2 = new Date("2026-12-03T15:30:00Z");
  await store.save([row("NIFTY", "2026-12-03", 14.4), row("TCS", "2026-12-03", 29.4)], t1);
  assert.equal(await prisma.ivDay.count(), 2);
  await store.save([row("NIFTY", "2026-12-03", 15.1, { expiry: "2026-12-08", atmStrike: 25700, spot: 25701 })], t2);
  assert.equal(await prisma.ivDay.count(), 2, "a second save for the same day updates; it does not add a row");
  const n = await prisma.ivDay.findUniqueOrThrow({ where: { symbol_date: { symbol: "NIFTY", date: "2026-12-03" } } });
  assert.equal(n.iv, 15.1);
  assert.equal(n.expiry, "2026-12-08");
  assert.equal(n.atmStrike, 25700);
  assert.equal(n.spot, 25701);
  assert.equal(n.fetchedAt.toISOString(), t2.toISOString());
  const t = await prisma.ivDay.findUniqueOrThrow({ where: { symbol_date: { symbol: "TCS", date: "2026-12-03" } } });
  assert.equal(t.iv, 29.4);
  assert.equal(t.fetchedAt.toISOString(), t1.toISOString());
  ok("the same (symbol, date) again: one row, the new figures, the new fetch time; another symbol's row is untouched");
  await store.save([row("NIFTY", "2026-12-04", 16), row("TCS", "2026-12-04", 30)], t2);
  assert.equal(await prisma.ivDay.count(), 4);
  ok("another day, or another symbol, is a new row");
  const dup = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM (SELECT "symbol","date" FROM "IvDay" GROUP BY 1,2 HAVING count(*) > 1) d`);
  assert.equal(Number(dup[0].n), 0);
  ok("no (symbol, date) is in the table twice");

  console.log("the daily ingest, run twice for one session");
  await prisma.ivDay.deleteMany({});
  const OPT = "2026-12-03T15:39:58+05:30";
  const reading: AtmReading = { expiry: "2026-12-29", atmStrike: 100, spot: 100.5, callIv: 20, putIv: 22, underlyingTrade: "2026-12-03T16:00:00+05:30", callTrade: OPT, putTrade: OPT };
  const source = {
    sessionClock: async () => "2026-12-03T16:00:00+05:30",
    vix: async () => ({ value: 15.31, trade: "2026-12-03T16:00:00+05:30" }),
    atm: async (symbol: string): Promise<AtmReading | null> => (symbol === "APLAPOLLO" ? { ...reading, putTrade: "2026-12-02T15:39:58+05:30" } : reading),
  };
  const log = () => {};
  const first = await ingestIv({ source, store, now: new Date("2026-12-03T14:00:00Z"), log });
  const all = 1 + INDEX_UNDERLYINGS.length + STOCKS.length;
  assert.deepEqual(first.status === "stored" && [first.stored, first.skipped.map((s) => s.symbol)], [all - 1, ["APLAPOLLO"]]);
  assert.equal(await prisma.ivDay.count(), all - 1);
  const vix = await prisma.ivDay.findUniqueOrThrow({ where: { symbol_date: { symbol: VIX_SYMBOL, date: "2026-12-03" } } });
  assert.deepEqual([vix.kind, vix.iv, vix.expiry, vix.atmStrike, vix.spot], ["vix", 15.31, null, null, null]);
  const rel = await prisma.ivDay.findUniqueOrThrow({ where: { symbol_date: { symbol: "RELIANCE", date: "2026-12-03" } } });
  assert.deepEqual([rel.kind, rel.iv, rel.expiry, rel.atmStrike, rel.spot], ["atm-iv", 21, "2026-12-29", 100, 100.5]);
  ok("the first run stores the VIX, the indices and the stocks that traded, and skips the one that did not");
  assert.equal(await prisma.ivDay.count({ where: { symbol: "APLAPOLLO" } }), 0);
  ok("nothing is stored for the stock that did not trade that session");
  // the second run of the day (the cron runs twice): the feed would now answer differently, so any symbol read again would show as a changed figure
  const asked: string[] = [];
  const changed = async (symbol: string): Promise<AtmReading | null> => {
    asked.push(symbol);
    return symbol === "APLAPOLLO" ? { ...reading, putTrade: "2026-12-02T15:39:58+05:30" } : { ...reading, callIv: 30, putIv: 30 };
  };
  const second = await ingestIv({ source: { ...source, atm: changed }, store, now: new Date("2026-12-03T15:30:00Z"), log });
  assert.equal(second.status, "nothing-stored");
  assert.deepEqual(asked, ["APLAPOLLO"], "only the symbol still missing is read");
  assert.equal(await prisma.ivDay.count(), all - 1, "the second run added no rows");
  const rel2 = await prisma.ivDay.findUniqueOrThrow({ where: { symbol_date: { symbol: "RELIANCE", date: "2026-12-03" } } });
  assert.equal(rel2.iv, 21, "and changed none: what was stored is not fetched again");
  ok("the second run of the day reads only what is missing, adds no row and changes none");
  const third = await ingestIv({ source: { ...source, atm: async () => ({ ...reading, callIv: 30, putIv: 30 }) }, store, now: new Date("2026-12-03T15:45:00Z"), log });
  assert.deepEqual(third.status === "stored" && third.stored, 1);
  assert.equal(await prisma.ivDay.count(), all);
  assert.equal((await prisma.ivDay.findUniqueOrThrow({ where: { symbol_date: { symbol: "APLAPOLLO", date: "2026-12-03" } } })).iv, 30);
  assert.equal((await prisma.ivDay.findUniqueOrThrow({ where: { symbol_date: { symbol: "RELIANCE", date: "2026-12-03" } } })).iv, 21);
  ok("the stock that was missing is stored once the feed has it, and the rest are as they were");
  const fourth = await ingestIv({ source, store, now: new Date("2026-12-03T16:00:00Z"), log });
  assert.equal(fourth.status, "already-stored");
  assert.equal(await prisma.ivDay.count(), all);
  ok("with every symbol stored, a later run finds nothing to do");

  console.log("the rank helper on stored rows");
  await prisma.ivDay.deleteMany({});
  const date = (i: number) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
  await store.save(Array.from({ length: 19 }, (_, i) => row("NIFTY", date(i), 10 + i, { expiry: "2026-12-29" })), t1);
  assert.deepEqual(await ivStatsFor(store, "NIFTY"), { status: "not-enough-data", days: 19, needed: 20 });
  await store.save([row("NIFTY", date(19), 20, { expiry: "2026-12-29" })], t1);
  const s = await ivStatsFor(store, "NIFTY");
  assert.equal(s.status, "ok");
  if (s.status === "ok") {
    assert.equal(s.days, 20);
    assert.ok(Math.abs(s.rank - (10 / 18) * 100) < 1e-9);
    assert.ok(Math.abs(s.percentile - (10 / 19) * 100) < 1e-9);
  }
  ok("19 stored days are not enough; the 20th gives the rank (55.56) and the percentile (52.63) worked out by hand");
  await store.save([row("NIFTY", date(19), 21, { expiry: "2026-12-29" })], t2);
  assert.equal(await prisma.ivDay.count({ where: { symbol: "NIFTY" } }), 20);
  ok("saving the 20th day again leaves 20 days, not 21");

  await prisma.ivDay.deleteMany({});
  await prisma.$disconnect();
  console.log(`\n${passed} checks passed against a real Postgres`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
