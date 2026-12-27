"use client";

import React, { useEffect, useState } from "react";
import { CalendarDays } from "lucide-react";
import { annotateExpiries, calendarEntries, coverageNote, fmtAway, fmtDay, splitEntries, type CalendarEntry, type ExpiryRow } from "@/lib/expiry-calendar";
import { istParts } from "@/lib/market-calendar";

/**
 * Expiry and holiday calendar. The expiry dates are the exchange's own, read through Upstox (/api/expiry-calendar), never worked out here:
 * an underlying the feed has nothing for says so. Holidays and special sessions are the table the market-hours code uses
 * (lib/market-calendar.ts), for the years it covers. A date is marked "moved" only when it sits on the day before a listed holiday on the
 * series' usual weekday (lib/expiry-calendar.ts).
 */

interface Row {
  id: string;
  name: string;
  kind: "index" | "stock";
  lot: number | null;
  expiries: string[] | null;
}
type Loaded = { state: "loading" } | { state: "done"; today: string; rows: Row[]; failed: boolean };

const THEN = 3; // expiries shown after the next one; the rest are in the fold

function Next({ e, year }: { e: ExpiryRow; year: number }) {
  return (
    <div data-testid="cal-next" className="min-w-0">
      <div className="font-mono text-[18px] font-semibold text-slate-900">{fmtDay(e.date, !e.date.startsWith(`${year}-`))}</div>
      <div className="text-[12px] text-slate-500">{fmtAway(e.daysAway)}</div>
    </div>
  );
}

function Flags({ e }: { e: ExpiryRow }) {
  return (
    <>
      {e.movedFrom && (
        <p data-testid="cal-moved" className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-[12px] leading-snug text-amber-800">
          Moved from {fmtDay(e.movedFrom.date)}: {e.movedFrom.holiday}.
        </p>
      )}
      {e.onHoliday && (
        <p data-testid="cal-onholiday" className="mt-1 rounded-md bg-rose-50 px-2 py-1 text-[12px] leading-snug text-rose-700">
          The feed lists this date, but the holiday list has it as {e.onHoliday}. Check the exchange circular.
        </p>
      )}
    </>
  );
}

function UnderlyingCard({ row, today }: { row: Row; today: string }) {
  const year = Number(today.slice(0, 4));
  const rows = row.expiries ? annotateExpiries(row.expiries, today) : null;
  return (
    <li data-testid={`cal-row-${row.id}`} className="rounded-xl border border-slate-200 bg-surface p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold text-slate-900">{row.name}</h3>
          <div className="text-[12px] text-slate-500">
            {row.kind === "index" ? "Index" : "Stock"}
            {row.lot ? ` · lot ${row.lot.toLocaleString("en-IN")}` : ""}
          </div>
        </div>
        {rows ? <Next e={rows[0]} year={year} /> : <span data-testid="cal-unavailable" className="text-[13px] text-slate-500">Expiries not available</span>}
      </div>
      {rows && (
        <>
          <Flags e={rows[0]} />
          {rows.length > 1 && (
            <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={`${row.name} expiries after the next`}>
              {rows.slice(1, 1 + THEN).map((e) => (
                <li key={e.date} data-testid="cal-then" className={"rounded-md border px-2 py-1 font-mono text-[12px] " + (e.movedFrom || e.onHoliday ? "border-amber-300 bg-amber-50 text-amber-800" : "border-slate-200 text-slate-600")}>
                  {fmtDay(e.date, !e.date.startsWith(`${year}-`))}
                  {e.movedFrom && <span className="font-sans"> · moved</span>}
                </li>
              ))}
            </ul>
          )}
          {rows.slice(1, 1 + THEN).some((e) => e.movedFrom || e.onHoliday) && (
            <ul className="mt-1 space-y-0.5 text-[12px] text-amber-800">
              {rows.slice(1, 1 + THEN).flatMap((e) => [
                e.movedFrom ? <li key={e.date + "m"}>{fmtDay(e.date)} moved from {fmtDay(e.movedFrom.date)}: {e.movedFrom.holiday}.</li> : null,
                e.onHoliday ? <li key={e.date + "h"}>{fmtDay(e.date)} is listed as {e.onHoliday}. Check the exchange circular.</li> : null,
              ])}
            </ul>
          )}
          {rows.length > 1 + THEN && (
            <details className="mt-1">
              <summary className="flex min-h-[44px] cursor-pointer items-center text-[13px] font-medium text-primary-700">All {rows.length} expiries</summary>
              <ul className="flex flex-wrap gap-1.5 pb-1">
                {rows.slice(1 + THEN).map((e) => (
                  <li key={e.date} className="rounded-md border border-slate-200 px-2 py-1 font-mono text-[12px] text-slate-600">
                    {fmtDay(e.date, !e.date.startsWith(`${year}-`))}
                    {e.movedFrom && <span className="font-sans"> · moved from {fmtDay(e.movedFrom.date)}</span>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </li>
  );
}

function EntryRow({ e, today }: { e: CalendarEntry; today: string }) {
  return (
    <li data-testid={`cal-day-${e.date}`} className="flex items-start gap-3 border-b border-slate-100 py-2 last:border-b-0">
      <div className="w-[104px] shrink-0 font-mono text-[13px] text-slate-900">{fmtDay(e.date, !e.date.startsWith(today.slice(0, 4)))}</div>
      <div className="min-w-0 flex-1 text-[13px] text-slate-700">
        {e.name}
        {e.note && <div data-testid="cal-note" className="text-[12px] text-amber-800">{e.note}</div>}
        <div className="text-[12px] text-slate-500">
          {e.kind === "special" ? `Special session ${e.hours} IST` : e.weekend ? `Falls on a ${e.weekday}: no weekday is lost` : "Exchange closed"}
          {e.date === today && " · today"}
        </div>
      </div>
      <span className={"shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold " + (e.kind === "special" ? "bg-primary-50 text-primary-700" : "bg-slate-100 text-slate-600")}>{e.kind === "special" ? "Special" : "Holiday"}</span>
    </li>
  );
}

export default function CalendarView() {
  const [data, setData] = useState<Loaded>({ state: "loading" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch("/api/expiry-calendar");
        if (!r.ok) throw new Error(String(r.status));
        const j = (await r.json()) as { today: string; source: string; rows: Row[] };
        if (!cancelled) setData({ state: "done", today: j.today, rows: j.rows, failed: false });
      } catch {
        if (!cancelled) setData({ state: "done", today: istParts(new Date()).date, rows: [], failed: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const today = data.state === "done" ? data.today : null;
  const entries = calendarEntries();
  const split = today ? splitEntries(entries, today) : null;
  const note = today ? coverageNote(today) : null;
  const anyLive = data.state === "done" && data.rows.some((r) => r.expiries);
  const indices = data.state === "done" ? data.rows.filter((r) => r.kind === "index") : [];
  const stocks = data.state === "done" ? data.rows.filter((r) => r.kind === "stock") : [];

  return (
    <div className="space-y-3" data-testid="calendar-view">
      <div className="rounded-xl border border-slate-200 bg-gradient-to-br from-primary-50 to-surface p-4">
        <h1 className="flex items-center gap-1.5 font-display text-[15px] font-semibold text-slate-900">
          <CalendarDays size={16} className="text-primary-600" aria-hidden /> Expiry and holiday calendar
        </h1>
        <p className="mt-1 text-[12px] text-slate-500">
          Each underlying&apos;s next option expiries as the exchange lists them, with the exchange holidays and special sessions. An expiry on a
          holiday moves to the trading day before it.
        </p>
      </div>

      {data.state === "loading" && <p className="text-[13px] text-slate-500" data-testid="cal-loading">Loading the calendar…</p>}

      {data.state === "done" && data.failed && (
        <p data-testid="cal-failed" className="rounded-lg border border-slate-200 bg-surface p-3 text-[13px] text-slate-600">
          The expiry dates could not be loaded. Nothing is shown in their place; the holidays below are unaffected.
        </p>
      )}
      {data.state === "done" && !data.failed && !anyLive && (
        <p data-testid="cal-no-feed" className="rounded-lg border border-slate-200 bg-surface p-3 text-[13px] text-slate-600">
          The exchange&apos;s expiry list is not available right now, so no dates are shown. They are not estimated.
        </p>
      )}

      {data.state === "done" && anyLive && (
        <>
          <section aria-label="Index expiries">
            <h2 className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-400">Indices</h2>
            <ul className="grid gap-2 md:grid-cols-2">
              {indices.map((r) => (
                <UnderlyingCard key={r.id} row={r} today={data.today} />
              ))}
            </ul>
          </section>
          <section aria-label="Stock expiries">
            <h2 className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-400">Stocks</h2>
            <ul className="grid gap-2 md:grid-cols-2">
              {stocks.map((r) => (
                <UnderlyingCard key={r.id} row={r} today={data.today} />
              ))}
            </ul>
          </section>
        </>
      )}

      {split && note && (
        <section aria-label="Holidays and special sessions" data-testid="cal-holidays" className="rounded-xl border border-slate-200 bg-surface p-3">
          <h2 className="text-[14px] font-semibold text-slate-900">Holidays and special sessions</h2>
          {split.upcoming.length > 0 ? (
            <ul className="mt-1" data-testid="cal-upcoming">
              {split.upcoming.map((e) => (
                <EntryRow key={e.date} e={e} today={today!} />
              ))}
            </ul>
          ) : (
            <p data-testid="cal-none-upcoming" className="mt-1 text-[13px] text-slate-600">
              {note.coversToday ? "No more holidays are listed." : "None to show: the holiday list does not cover this year."}
            </p>
          )}
          {split.past.length > 0 && (
            <details data-testid="cal-past" className="mt-1">
              <summary className="flex min-h-[44px] cursor-pointer items-center text-[13px] font-medium text-primary-700">Earlier this year ({split.past.length})</summary>
              <ul>
                {split.past.map((e) => (
                  <EntryRow key={e.date} e={e} today={today!} />
                ))}
              </ul>
            </details>
          )}
          <p data-testid="cal-coverage" className="mt-2 text-[12px] leading-snug text-slate-500">{note.text}</p>
        </section>
      )}
    </div>
  );
}
