"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BellRing } from "lucide-react";
import { useActionOpener } from "@/components/action/useAction";
import AlertSetup from "@/components/alerts/AlertSetup";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { useWatchSymbols } from "@/components/useWatchSymbols";
import { problemWith } from "@/lib/alerts/evaluate";
import { buildList, SOURCE_LABEL, type ListRow } from "@/lib/alerts/list";
import { arm, clearTriggered, markAllSeen, pause, removeAlert } from "@/lib/alerts/store";
import { ACCOUNT_FIRED_NOTE, whereChecked } from "@/lib/alerts/text";
import { useAlerts } from "@/lib/alerts/useAlerts";
import { isTradableId } from "@/lib/dynamic-symbols";
import { newPriceAlert } from "@/lib/price-alert";
import { fmt } from "@/lib/helpers";
import { SYMBOLS, typeOf } from "@/lib/symbols";
import { technicalsPath } from "@/lib/technicals/home";

const STATE_TONE = { active: "bg-emerald-50 text-emerald-800", paused: "bg-slate-100 text-slate-700", triggered: "bg-amber-100 text-amber-900" } as const;
const STATE_WORD = { active: "Watching", paused: "Paused", triggered: "Triggered" } as const;
const SOURCE_TONE = { account: "bg-primary-50 text-primary-800", device: "bg-slate-100 text-slate-700" } as const;

const btn = "min-h-[44px] rounded-lg border border-slate-300 bg-surface px-4 text-[13px] font-semibold text-slate-800";

interface RowProps {
  row: ListRow;
  note?: string;
  onArm: (row: ListRow) => void;
  onDelete: (row: ListRow) => void;
  onEdit: (row: ListRow) => void;
}

function Row({ row, note, onArm, onDelete, onEdit }: RowProps) {
  const { live } = useZestoxx();
  const price = live[row.symbol] > 0 ? live[row.symbol] : null;
  const id = row.key;
  return (
    <li data-testid={`my-alert-${id}`} data-status={row.status} data-source={row.source} className="rounded-xl border border-slate-200 bg-surface p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <Link href={technicalsPath(row.symbol)} data-testid={`my-alert-link-${id}`} className="inline-flex min-h-[44px] min-w-[44px] items-center text-[15px] font-semibold text-slate-900 underline-offset-2 hover:underline">
            {row.symbol.replace(/^IDX /, "")}
          </Link>
          <p className="mt-0.5 text-[13px] leading-snug text-slate-700">Alert me when {row.phrase}.</p>
        </div>
        <span data-testid={`my-alert-state-${id}`} className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATE_TONE[row.status]}`}>
          {STATE_WORD[row.status]}
        </span>
      </div>
      <p className="mt-1.5">
        <span data-testid={`my-alert-source-${id}`} className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${SOURCE_TONE[row.source]}`}>
          {SOURCE_LABEL[row.source]}
        </span>
      </p>

      {row.status === "triggered" && row.fired && (
        <div data-testid={`my-alert-fired-${id}`} className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] leading-snug text-amber-950">
          <p className="font-medium">{row.fired.text}</p>
          <p className="mt-0.5 text-amber-900">{row.firedLine}</p>
          {row.record && <p className="mt-0.5 text-amber-900">{ACCOUNT_FIRED_NOTE}</p>}
        </div>
      )}
      {row.status !== "triggered" && <p className="mt-1.5 text-[11.5px] leading-snug text-slate-500">{whereChecked(row.kind, row.frame)}</p>}
      {row.source === "account" && row.status !== "triggered" && (
        <p data-testid={`my-alert-now-${id}`} className="mt-1 text-[12px] text-slate-500">
          {price !== null ? `Now ${fmt(price, typeOf(row.symbol))}` : "No live price now"}
        </p>
      )}
      {note && (
        <p role="alert" data-testid={`my-alert-note-${id}`} className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700">
          {note}
        </p>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        {row.actions.pause && (
          <button type="button" data-testid={`my-alert-pause-${id}`} onClick={() => row.deviceId && pause(row.deviceId)} className={btn}>
            Pause
          </button>
        )}
        {row.actions.resume && (
          <button type="button" data-testid={`my-alert-resume-${id}`} onClick={() => onArm(row)} className={btn}>
            Resume
          </button>
        )}
        {row.actions.rearm && (
          <button type="button" data-testid={`my-alert-rearm-${id}`} onClick={() => onArm(row)} className={btn}>
            Re-arm
          </button>
        )}
        {row.actions.edit && (
          <button type="button" data-testid={`my-alert-edit-${id}`} onClick={() => onEdit(row)} className={btn}>
            Edit
          </button>
        )}
        {row.actions.delete && (
          <button type="button" data-testid={`my-alert-delete-${id}`} onClick={() => onDelete(row)} className={btn + " text-rose-700"}>
            Delete
          </button>
        )}
      </div>
    </li>
  );
}

/**
 * Every alert in one place: the price alerts saved with your account and the alerts that stay on this device, each labelled with which it is. Watching,
 * paused and fired in one list, the fired ones with the real price and time they fired at. Each kind has the actions it can really do: a device alert
 * can be paused, resumed, re-armed and deleted; an account alert can be edited and deleted (the account has no pause), and a fired one set again.
 * Looking at the page clears the badge. A new alert, for any symbol, starts here; the same screen is on a symbol's sheet and its Technicals page.
 */
export default function MyAlertsView() {
  const router = useRouter();
  const device = useAlerts();
  const { alerts: accountAlerts, setAlerts, live, prevCloseFor, hasFeedQuote, watchlist, lists } = useZestoxx();
  const openAction = useActionOpener();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [setting, setSetting] = useState<string | null>(null);

  useWatchSymbols(accountAlerts.map((a) => a.symbol));

  const symbols = useMemo(() => {
    const seen = new Set<string>();
    for (const s of [...SYMBOLS.map((x) => x.id), ...watchlist, ...lists.flatMap((l) => l.symbols), ...accountAlerts.map((a) => a.symbol), ...device.map((a) => a.symbol)]) if (isTradableId(s)) seen.add(s);
    return [...seen];
  }, [watchlist, lists, accountAlerts, device]);
  const [symbol, setSymbol] = useState(symbols[0] ?? "RELIANCE");

  // a link that names a symbol (the Trade page's alert button) opens the setup screen for it, once (read from the address, so the page stays static)
  useEffect(() => {
    const named = new URLSearchParams(window.location.search).get("new");
    if (!named) return;
    setSetting(named);
    router.replace("/app/my-alerts");
  }, [router]);

  useEffect(() => {
    markAllSeen();
  }, [device]);

  const { waiting, fired } = useMemo(() => buildList(device, accountAlerts), [device, accountAlerts]);

  const say = (key: string, text: string | null) =>
    setNotes((n) => {
      const { [key]: _gone, ...rest } = n;
      void _gone;
      return text === null ? rest : { ...rest, [key]: text };
    });

  const onArm = (row: ListRow) => {
    if (!row.deviceId) return;
    const real = hasFeedQuote(row.symbol) && live[row.symbol] > 0;
    if (row.record && row.price) {
      // a fired price alert of the account: set it again as a new account alert, by the same check as setting one (it is refused when it would fire at once)
      const price = live[row.symbol] > 0 ? live[row.symbol] : null;
      const problem = problemWith(row.symbol, { kind: "level", side: row.price.side, level: row.price.level }, { price, prevClose: null });
      if (problem) return say(row.key, problem);
      const p = row.price;
      setAlerts((cur) => [newPriceAlert(row.symbol, p.side, p.level), ...cur]);
      removeAlert(row.deviceId);
      return say(row.key, null);
    }
    const r = arm(row.deviceId, { price: real ? live[row.symbol] : null, prevClose: real ? prevCloseFor(row.symbol) : null });
    say(row.key, r.ok ? null : r.reason);
  };

  const onDelete = (row: ListRow) => {
    if (row.deviceId) removeAlert(row.deviceId);
    else if (row.accountId !== undefined) setAlerts((cur) => cur.filter((x) => x.id !== row.accountId));
  };

  const onEdit = (row: ListRow) => openAction({ kind: "alert", symbol: row.symbol, editId: String(row.accountId) });

  const none = waiting.length === 0 && fired.length === 0;

  return (
    <div data-testid="my-alerts" className="mx-auto max-w-xl space-y-3 pb-4">
      <div>
        <h1 className="flex items-center gap-2 font-display text-[20px] font-semibold text-slate-900">
          <BellRing size={18} aria-hidden /> My alerts
        </h1>
        <p data-testid="my-alerts-only-open" className="mt-1 text-[13px] font-medium text-slate-700">
          Alerts fire only while Zestoxx is open.
        </p>
        <p data-testid="my-alerts-explain" className="mt-1 text-[12px] leading-snug text-slate-500">
          Every alert is here, and each says where it is kept. &ldquo;{SOURCE_LABEL.account}&rdquo; is there on every device you sign in on. &ldquo;{SOURCE_LABEL.device}&rdquo; stays in this browser. Neither asks the market for anything.
        </p>
      </div>

      <div className="flex items-end gap-2 rounded-lg border border-slate-200 bg-surface p-3">
        <div className="min-w-0 flex-1">
          <label htmlFor="alert-symbol" className="text-[12px] text-slate-500">
            New alert for
          </label>
          <select id="alert-symbol" data-testid="alert-symbol" value={symbol} onChange={(e) => setSymbol(e.currentTarget.value)} className="mt-0.5 block min-h-[44px] w-full rounded-md border border-slate-200 bg-surface px-2 text-slate-900 outline-none">
            {symbols.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <button type="button" data-testid="alert-new" onClick={() => setSetting(symbol)} className="h-11 shrink-0 rounded-lg bg-primary px-4 text-[14px] font-medium text-on-primary">
          New alert
        </button>
      </div>

      {none && (
        <p data-testid="my-alerts-empty" className="rounded-xl border border-slate-200 bg-surface p-3 text-[13.5px] text-slate-700">
          No alerts yet. Pick a symbol above and tap New alert, or open a symbol from your Watchlist and choose Set alert.
        </p>
      )}

      {waiting.length > 0 && (
        <section aria-label="Watching" data-testid="my-alerts-watching">
          <h2 className="mb-1.5 text-[13px] font-semibold uppercase tracking-wide text-slate-500">Watching and paused ({waiting.length})</h2>
          <ul className="space-y-2">
            {waiting.map((r) => (
              <Row key={r.key} row={r} note={notes[r.key]} onArm={onArm} onDelete={onDelete} onEdit={onEdit} />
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
            {fired.map((r) => (
              <Row key={r.key} row={r} note={notes[r.key]} onArm={onArm} onDelete={onDelete} onEdit={onEdit} />
            ))}
          </ul>
        </section>
      )}

      {setting && <AlertSetup symbol={setting} onClose={() => setSetting(null)} />}
    </div>
  );
}
