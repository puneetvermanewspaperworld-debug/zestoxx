"use client";

import React, { useMemo, useState } from "react";
import { BookOpen, ChevronDown, Download } from "lucide-react";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { usePrivacy } from "@/components/usePrivacy";
import { fmtDay } from "@/lib/expiry-calendar";
import { fmtINR, istClock } from "@/lib/helpers";
import {
  JOURNAL_MAX_NOTE,
  JOURNAL_MAX_TAGS,
  allTags,
  buildTrades,
  computeStats,
  normTag,
  tagStats,
  tradesCsv,
  type Trade,
} from "@/lib/journal";
import { EQUITY_RATES, estimateTradeCharges } from "@/lib/journal-charges";
import { ORDER_LOG_LIMIT } from "@/lib/orders";
import { maskPnl } from "@/lib/privacy";

/**
 * The trade journal: the account's filled orders as trades (lib/journal.ts), the numbers a trader reviews them by, and a note and tags on each
 * trade. Everything is worked out from the orders the account kept; the only estimate is the charges, and it says so.
 */

/** "−₹1,234.00" / "+₹1,234.00": the sign goes before the rupee sign */
const signedINR = (n: number): string => (Math.abs(n) < 0.005 ? "" : n > 0 ? "+" : "−") + fmtINR(Math.abs(n));
/** "−2.27%" / "+2.27%": the same minus sign as the rupee figures beside it */
const signedPct = (n: number): string => (Math.abs(n) < 0.005 ? "" : n > 0 ? "+" : "−") + Math.abs(n).toFixed(2) + "%";
const pct = (n: number | null, digits = 1): string => (n === null ? "--" : `${n.toFixed(digits)}%`);
const tone = (n: number): string => (Math.abs(n) < 0.005 ? "text-slate-900" : n > 0 ? "text-emerald-600" : "text-rose-500");

function Stat({ label, value, sub, id, cls = "text-slate-900" }: { label: string; value: string; sub?: string; id: string; cls?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-surface p-3" data-testid={`j-${id}`}>
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className={"mt-0.5 font-mono text-[18px] font-semibold " + cls} data-testid={`j-${id}-value`}>
        {value}
      </div>
      {sub && <div className="mt-0.5 text-[12px] leading-snug text-slate-500">{sub}</div>}
    </div>
  );
}

function Chip({ children, on, onClick, label, testId }: { children: React.ReactNode; on?: boolean; onClick: () => void; label?: string; testId?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on === undefined ? undefined : on}
      aria-label={label}
      data-testid={testId}
      className={"flex min-h-[44px] items-center rounded-full border px-3 text-[13px] font-medium " + (on ? "border-primary-600 bg-primary-50 text-primary-700" : "border-slate-200 text-slate-700")}
    >
      {children}
    </button>
  );
}

function TradeRow({ t, hidden, brokerage, suggestions }: { t: Trade; hidden: boolean; brokerage: number; suggestions: string[] }) {
  const { journal, setJournalEntry } = useZestoxx();
  const saved = journal[t.key];
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(saved?.note ?? "");
  const [tags, setTags] = useState<string[]>(saved?.tags ?? []);
  const [draft, setDraft] = useState("");
  const [just, setJust] = useState(false);
  const charges = t.status === "closed" ? estimateTradeCharges(t, brokerage) : null;

  const addTag = (raw: string) => {
    const tag = normTag(raw);
    setDraft("");
    if (!tag || tags.includes(tag) || tags.length >= JOURNAL_MAX_TAGS) return;
    setTags([...tags, tag]);
    setJust(false);
  };
  const save = () => {
    const pending = normTag(draft);
    const finalTags = pending && !tags.includes(pending) && tags.length < JOURNAL_MAX_TAGS ? [...tags, pending] : tags;
    setTags(finalTags);
    setDraft("");
    setJournalEntry(t.key, note, finalTags);
    setJust(true);
  };
  const shownTags = saved?.tags ?? [];

  return (
    <li data-testid="j-trade" data-symbol={t.symbol} data-status={t.status} className="rounded-xl border border-slate-200 bg-surface">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-h-[44px] w-full items-start justify-between gap-3 p-3 text-left" data-testid="j-trade-toggle">
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-semibold text-slate-900">{t.name}</span>
          <span className="block text-[12px] text-slate-500">
            {t.status === "open" ? "Open" : "Closed"} · {t.entryDate ? fmtDay(t.entryDate) : "date not recorded"}
            {t.status === "closed" && t.exitDate && t.exitDate !== t.entryDate ? ` to ${fmtDay(t.exitDate)}` : ""} · {(t.status === "closed" ? t.soldQty : t.qty).toLocaleString("en-IN")} @ {fmtINR(t.avgEntry)}
            {t.simulated ? " · filled from candles" : ""}
          </span>
          {shownTags.length > 0 && (
            <span className="mt-1 flex flex-wrap gap-1" data-testid="j-trade-tags">
              {shownTags.map((g) => (
                <span key={g} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  {g}
                </span>
              ))}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-start gap-1">
          <span className="text-right">
            <span className={"block font-mono text-[14px] font-semibold " + (hidden ? "text-slate-500" : tone(t.pnl))} data-testid="j-trade-pnl">
              {t.status === "open" && t.soldQty === 0 ? "--" : maskPnl(signedINR(t.pnl), hidden)}
            </span>
            {t.pnlPct !== null && <span className="block font-mono text-[12px] text-slate-500">{maskPnl(signedPct(t.pnlPct), hidden)}</span>}
          </span>
          <ChevronDown size={16} aria-hidden className={"mt-0.5 text-slate-400 transition-transform " + (open ? "rotate-180" : "")} />
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-slate-100 p-3" data-testid="j-editor">
          {t.status === "open" && <p className="text-[12px] text-slate-500">Still open: {t.qty - t.soldQty} of {t.qty} held. Its profit counts once the whole position is sold.</p>}
          {charges !== null && (
            <p className="text-[12px] text-slate-500" data-testid="j-trade-charges">
              Estimated charges {fmtINR(charges)}, so {maskPnl(signedINR(t.pnl - charges), hidden)} after them. The paper account charged nothing.
            </p>
          )}
          <label htmlFor={`jn-${t.key}`} className="block text-[12px] font-medium text-slate-600">
            Note
          </label>
          <textarea
            id={`jn-${t.key}`}
            data-testid="j-note"
            value={note}
            maxLength={JOURNAL_MAX_NOTE}
            rows={3}
            onChange={(e) => {
              setNote(e.target.value);
              setJust(false);
            }}
            placeholder="Why you took it, what you saw, what you would change"
            className="w-full rounded-md border border-slate-200 bg-slate-50 p-2 text-[14px] text-slate-900 focus:border-primary-400 focus:outline-none"
          />
          <div className="text-[12px] font-medium text-slate-600">Tags (up to {JOURNAL_MAX_TAGS})</div>
          <div className="flex flex-wrap gap-1.5" data-testid="j-tag-list">
            {tags.map((g) => (
              <Chip key={g} label={`Remove tag ${g}`} onClick={() => { setTags(tags.filter((x) => x !== g)); setJust(false); }}>
                {g} ×
              </Chip>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              data-testid="j-tag-input"
              aria-label="New tag"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === ",") {
                  e.preventDefault();
                  addTag(draft);
                }
              }}
              placeholder="breakout, earnings, ..."
              className="min-h-[44px] min-w-0 flex-1 rounded-md border border-slate-200 bg-slate-50 px-3 text-[14px] text-slate-900 focus:border-primary-400 focus:outline-none"
            />
            <button type="button" data-testid="j-tag-add" onClick={() => addTag(draft)} className="min-h-[44px] rounded-md border border-slate-200 px-3 text-[13px] font-medium text-slate-700">
              Add tag
            </button>
          </div>
          {suggestions.filter((g) => !tags.includes(g)).length > 0 && (
            <div className="flex flex-wrap gap-1.5" aria-label="Tags you have used">
              {suggestions.filter((g) => !tags.includes(g)).slice(0, 8).map((g) => (
                <Chip key={g} onClick={() => addTag(g)}>
                  {g}
                </Chip>
              ))}
            </div>
          )}
          <div className="flex items-center gap-3">
            <button type="button" data-testid="j-save" onClick={save} className="min-h-[44px] rounded-md bg-primary px-4 text-[14px] font-semibold text-on-primary">
              Save
            </button>
            {just && (
              <span role="status" data-testid="j-saved" className="text-[13px] text-emerald-600">
                Saved
              </span>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

export default function JournalView() {
  const { orderLog, journal } = useZestoxx();
  const { hidden } = usePrivacy();
  const [brokerageText, setBrokerageText] = useState("0");
  const [filter, setFilter] = useState<string | null>(null);

  const built = useMemo(() => buildTrades(orderLog), [orderLog]);
  const brokerage = Number.isFinite(Number(brokerageText)) && Number(brokerageText) >= 0 ? Number(brokerageText) : 0;
  const stats = useMemo(() => computeStats(built.trades, brokerage), [built.trades, brokerage]);
  const byTag = useMemo(() => tagStats(built.trades, journal), [built.trades, journal]);
  const tags = useMemo(() => allTags(journal), [journal]);
  const shown = filter ? built.trades.filter((t) => (journal[t.key]?.tags ?? []).includes(filter)) : built.trades;
  const net = stats.totalPnl - stats.charges;
  const mask = (s: string) => maskPnl(s, hidden);
  const pnlCls = (n: number) => (hidden ? "text-slate-500" : tone(n));

  const exportCsv = () => {
    const blob = new Blob(["﻿" + tradesCsv(built.trades, journal, brokerage)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `zestoxx-journal-${istClock().date}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-3" data-testid="journal-view">
      <div className="rounded-xl border border-slate-200 bg-gradient-to-br from-primary-50 to-surface p-4">
        <h1 className="flex items-center gap-1.5 font-display text-[15px] font-semibold text-slate-900">
          <BookOpen size={16} className="text-primary-600" aria-hidden /> Trade journal
        </h1>
        <p className="mt-1 text-[12px] text-slate-500">
          Your paper trades with the numbers to review them by. A trade is one round trip: it opens with a buy and closes when you have sold all of
          it. Profit is worked against your average cost.
        </p>
        <p className="mt-1 text-[12px] text-slate-500" data-testid="j-basis">
          Based on your last {built.fills} filled orders (the account keeps its latest {ORDER_LOG_LIMIT} orders, filled, cancelled and expired, so older trades drop off).
          {built.unpriced > 0 ? ` ${built.unpriced} ${built.unpriced === 1 ? "sale has" : "sales have"} no purchase in that history and ${built.unpriced === 1 ? "is" : "are"} left out.` : ""}
        </p>
      </div>

      {built.trades.length === 0 ? (
        <p data-testid="j-empty" className="rounded-xl border border-slate-200 bg-surface p-4 text-[13px] text-slate-600">
          No trades yet. Buy something on the paper account and sell it, and the trade shows up here.
        </p>
      ) : (
        <>
          <section aria-label="Results" className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Stat id="closed" label="Closed trades" value={String(stats.closed)} sub={`${stats.wins} won · ${stats.losses} lost · ${stats.flat} flat`} />
            <Stat id="winrate" label="Win rate" value={pct(stats.winRate === null ? null : stats.winRate * 100)} sub="Trades that made money" />
            <Stat id="avgwin" label="Average win" value={stats.avgWin === null ? "--" : mask(signedINR(stats.avgWin))} cls={stats.avgWin === null || hidden ? "text-slate-900" : "text-emerald-600"} />
            <Stat id="avgloss" label="Average loss" value={stats.avgLoss === null ? "--" : mask(signedINR(-stats.avgLoss))} cls={stats.avgLoss === null || hidden ? "text-slate-900" : "text-rose-500"} />
            <Stat
              id="expectancy"
              label="Expectancy"
              value={stats.expectancy === null ? "--" : mask(signedINR(stats.expectancy))}
              cls={stats.expectancy === null ? "text-slate-900" : pnlCls(stats.expectancy)}
              sub="What an average trade makes: win rate × average win − loss rate × average loss"
            />
            <Stat id="drawdown" label="Max drawdown" value={stats.closed === 0 ? "--" : mask(fmtINR(stats.maxDrawdown))} sub="Biggest fall of your running profit from its peak, closed trades only" />
            <Stat id="pnl" label="Profit (gross)" value={stats.closed === 0 ? "--" : mask(signedINR(stats.totalPnl))} cls={stats.closed === 0 ? "text-slate-900" : pnlCls(stats.totalPnl)} sub="What the account actually made" />
            <Stat
              id="charges"
              label="Estimated charges"
              value={stats.closed === 0 ? "--" : fmtINR(stats.charges)}
              sub={stats.unestimated > 0 ? `Not estimated for ${stats.unestimated} ${stats.unestimated === 1 ? "trade" : "trades"} (index or crypto)` : "Not charged by the paper account"}
            />
          </section>
          <section aria-label="After charges" className="rounded-xl border border-slate-200 bg-surface p-3" data-testid="j-after">
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Profit after estimated charges</div>
                <div className={"font-mono text-[18px] font-semibold " + (stats.closed === 0 ? "text-slate-900" : pnlCls(net))} data-testid="j-after-value">
                  {stats.closed === 0 ? "--" : mask(signedINR(net))}
                </div>
              </div>
              <div className="w-[130px] shrink-0">
                <label htmlFor="j-brokerage" className="block text-[12px] font-medium text-slate-600">
                  Brokerage per order (₹)
                </label>
                <input
                  id="j-brokerage"
                  data-testid="j-brokerage"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  value={brokerageText}
                  onChange={(e) => setBrokerageText(e.target.value)}
                  className="mt-0.5 min-h-[44px] w-full rounded-md border border-slate-200 bg-slate-50 px-3 text-[14px] text-slate-900 focus:border-primary-400 focus:outline-none"
                />
              </div>
            </div>
            <p className="mt-2 text-[12px] leading-snug text-slate-500" data-testid="j-charges-note">
              Charges are an estimate of what these trades would have cost in a real account; the paper account charged nothing. Shares use a broker&apos;s published
              delivery schedule (STT, exchange fee, SEBI fee, stamp duty, GST and a depository charge per selling day), checked on {fmtDay(EQUITY_RATES.verifiedOn, true)};
              options use the F&amp;O analyzer&apos;s rates. Brokerage is whatever you enter.
            </p>
          </section>

          {byTag.length > 0 && (
            <section aria-label="Profit by tag" className="rounded-xl border border-slate-200 bg-surface p-3" data-testid="j-bytag">
              <h2 className="text-[14px] font-semibold text-slate-900">Profit by tag</h2>
              <p className="text-[12px] text-slate-500">A trade with two tags counts under both. Tag your trades with the strategy you used.</p>
              <table className="mt-1 w-full text-[13px]">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                    <th scope="col" className="py-1 font-semibold">Tag</th>
                    <th scope="col" className="py-1 text-right font-semibold">Trades</th>
                    <th scope="col" className="py-1 text-right font-semibold">Win rate</th>
                    <th scope="col" className="py-1 text-right font-semibold">Profit</th>
                  </tr>
                </thead>
                <tbody>
                  {byTag.map((r) => (
                    <tr key={r.tag} data-testid={`j-tag-${r.tag}`} className="border-t border-slate-100">
                      <th scope="row" className="py-2 text-left font-medium text-slate-800">{r.tag}</th>
                      <td className="py-2 text-right font-mono">{r.trades}</td>
                      <td className="py-2 text-right font-mono">{pct(r.winRate * 100, 0)}</td>
                      <td className={"py-2 text-right font-mono " + pnlCls(r.pnl)}>{mask(signedINR(r.pnl))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section aria-label="Trades" className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-slate-900">Trades</h2>
              <button type="button" data-testid="j-export" onClick={exportCsv} className="flex min-h-[44px] items-center gap-1.5 rounded-md border border-slate-200 px-3 text-[13px] font-medium text-slate-700">
                <Download size={15} aria-hidden /> Export CSV
              </button>
            </div>
            {tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by tag">
                <Chip on={filter === null} onClick={() => setFilter(null)} testId="j-filter-all">
                  All
                </Chip>
                {tags.map((g) => (
                  <Chip key={g} on={filter === g} onClick={() => setFilter(filter === g ? null : g)} testId={`j-filter-${g}`}>
                    {g}
                  </Chip>
                ))}
              </div>
            )}
            <ul className="space-y-2" data-testid="j-trades">
              {shown.map((t) => (
                <TradeRow key={t.key} t={t} hidden={hidden} brokerage={brokerage} suggestions={tags} />
              ))}
            </ul>
            {shown.length === 0 && <p className="text-[13px] text-slate-500">No trade has that tag.</p>}
          </section>
        </>
      )}
    </div>
  );
}
