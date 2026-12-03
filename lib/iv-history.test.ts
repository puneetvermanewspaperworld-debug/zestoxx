import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { INDEX_UNDERLYINGS, STOCKS, VIX_SYMBOL, atmRow, ingestIv, istDateOf, istMinutesOf, type AtmReading, type IvIngestDeps, type IvRow, type IvSource, type IvStore } from "./iv-history";
import { makeIvStore, type IvDb } from "./iv-store";
import { ivStatsFor } from "./iv-rank";

/* ---------------------------------------------------------------- test doubles --- */

/** Keyed by (symbol, date), as the table is, so saving a day twice replaces rather than duplicates. */
class MemoryStore implements IvStore {
  rows = new Map<string, IvRow>();
  saves = 0;
  async storedSymbols(date: string) {
    return new Set([...this.rows.values()].filter((r) => r.date === date).map((r) => r.symbol));
  }
  async save(rows: IvRow[]) {
    this.saves++;
    for (const r of rows) this.rows.set(`${r.symbol}|${r.date}`, { ...r });
  }
}

// the session: Thu 3 Dec 2026. The Nifty last traded at 16:00 IST; the ATM options at 15:39
const SESSION = "2026-12-03";
const NIFTY_LAST = "2026-12-03T16:00:00+05:30";
const OPT_LAST = "2026-12-03T15:39:58+05:30";
const YESTERDAY = "2026-12-02T15:39:58+05:30";
const read = (o: Partial<AtmReading> = {}): AtmReading => ({ expiry: "2026-12-08", atmStrike: 25650, spot: 25648.5, callIv: 14.92, putIv: 13.89, underlyingTrade: NIFTY_LAST, callTrade: OPT_LAST, putTrade: OPT_LAST, ...o });

interface Script {
  clock?: string | null;
  vix?: { value: number; trade: string | null } | null | Error;
  atm?: Record<string, AtmReading | null | Error>;
}
/** every symbol the ingest wants: the VIX, the indices and the fixed stocks */
const ALL = 1 + INDEX_UNDERLYINGS.length + STOCKS.length;
function source(s: Script = {}) {
  const asked: string[] = [];
  const src: IvSource = {
    async sessionClock() {
      return s.clock === undefined ? NIFTY_LAST : s.clock;
    },
    async vix() {
      const v = s.vix === undefined ? { value: 15.31, trade: NIFTY_LAST } : s.vix;
      if (v instanceof Error) throw v;
      return v;
    },
    async atm(symbol) {
      asked.push(symbol);
      const r = s.atm && symbol in s.atm ? s.atm[symbol] : read();
      if (r instanceof Error) throw r;
      return r;
    },
  };
  return { src, asked };
}
function deps(store: IvStore, src: IvSource | null, now = "2026-12-03T19:30:00+05:30") {
  const logs: { level: string; message: string }[] = [];
  const d: IvIngestDeps = { source: src, store, now: new Date(now), log: (level, message) => void logs.push({ level, message }) };
  return { d, logs };
}

/* ------------------------------------------------------------------- dates --- */

describe("the IST day and minute of an instant", () => {
  it("the day is the IST day, not the UTC one", () => {
    assert.equal(istDateOf("2026-12-03T16:00:00+05:30"), "2026-12-03");
    assert.equal(istDateOf("2026-12-03T22:30:00Z"), "2026-12-04"); // 04:00 IST the next morning
    assert.equal(istDateOf("1796293800000"), null); // an epoch string is not a date: the feed's epoch is turned into an ISO time before this
    assert.equal(istDateOf(null), null);
    assert.equal(istDateOf("nonsense"), null);
  });
  it("the minute is minutes past IST midnight", () => {
    assert.equal(istMinutesOf("2026-12-03T15:29:00+05:30"), 15 * 60 + 29);
    assert.equal(istMinutesOf("2026-12-03T10:00:00Z"), 15 * 60 + 30);
    assert.equal(istMinutesOf(undefined), null);
  });
});

describe("the fixed list of stocks", () => {
  it("is the 20 most traded F&O stocks of the session of 3 December 2026, most traded first, each once", () => {
    assert.equal(STOCKS.length, 20);
    assert.equal(new Set(STOCKS).size, 20);
    assert.deepEqual(STOCKS.slice(0, 5), ["RELIANCE", "ICICIBANK", "HDFCBANK", "BSE", "BHARTIARTL"]);
    assert.equal(STOCKS[19], "APLAPOLLO");
  });
  it("holds stocks only: no index, no VIX, nothing that is not a plain NSE trading symbol", () => {
    for (const s of STOCKS) {
      assert.match(s, /^[A-Z0-9&-]{1,20}$/);
      assert.ok(!(INDEX_UNDERLYINGS as readonly string[]).includes(s) && (s as string) !== VIX_SYMBOL, s);
    }
  });
  it("is what the ingest reads every day: the VIX, the five indices and these 20, and nothing else", async () => {
    const store = new MemoryStore();
    const { src, asked } = source();
    await ingestIv(deps(store, src).d);
    assert.deepEqual([...asked].sort(), [...INDEX_UNDERLYINGS, ...STOCKS].sort());
    assert.equal(store.rows.size, ALL);
  });
});

/* ---------------------------------------------------------------- one reading --- */

describe("one underlying's reading", () => {
  it("the IV is the mean of the call's and the put's, and the row says which expiry, strike and price it was read at", () => {
    const r = atmRow("NIFTY", SESSION, read());
    assert.ok("row" in r);
    if (!("row" in r)) return;
    assert.ok(Math.abs(r.row.iv - 14.405) < 1e-9);
    assert.deepEqual({ ...r.row, iv: 0 }, { symbol: "NIFTY", date: SESSION, kind: "atm-iv", iv: 0, expiry: "2026-12-08", atmStrike: 25650, spot: 25648.5 });
  });
  it("no IV on either leg: skipped, not half a reading", () => {
    assert.deepEqual(atmRow("X", SESSION, read({ callIv: 0 })), { skip: "no IV on the call or the put at the money" });
    assert.deepEqual(atmRow("X", SESSION, read({ putIv: 0 })), { skip: "no IV on the call or the put at the money" });
  });
  it("a leg or the underlying that did not trade in the session is skipped: its IV is from an older price", () => {
    assert.match((atmRow("X", SESSION, read({ putTrade: YESTERDAY })) as { skip: string }).skip, /the put last traded on 2026-12-02, not 2026-12-03/);
    assert.match((atmRow("X", SESSION, read({ callTrade: YESTERDAY })) as { skip: string }).skip, /the call last traded on 2026-12-02/);
    assert.match((atmRow("X", SESSION, read({ underlyingTrade: YESTERDAY })) as { skip: string }).skip, /the underlying last traded on 2026-12-02/);
  });
  it("no last trade time at all is skipped too", () => {
    assert.match((atmRow("X", SESSION, read({ callTrade: null })) as { skip: string }).skip, /no last trade time for the call/);
  });
  it("an implausible IV is skipped", () => {
    assert.match((atmRow("X", SESSION, read({ callIv: 900, putIv: 900 })) as { skip: string }).skip, /implausible/);
    assert.match((atmRow("X", SESSION, read({ callIv: 0.01, putIv: 0.01 })) as { skip: string }).skip, /implausible/);
  });
  it("a spot of 0 is stored as no spot, not as 0", () => {
    const r = atmRow("X", SESSION, read({ spot: 0 }));
    assert.ok("row" in r && r.row.spot === null);
  });
});

/* ------------------------------------------------------------------- storing --- */

describe("storing the day", () => {
  it("stores the VIX close, each index and the most traded stocks, under the session's date", async () => {
    const store = new MemoryStore();
    const { src } = source();
    const { d } = deps(store, src);
    const out = await ingestIv(d);
    assert.deepEqual(out, { status: "stored", date: SESSION, stored: ALL, skipped: [] });
    const symbols = [...store.rows.values()].map((r) => r.symbol).sort();
    assert.deepEqual(symbols, [VIX_SYMBOL, ...INDEX_UNDERLYINGS, ...STOCKS].sort());
    assert.deepEqual(store.rows.get(`${VIX_SYMBOL}|${SESSION}`), { symbol: VIX_SYMBOL, date: SESSION, kind: "vix", iv: 15.31, expiry: null, atmStrike: null, spot: null });
    assert.equal(store.rows.get(`NIFTY|${SESSION}`)!.kind, "atm-iv");
    assert.equal(store.rows.get(`NIFTY|${SESSION}`)!.expiry, "2026-12-08");
  });

  it("the date is the day the feed says the market traded on, never the day of the run: a run on the Saturday stores Thursday's figures under Thursday", async () => {
    const store = new MemoryStore();
    const { d } = deps(store, source().src, "2026-12-05T19:30:00+05:30");
    const out = await ingestIv(d);
    assert.equal(out.status, "stored");
    assert.ok([...store.rows.values()].every((r) => r.date === SESSION));
    assert.ok(![...store.rows.values()].some((r) => r.date === "2026-12-05"));
  });

  it("a holiday run, with Thursday already stored, stores nothing and fetches nothing from the chains", async () => {
    const store = new MemoryStore();
    await ingestIv(deps(store, source().src).d); // Thursday's own run
    const before = store.rows.size;
    const { src, asked } = source(); // Friday is a holiday: the feed still says Thursday
    const { d } = deps(store, src, "2026-12-04T19:30:00+05:30");
    assert.deepEqual(await ingestIv(d), { status: "already-stored", date: SESSION });
    assert.equal(store.rows.size, before);
    assert.deepEqual(asked, []);
  });

  it("the second run of the day only reads what the first did not store", async () => {
    const store = new MemoryStore();
    const first = source({ atm: { BANKNIFTY: new Error("timeout"), ICICIBANK: null } });
    const o1 = await ingestIv(deps(store, first.src).d);
    assert.equal(o1.status, "stored");
    assert.deepEqual(o1.status === "stored" && o1.skipped.map((s) => s.symbol).sort(), ["BANKNIFTY", "ICICIBANK"]);
    const second = source();
    const o2 = await ingestIv(deps(store, second.src, "2026-12-03T21:00:00+05:30").d);
    assert.equal(o2.status, "stored");
    assert.deepEqual(second.asked.sort(), ["BANKNIFTY", "ICICIBANK"]); // not Nifty, not the VIX, not RELIANCE again
    assert.equal(store.rows.size, ALL);
    assert.deepEqual(await ingestIv(deps(store, source().src, "2026-12-03T21:05:00+05:30").d), { status: "already-stored", date: SESSION });
  });

  it("the upsert: storing the same symbol and day again replaces the figure, it does not add a row", async () => {
    const store = new MemoryStore();
    await ingestIv(deps(store, source().src).d);
    const n = store.rows.size;
    await store.save([{ symbol: "NIFTY", date: SESSION, kind: "atm-iv", iv: 99, expiry: "2026-12-08", atmStrike: 25650, spot: 1 }]);
    assert.equal(store.rows.size, n);
    assert.equal(store.rows.get(`NIFTY|${SESSION}`)!.iv, 99);
  });
});

/* ----------------------------------------------------- a missing day, a missing figure --- */

describe("a day or a figure that is missing is skipped, and nothing is invented or carried forward", () => {
  const nothing = async (src: IvSource | null, now?: string) => {
    const store = new MemoryStore();
    const { d, logs } = deps(store, src, now);
    return { out: await ingestIv(d), store, logs };
  };

  it("no feed token: nothing stored", async () => {
    const { out, store } = await nothing(null);
    assert.deepEqual(out, { status: "no-token" });
    assert.equal(store.rows.size, 0);
  });
  it("the feed has no session time: nothing stored", async () => {
    for (const clock of [null, "nonsense"]) {
      const { out, store } = await nothing(source({ clock }).src);
      assert.deepEqual(out, { status: "no-session-data" });
      assert.equal(store.rows.size, 0);
    }
  });
  it("a session time in the future (a wrong clock) is not trusted", async () => {
    const { out, store } = await nothing(source({ clock: "2026-12-09T16:00:00+05:30" }).src);
    assert.deepEqual(out, { status: "no-session-data" });
    assert.equal(store.rows.size, 0);
  });
  it("the session is not over (the Nifty last traded at 14:10): nothing stored, so an intraday value is never a close", async () => {
    const { out, store } = await nothing(source({ clock: "2026-12-03T14:10:00+05:30" }).src, "2026-12-03T14:12:00+05:30");
    assert.deepEqual(out, { status: "session-open", lastTrade: "2026-12-03T14:10:00+05:30" });
    assert.equal(store.rows.size, 0);
  });
  it("the session is over from 15:29", async () => {
    const { out } = await nothing(source({ clock: "2026-12-03T15:29:00+05:30" }).src);
    assert.equal(out.status, "stored");
  });
  it("a symbol that did not trade in the session is skipped while the others are stored: the day before's IV is not carried forward", async () => {
    const { out, store } = await nothing(source({ atm: { APLAPOLLO: read({ putTrade: YESTERDAY }) } }).src);
    assert.equal(out.status, "stored");
    assert.deepEqual(out.status === "stored" && out.skipped, [{ symbol: "APLAPOLLO", reason: "the put last traded on 2026-12-02, not 2026-12-03" }]);
    assert.ok(!store.rows.has(`APLAPOLLO|${SESSION}`));
    assert.ok(!store.rows.has("APLAPOLLO|2026-12-02")); // and not under the day it did trade on either: that day has its own run
    assert.ok(store.rows.has(`RELIANCE|${SESSION}`));
  });
  it("India VIX: no value, no time, or another day's time is skipped", async () => {
    for (const vix of [null, { value: 0, trade: NIFTY_LAST }, { value: 15.3, trade: null }, { value: 15.3, trade: YESTERDAY }, new Error("down")]) {
      const { out, store } = await nothing(source({ vix }).src);
      assert.equal(out.status, "stored");
      assert.ok(!store.rows.has(`${VIX_SYMBOL}|${SESSION}`), JSON.stringify(vix));
      assert.equal(out.status === "stored" && out.skipped.some((s) => s.symbol === VIX_SYMBOL), true);
      assert.equal(store.rows.size, ALL - 1);
    }
  });
  it("a chain that is missing, or a feed that fails for one underlying, skips that one only", async () => {
    const { out, store } = await nothing(source({ atm: { FINNIFTY: null, SENSEX: new Error("429") } }).src);
    assert.deepEqual(out.status === "stored" && out.skipped.map((s) => [s.symbol, s.reason]), [["FINNIFTY", "no option chain"], ["SENSEX", "the feed failed: 429"]]);
    assert.equal(store.rows.size, ALL - 2);
  });
  it("a stock that has no option chain any more (it left the exchange's F&O list) is skipped, and the others are stored", async () => {
    const { out, store } = await nothing(source({ atm: { KAYNES: null } }).src);
    assert.deepEqual(out.status === "stored" && out.skipped, [{ symbol: "KAYNES", reason: "no option chain" }]);
    assert.equal(store.rows.size, ALL - 1);
  });
  it("a stock that did not trade in the session is skipped for that day and stored again the next day it trades", async () => {
    const store = new MemoryStore();
    await ingestIv(deps(store, source({ atm: { IDEA: read({ callTrade: YESTERDAY }) } }).src).d);
    assert.ok(!store.rows.has(`IDEA|${SESSION}`));
    const next = "2026-12-04T15:39:58+05:30";
    const nextDay = source({ clock: "2026-12-04T16:00:00+05:30", vix: { value: 15, trade: "2026-12-04T16:00:00+05:30" }, atm: Object.fromEntries([...INDEX_UNDERLYINGS, ...STOCKS].map((sym) => [sym, read({ underlyingTrade: "2026-12-04T16:00:00+05:30", callTrade: next, putTrade: next })])) });
    await ingestIv(deps(store, nextDay.src, "2026-12-04T19:30:00+05:30").d);
    assert.ok(store.rows.has("IDEA|2026-12-04"));
    assert.ok(!store.rows.has(`IDEA|${SESSION}`)); // the missed day stays missing: nothing was carried forward into it
  });
  it("every figure missing: nothing is stored, and the store is not even written to", async () => {
    const all = Object.fromEntries([...INDEX_UNDERLYINGS, ...STOCKS].map((s) => [s, null]));
    const { out, store } = await nothing(source({ vix: null, atm: all }).src);
    assert.equal(out.status, "nothing-stored");
    assert.equal(store.rows.size, 0);
    assert.equal(store.saves, 0);
  });
  it("a store that fails is reported as failed, not thrown at the cron", async () => {
    const bad: IvStore = { async storedSymbols() { throw new Error("db down"); }, async save() {} };
    const { d } = deps(bad, source().src);
    assert.deepEqual(await ingestIv(d), { status: "failed", reason: "db down" });
  });
});

/* ------------------------------------------------------------- the Prisma store --- */

/** An in-memory stand-in for the one table, with the primary key (symbol, date) the way Postgres enforces it. */
function fakeDb() {
  const table = new Map<string, Record<string, unknown>>();
  let creates = 0;
  let updates = 0;
  const db: IvDb = {
    ivDay: {
      async findMany({ where, orderBy, take }) {
        let rows = [...table.values()].filter((r) => Object.entries(where).every(([k, v]) => r[k] === v));
        if (orderBy) rows = rows.sort((a, b) => ((a.date as string) < (b.date as string) ? -1 : 1) * (orderBy.date === "desc" ? -1 : 1));
        return take ? rows.slice(0, take) : rows;
      },
      async upsert({ where, create, update }) {
        const key = `${where.symbol_date.symbol}|${where.symbol_date.date}`;
        const have = table.get(key);
        if (have) {
          updates++;
          Object.assign(have, update);
        } else {
          creates++;
          table.set(key, { ...create });
        }
        return table.get(key);
      },
    },
    $transaction: async (ops) => Promise.all(ops),
  };
  return { db, table, count: () => ({ creates, updates }) };
}
const row = (symbol: string, date: string, iv: number, o: Partial<IvRow> = {}): IvRow => ({ symbol, date, kind: "atm-iv", iv, expiry: "2026-12-29", atmStrike: 100, spot: 101, ...o });

describe("the store", () => {
  it("saves by upsert on (symbol, date): the second save of a day updates its row, and another day or symbol is a new row", async () => {
    const f = fakeDb();
    const store = makeIvStore(f.db);
    await store.save([row("NIFTY", "2026-12-03", 14), row("TCS", "2026-12-03", 20)], new Date("2026-12-03T14:00:00Z"));
    await store.save([row("NIFTY", "2026-12-03", 15), row("NIFTY", "2026-12-04", 16)], new Date("2026-12-03T15:30:00Z"));
    assert.equal(f.table.size, 3);
    assert.deepEqual(f.count(), { creates: 3, updates: 1 });
    assert.equal(f.table.get("NIFTY|2026-12-03")!.iv, 15);
    assert.equal((f.table.get("NIFTY|2026-12-03")!.fetchedAt as Date).toISOString(), "2026-12-03T15:30:00.000Z");
    assert.equal(f.table.get("TCS|2026-12-03")!.iv, 20); // untouched
  });
  it("says which symbols are stored for a day", async () => {
    const f = fakeDb();
    const store = makeIvStore(f.db);
    await store.save([row("NIFTY", "2026-12-03", 14), row("TCS", "2026-12-04", 20)], new Date());
    assert.deepEqual([...(await store.storedSymbols("2026-12-03"))], ["NIFTY"]);
    assert.equal((await store.storedSymbols("2026-12-05")).size, 0);
  });
  it("gives a symbol's history newest first, with the expiry, and the rank helper can read it: 19 stored days is not enough, 20 is", async () => {
    const f = fakeDb();
    const store = makeIvStore(f.db);
    const date = (i: number) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
    await store.save(Array.from({ length: 19 }, (_, i) => row("NIFTY", date(i), 10 + i)), new Date());
    await store.save([row("TCS", "2026-10-01", 30)], new Date());
    assert.deepEqual((await store.history("NIFTY", 3)).map((p) => p.date), [date(18), date(17), date(16)]);
    assert.equal((await store.history("NIFTY", 3))[0].expiry, "2026-12-29");
    assert.deepEqual(await ivStatsFor(store, "NIFTY"), { status: "not-enough-data", days: 19, needed: 20 });
    await store.save([row("NIFTY", date(19), 20)], new Date());
    const s = await ivStatsFor(store, "NIFTY");
    assert.equal(s.status, "ok");
    assert.equal((await ivStatsFor(store, "TCS")).status, "not-enough-data"); // TCS has one day, and NIFTY's days are not its days
  });
});

/* ------------------------------------------------------------------ the cron --- */

describe("the cron", () => {
  it("runs inside the existing daily handler: vercel.json still has its two daily entries and nothing new", async () => {
    const fs = await import("node:fs");
    const v = JSON.parse(fs.readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
    assert.deepEqual(v.crons, [{ path: "/api/cron/daily", schedule: "0 14 * * 1-5" }, { path: "/api/cron/daily", schedule: "30 15 * * 1-5" }]);
    const route = fs.readFileSync("app/api/cron/daily/route.ts", "utf8");
    assert.match(route, /ingestIv\(\{ source: upstoxIvSource\(\), store: prismaIvStore/);
    assert.match(route, /ivHistory:/);
    assert.match(route, /crashed\(d, "iv-history"\)/); // a crash in it fails the run, and never stops the other ingests
  });
});
