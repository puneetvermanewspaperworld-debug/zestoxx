"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { BellRing } from "lucide-react";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { arm, clearTriggered, markAllSeen, pause, removeAlert } from "@/lib/alerts/store";
import { describe, firedLine, ONLY_WHILE_OPEN, whereChecked } from "@/lib/alerts/text";
import { isCandleKind, type Alert } from "@/lib/alerts/types";
import { useAlerts } from "@/lib/alerts/useAlerts";
import { technicalsPath } from "@/lib/technicals/home";

const STATE_TONE = { active: "bg-emerald-50 text-emerald-800", paused: "bg-slate-100 text-slate-700", triggered: "bg-amber-100 text-amber-900" } as const;
const STATE_WORD = { active: "Watching", paused: "Paused", triggered: "Triggered" } as const;

const btn = "min-h-[44px] rounded-lg border border-slate-300 bg-surface px-4 text-[13px] font-semibold text-slate-800";

function Row({ a, note, onArm }: { a: Alert; note?: string; onArm: (a: Alert) => void }) {
  const frame = isCandleKind(a.spec.kind) ? (a.spec as { frame: string }).frame : undefined;
  return (
    <li data-testid={`my-alert-${a.id}`} data-status={a.status} className="rounded-xl border border-slate-200 bg-surface p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <Link href={technicalsPath(a.symbol)} data-testid={`my-alert-link-${a.id}`} className="inline-flex min-h-[44px] items-center text-[15px] font-semibold text-slate-900 underline-offset-2 hover:underline">
            {a.symbol.replace(/^IDX /, "")}
          </Link>
          <p className="mt-0.5 text-[13px] leading-snug text-slate-700">Alert me when {describe(a.symbol, a.spec)}.</p>
        </div>
        <span data-testid={`my-alert-state-${a.id}`} className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATE_TONE[a.status]}`}>
          {STATE_WORD[a.status]}
        </span>
      </div>

      {a.status === "triggered" && a.fired && (
        <div data-testid={`my-alert-fired-${a.id}`} className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] leading-snug text-amber-950">
          <p className="font-medium">{a.fired.text}</p>
          <p className="mt-0.5 text-amber-900">{firedLine(a)}</p>
        </div>
      )}
      {a.status !== "triggered" && <p className="mt-1.5 text-[11.5px] leading-snug text-slate-500">{whereChecked(a.spec.kind, frame)}</p>}
      {note && (
        <p role="alert" data-testid={`my-alert-note-${a.id}`} className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700">
          {note}
        </p>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        {a.status === "active" && (
          <button type="button" data-testid={`my-alert-pause-${a.id}`} onClick={() => pause(a.id)} className={btn}>
            Pause
          </button>
        )}
        {a.status === "paused" && (
          <button type="button" data-testid={`my-alert-resume-${a.id}`} onClick={() => onArm(a)} className={btn}>
            Resume
          </button>
        )}
        {a.status === "triggered" && (
          <button type="button" data-testid={`my-alert-rearm-${a.id}`} onClick={() => onArm(a)} className={btn}>
            Re-arm
          </button>
        )}
        <button type="button" data-testid={`my-alert-delete-${a.id}`} onClick={() => removeAlert(a.id)} className={btn + " text-rose-700"}>
          Delete
        </button>
      </div>
    </li>
  );
}

/**
 * The alerts of this device, in one place: those watching, those paused, and those that fired (with the real price and time they fired at). Pause,
 * resume, delete, and re-arm a fired one. Looking at the page clears the badge.
 */
export default function MyAlertsView() {
  const alerts = useAlerts();
  const { live, prevCloseFor, hasFeedQuote } = useZestoxx();
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    markAllSeen();
  }, [alerts]);

  const onArm = (a: Alert) => {
    const real = hasFeedQuote(a.symbol) && live[a.symbol] > 0;
    const r = arm(a.id, { price: real ? live[a.symbol] : null, prevClose: real ? prevCloseFor(a.symbol) : null });
    setNotes((n) => {
      const { [a.id]: _gone, ...rest } = n;
      void _gone;
      return r.ok ? rest : { ...rest, [a.id]: r.reason };
    });
  };

  const waiting = alerts.filter((a) => a.status !== "triggered");
  const fired = alerts.filter((a) => a.status === "triggered").sort((x, y) => (y.fired?.at ?? 0) - (x.fired?.at ?? 0));

  return (
    <div data-testid="my-alerts" className="mx-auto max-w-xl space-y-3 pb-4">
      <div>
        <h1 className="flex items-center gap-2 font-display text-[20px] font-semibold text-slate-900">
          <BellRing size={18} aria-hidden /> My alerts
        </h1>
        <p data-testid="my-alerts-only-open" className="mt-1 text-[13px] font-medium text-slate-700">
          {ONLY_WHILE_OPEN}
        </p>
        <p className="mt-1 text-[12px] leading-snug text-slate-500">
          They are kept in this browser only, and they ask the market for nothing. Price alerts set with Set alert on a symbol are separate: they are saved with your account.
        </p>
        <Link href="/app/alerts" data-testid="my-alerts-other" className="inline-flex min-h-[44px] items-center text-[13px] font-medium text-primary-600 underline underline-offset-2">
          Open the price alerts saved with your account
        </Link>
      </div>

      {alerts.length === 0 && (
        <p data-testid="my-alerts-empty" className="rounded-xl border border-slate-200 bg-surface p-3 text-[13.5px] text-slate-700">
          No alerts yet. Open a symbol from your Watchlist and choose More alerts, or tap the bell on a Technicals page.
        </p>
      )}

      {waiting.length > 0 && (
        <section aria-label="Watching" data-testid="my-alerts-watching">
          <h2 className="mb-1.5 text-[13px] font-semibold uppercase tracking-wide text-slate-500">Watching and paused ({waiting.length})</h2>
          <ul className="space-y-2">
            {waiting.map((a) => (
              <Row key={a.id} a={a} note={notes[a.id]} onArm={onArm} />
            ))}
          </ul>
        </section>
      )}

      {fired.length > 0 && (
        <section aria-label="Triggered" data-testid="my-alerts-triggered">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <h2 className="text-[13px] font-semibold uppercase tracking-wide text-slate-500">Triggered ({fired.length})</h2>
            <button type="button" data-testid="my-alerts-clear" onClick={clearTriggered} className={btn}>
              Clear triggered
            </button>
          </div>
          <ul className="space-y-2">
            {fired.map((a) => (
              <Row key={a.id} a={a} note={notes[a.id]} onArm={onArm} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
