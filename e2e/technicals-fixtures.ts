import type { Page } from "@playwright/test";

/**
 * Technicals, on a mocked candle feed. The daily candles below are built by hand so that every number the page shows can be checked:
 *   bars 0..229   alternate between closes of 999 and 1001 (so no bar can close beyond the 20 before it)
 *   bar 230       closes at 1030 on three times the volume: a breakout above the 20-bar high (1,002.50)
 *   bar 231       comes back to 1,003 and closes at 1,012: a possible retest that held
 *   bars 232..258 wander between about 1,011 and 1,019
 *   bar 259       yesterday: high 1,024, low 1,009, close 1,018 (the pivot levels come from it)
 *   bar 260       today, still forming at 13:50 IST: it trades at 1,040, above the highest high of the closed bars. Not a close, so not a breakout.
 */
export const dayMs = (d: string) => Date.parse(`${d}T00:00:00+05:30`);
export const weekdaysUpTo = (end: string, n: number): string[] => {
  const out: string[] = [];
  let t = dayMs(end);
  while (out.length < n) {
    const d = new Date(t + 19_800_000);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.unshift(d.toISOString().slice(0, 10));
    t -= 86_400_000;
  }
  return out;
};
export type Row = number[];
export const mk = (t: number, o: number, c: number, v: number, h?: number, l?: number): Row => [t, o, h ?? Math.max(o, c) + 1.5, l ?? Math.min(o, c) - 1.5, c, v];

export function dailyScenario(end: string, volume = true): Row[] {
  const days = weekdaysUpTo(end, 261);
  const rows: Row[] = [];
  let prev = 1000;
  days.forEach((d, i) => {
    const t = dayMs(d);
    const v = volume ? 1000 : 0;
    let r: Row;
    if (i < 230) {
      const c = i % 2 ? 1001 : 999;
      r = mk(t, prev, c, v);
    } else if (i === 230) r = mk(t, 1001, 1030, volume ? 3000 : 0, 1031, 1000);
    else if (i === 231) r = mk(t, 1030, 1012, volume ? 900 : 0, 1031, 1003);
    else if (i < 259) r = mk(t, prev, Math.round((1015 + 4 * Math.sin(i)) * 100) / 100, v);
    else if (i === 259) r = mk(t, 1013, 1018, v, 1024, 1009);
    else r = mk(t, 1018, 1040, volume ? 2000 : 0, 1041, 1017);
    prev = r[4];
    rows.push(r);
  });
  return rows;
}

/** Bars of `sec` seconds for the last `days` weekdays up to `end`, 09:15 to 15:30 IST, stopping at `lastMin` minutes after midnight on the last day */
export function intradayScenario(sec: number, days: number, end: string, lastMin: number): Row[] {
  const rows: Row[] = [];
  let k = 0;
  weekdaysUpTo(end, days).forEach((d, di, all) => {
    const stop = di === all.length - 1 ? lastMin : 15 * 60 + 30;
    for (let m = 9 * 60 + 15; m < stop; m += sec / 60) {
      const c = 1000 + Math.sin(k / 9) * 6 + k * 0.01;
      rows.push([dayMs(d) + m * 60_000, c - 0.2, c + 0.8, c - 0.8, c, 500 + (k % 30) * 10]);
      k++;
    }
  });
  return rows;
}

export async function candlesFor(page: Page, answer: (symbol: string, interval: string, range: string) => Row[], seen?: string[]) {
  await page.route("**/api/candles**", (r) => {
    const u = new URL(r.request().url());
    seen?.push(u.search);
    return r.fulfill({ json: { source: "live", symbol: u.searchParams.get("symbol"), bars: answer(u.searchParams.get("symbol") ?? "", u.searchParams.get("interval") ?? "1D", u.searchParams.get("range") ?? "1Y") } });
  });
}

/**
 * Like dailyScenario, with two things to fold and hide: one breakout on bar 150 (about five months before the end: older than three months), and a rise
 * of 10 a day on bars 230..239, each of which closes above the 20 bars before it (ten breakouts on adjacent days: one run). Bars 240..259 stay near 1,100.
 */
export function runScenario(end: string): Row[] {
  const days = weekdaysUpTo(end, 261);
  const rows: Row[] = [];
  let prev = 1000;
  days.forEach((d, i) => {
    const t = dayMs(d);
    let r: Row;
    if (i === 150) r = mk(t, prev, 1030, 3000, 1031, 1000);
    else if (i < 230) r = mk(t, prev, i % 2 ? 1001 : 999, 1000);
    else if (i < 240) r = mk(t, prev, 1000 + 10 * (i - 229), 2000);
    else if (i < 260) r = mk(t, prev, i % 2 ? 1101 : 1099, 1000);
    else r = mk(t, 1100, 1100, 1000, 1101, 1099);
    prev = r[4];
    rows.push(r);
  });
  return rows;
}
