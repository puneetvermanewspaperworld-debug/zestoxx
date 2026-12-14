import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { GET } from "../app/api/candles/route";

/**
 * The daily bar of a session that has just ended: asked for once, only when the history does not have it, and never before it is due. The feed is replaced by a
 * stand-in for fetch and the clock is set, so no network and no token are used.
 */
const realFetch = globalThis.fetch;
const realToken = process.env.UPSTOX_ANALYTICS_TOKEN;
let calls: string[] = [];

const row = (iso: string, c: number) => [iso, c - 5, c + 3, c - 7, c, 1000, 0];
const feedOk = (rows: unknown[]) => new Response(JSON.stringify({ status: "success", data: { candles: rows } }), { status: 200 });
const get = (symbol = "RELIANCE") => GET(new Request(`http://localhost/api/candles?symbol=${symbol}&interval=1D&range=1Y`));
const today = (url: string) => url.includes("/intraday/");
const lastClose = async (res: Response) => {
  const j = await res.json();
  return { n: j.bars.length, close: j.bars[j.bars.length - 1][4], t: j.bars[j.bars.length - 1][0] };
};

/** history up to the day before; the day's own bar only from the "today" endpoint, as the feed does until some while after the close */
function feed(opts: { historyHasToday?: boolean; todayFails?: boolean } = {}) {
  globalThis.fetch = (async (url: string) => {
    calls.push(String(url));
    if (today(String(url))) return opts.todayFails ? new Response("{}", { status: 429 }) : feedOk([row("2026-11-11T00:00:00+05:30", 1033.5)]);
    const rows = [row("2026-11-10T00:00:00+05:30", 1018), row("2026-11-09T00:00:00+05:30", 1012)];
    if (opts.historyHasToday) rows.unshift(row("2026-11-11T00:00:00+05:30", 1034));
    return feedOk(rows);
  }) as typeof fetch;
}
const clockAt = (iso: string) => mock.timers.enable({ apis: ["Date"], now: Date.parse(iso) });

beforeEach(() => {
  calls = [];
  process.env.UPSTOX_ANALYTICS_TOKEN = "test-token";
});
afterEach(() => {
  mock.timers.reset();
  globalThis.fetch = realFetch;
  if (realToken === undefined) delete process.env.UPSTOX_ANALYTICS_TOKEN;
  else process.env.UPSTOX_ANALYTICS_TOKEN = realToken;
});

describe("/api/candles, daily bars, around the close", () => {
  it("while the market is open, and in the quarter hour after the close, no request for the day's bar is made", async () => {
    feed();
    for (const at of ["2026-11-11T11:00:00+05:30", "2026-11-11T15:31:00+05:30", "2026-11-11T15:44:00+05:30"]) {
      clockAt(at);
      calls = [];
      const r = await lastClose(await get());
      assert.equal(calls.filter(today).length, 0, at);
      assert.equal(r.close, 1018, `${at}: the last bar is still yesterday's`);
      mock.timers.reset();
    }
  });

  it("once it is due, the day's own bar is added, and asked for once however often the page is read", async () => {
    feed();
    clockAt("2026-11-11T15:50:00+05:30");
    const first = await lastClose(await get("INFY"));
    assert.equal(first.close, 1033.5, "the official close");
    assert.equal(first.n, 3);
    for (let i = 0; i < 4; i++) assert.equal((await lastClose(await get("INFY"))).close, 1033.5);
    assert.equal(calls.filter(today).length, 1, "one request for the day's bar in all");
    assert.ok(calls.filter((c) => today(c) && c.includes("/days/1")).length === 1);
  });

  it("when the history already has the day's bar, nothing more is asked", async () => {
    feed({ historyHasToday: true });
    clockAt("2026-11-11T16:30:00+05:30");
    const r = await lastClose(await get("TCS"));
    assert.equal(r.close, 1034);
    assert.equal(calls.filter(today).length, 0);
  });

  it("if the day's bar cannot be had, the history is still returned and nobody asks again that session", async () => {
    feed({ todayFails: true });
    clockAt("2026-11-11T15:50:00+05:30");
    assert.equal((await lastClose(await get("SBIN"))).close, 1018);
    assert.equal((await lastClose(await get("SBIN"))).close, 1018);
    assert.equal(calls.filter(today).length, 1);
  });

  it("a weekend asks for nothing", async () => {
    feed();
    clockAt("2026-11-14T16:30:00+05:30");
    await get("HDFCBANK");
    assert.equal(calls.filter(today).length, 0);
  });

  it("an answer given before the bar is due is not kept past the moment it is", async () => {
    feed();
    clockAt("2026-11-11T15:40:00+05:30");
    const res = await get("TATAMOTORS");
    assert.match(res.headers.get("cache-control") ?? "", /s-maxage=305,/);
    mock.timers.reset();
    clockAt("2026-11-11T11:00:00+05:30");
    assert.match((await get("TATAMOTORS")).headers.get("cache-control") ?? "", /s-maxage=600,/);
  });
});

describe("/api/candles, intraday bars, around the close", () => {
  const getIntraday = () => GET(new Request("http://localhost/api/candles?symbol=RELIANCE&interval=5m&range=1D"));
  it("an answer given before the last bar is complete is not kept past that moment, nor served stale after it; one given later is kept as usual", async () => {
    globalThis.fetch = (async () => feedOk([row("2026-11-11T15:25:00+05:30", 1033.5)])) as typeof fetch;
    clockAt("2026-11-11T15:31:50+05:30");
    assert.match((await getIntraday()).headers.get("cache-control") ?? "", /s-maxage=10, stale-while-revalidate=0$/);
    mock.timers.reset();
    clockAt("2026-11-11T14:00:00+05:30");
    assert.match((await getIntraday()).headers.get("cache-control") ?? "", /s-maxage=30, stale-while-revalidate=60$/);
    mock.timers.reset();
    clockAt("2026-11-11T15:40:00+05:30");
    assert.match((await getIntraday()).headers.get("cache-control") ?? "", /s-maxage=30, stale-while-revalidate=60$/);
  });
});
