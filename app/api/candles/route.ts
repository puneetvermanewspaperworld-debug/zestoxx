import { NextResponse } from "next/server";
import { CONTRACT_RANGES, MAX_REQUESTS, VALID_INTERVALS, intervalInfo, isIntervalId, isRangeId, istDate, parseUpstoxRows, planRequests, rangeInfo, rangeWindow, toChartSeconds, trimToSessions, type BarRow } from "@/lib/chart/intervals";
import { fetchChartToday, fetchChartWindow, upstoxToken } from "@/lib/upstox";
import { equityKey } from "@/lib/upstox-quotes";
import { isContractKey } from "@/lib/chart/contract";
import { clientIp } from "@/lib/guest";
import { INTRADAY_FINAL_AFTER_MIN, dailyMaxAge, finalAt, rowDate, sessionBarDue } from "@/lib/chart/sessionBar";
import { makeLimiter } from "@/lib/rateLimit";

/**
 * Candles for the Trade page chart, on demand: one symbol, one interval, one range.
 *
 * GET /api/candles?symbol=RELIANCE&interval=15m&range=5D   (any NSE equity or ETF on Upstox's instrument list, not only the symbols the app charts)
 * GET /api/candles?symbol=RELIANCE&interval=15m&range=5D  ->  { source: "live", bars: [[epochMs, o, h, l, c, volume], ...] }   oldest first
 * GET /api/candles?symbol=NSE_FO|58620&interval=5m&range=1D  an option contract, by its instrument key (from the option chain): the same candles, a range of up to
 *   three months, and each bar carries the contract's open interest as a seventh number. A contract's candles start the day it was listed.
 *
 * The endpoint behind it accepts a limited span per request (a month for 1, 5 and 15 minute bars, a quarter for 30 minute and hourly, ten
 * years for daily), so a range is cut into windows (lib/chart/intervals.ts planRequests) and the windows are joined. For an intraday interval
 * today's candles so far are added. Only pairings that have real data are accepted. Answers are cached: briefly while a session may be in
 * progress, longer for history. Without a token, or when the feed fails, the answer is { source: "unavailable" }: nothing is made up.
 */
export const dynamic = "force-dynamic";

/** At most this many candle requests a minute from one address (the chart, and the next-visit check of GTT orders, share it): the feed behind it has its own limits. */
export const CANDLES_PER_MINUTE = 90;
const limiter = makeLimiter(CANDLES_PER_MINUTE, 60_000);
const LOCAL = new Set(["unknown", "127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * The daily bar of a session that has just ended, asked for once for each symbol and session: the history endpoint carries a day's bar only some while after the
 * close, so until then the last daily bar would be the day before's. It is the one extra request (the feed's "today" endpoint, one day-sized candle), made when a
 * daily answer is built after the bar is due and the history does not have it; the answer is kept, whether or not it came, so that nothing asks again.
 */
const sessionBars = new Map<string, Promise<unknown[]>>();
function sessionBarOnce(token: string, key: string, date: string): Promise<unknown[]> {
  const id = `${key}|${date}`;
  const had = sessionBars.get(id);
  if (had) return had;
  for (const k of sessionBars.keys()) if (!k.endsWith(`|${date}`)) sessionBars.delete(k);
  const p = fetchChartToday(token, key, "days", 1).then(
    (rows) => rows.filter((r) => rowDate(r) === date),
    () => [] as unknown[]
  );
  sessionBars.set(id, p);
  return p;
}

const unavailable = (reason: string, status = 200) => NextResponse.json({ source: "unavailable", reason }, { status });

export async function GET(request: Request) {
  const ip = clientIp(request);
  if (!LOCAL.has(ip)) {
    const r = limiter(ip);
    if (!r.ok) return NextResponse.json({ source: "unavailable", reason: "too many requests" }, { status: 429, headers: { "Retry-After": String(r.retryAfterS) } });
  }
  const q = new URL(request.url).searchParams;
  const symbol = q.get("symbol") ?? "";
  const interval = q.get("interval");
  const range = q.get("range");
  if (!isIntervalId(interval) || !isRangeId(range)) return NextResponse.json({ error: "unknown interval or range" }, { status: 400 });
  if (!VALID_INTERVALS[range].includes(interval)) return NextResponse.json({ error: `${interval} is not offered for ${range}` }, { status: 400 });
  const contract = isContractKey(symbol);
  // a contract's candles start the day it was listed: a longer range, or a weekly or monthly bar, has nothing more to show and costs requests
  if (contract && (!CONTRACT_RANGES.includes(range) || interval === "1W" || interval === "1M")) return NextResponse.json({ error: `${interval} over ${range} is not offered for a contract` }, { status: 400 });

  const token = upstoxToken();
  // The app's own symbols have fixed keys; any other NSE equity or ETF is looked up on the exchange's instrument list (cached, refreshed daily).
  let key: string | null;
  try {
    key = contract ? symbol : await equityKey(symbol);
  } catch {
    return unavailable("instrument list", 502);
  }
  if (!key) return NextResponse.json({ error: "unknown symbol" }, { status: 400 });
  if (!token) return unavailable("no token");

  const info = intervalInfo(interval);
  const now = Date.now();
  const today = istDate(now);
  const w = rangeWindow(range, interval, today);
  const windows = planRequests(interval, w.from, w.to);
  if (windows.length === 0 || windows.length > MAX_REQUESTS) return NextResponse.json({ error: "too many requests for this range" }, { status: 400 });

  try {
    const rows: unknown[] = [];
    // three at a time: well inside the feed's rate limits (50 a second, 500 a minute)
    for (let i = 0; i < windows.length; i += 3) {
      const batch = windows.slice(i, i + 3);
      const parts = await Promise.all(batch.map((x) => fetchChartWindow(token, key, info.unit, info.n, x.from, x.to, x.to < today ? 3600 : info.intraday ? 30 : 600)));
      for (const p of parts) rows.push(...p);
    }
    if (info.intraday) {
      try {
        rows.push(...(await fetchChartToday(token, key, info.unit, info.n)));
      } catch {
        // the session in progress is a bonus; the history is what was asked for
      }
    }
    // a daily answer once the session is over: its own bar, if the history does not have it yet
    if (info.unit === "days" && !info.intraday) {
      const due = sessionBarDue(now);
      if (due && !rows.some((r) => rowDate(r) === due)) rows.push(...(await sessionBarOnce(token, key, due)));
    }
    let bars: BarRow[] = parseUpstoxRows(rows, contract);
    const sessions = rangeInfo(range).sessions;
    if (sessions) {
      const keep = trimToSessions(bars.map((b) => ({ t: toChartSeconds(b[0]), b })), sessions);
      bars = keep.map((x) => x.b);
    }
    if (bars.length === 0) return unavailable("no candles");
    // an intraday answer given before the session's last bar is complete is not kept past that moment, and not served stale after it (the page asks again then)
    const finalIntraday = finalAt(today, INTRADAY_FINAL_AFTER_MIN);
    const beforeFinal = info.intraday && finalIntraday !== null && now < finalIntraday && now >= finalIntraday - 31 * 60_000;
    const maxAge = info.intraday ? dailyMaxAge(now, 30, INTRADAY_FINAL_AFTER_MIN, 1) : dailyMaxAge(now);
    return NextResponse.json({ source: "live", symbol, interval, range, bars }, { headers: { "Cache-Control": `public, s-maxage=${maxAge}, stale-while-revalidate=${beforeFinal ? 0 : 60}` } });
  } catch (err) {
    console.error(`[/api/candles] ${symbol} ${interval} ${range} failed:`, err);
    return unavailable("feed error", 502);
  }
}

