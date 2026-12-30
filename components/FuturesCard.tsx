"use client";

import React, { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { BADGE_BG, BADGE_TEXT } from "@/components/buildup-style";
import { BUILDUP_META } from "@/lib/options";
import {
  AVERAGE_ROLLOVER_NOTE,
  FUTURES_BUILDUP_TEXT,
  FUTURES_DISCLAIMER,
  ROLLOVER_FORMULA,
  futuresBuildup,
  isStale,
  monthName,
  oiChange,
  premium,
  rolloverPct,
  type FuturesUnderlying,
} from "@/lib/futures";
import { useFutures } from "@/lib/useFutures";
import { isMarketOpen, latestSessionDate } from "@/lib/market-calendar";
import { istDay } from "@/lib/technicals/pivots";

const UNAVAILABLE = "Unavailable";
const NAME: Record<FuturesUnderlying, string> = { NIFTY: "Nifty 50", BANKNIFTY: "Bank Nifty" };
const num = (n: number, d = 2) => n.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (n: number, d = 2) => (n > 0 ? "+" : n < 0 ? "−" : "") + num(Math.abs(n), d);
const whole = (n: number) => Math.round(n).toLocaleString("en-IN");
const signedWhole = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + whole(Math.abs(n));
const timeText = (ms: number) =>
  new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }) + " IST";

function Row({ label, children, testid }: { label: string; children: React.ReactNode; testid?: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-t border-slate-100 py-1.5 first:border-t-0">
      <dt className="text-[11.5px] text-slate-500">{label}</dt>
      <dd data-testid={testid} className="min-w-0 break-words text-right font-mono text-[12.5px] font-medium text-slate-900">
        {children}
      </dd>
    </div>
  );
}

/**
 * The futures card on the Buildup screen, for the Nifty 50 and Bank Nifty: one line when closed, the numbers behind it when opened. View only: no
 * order button, nothing is estimated, and a figure the feed does not give (or an old one) reads "Unavailable".
 */
export default function FuturesCard({ underlying }: { underlying: FuturesUnderlying }) {
  const data = useFutures(underlying);
  const [open, setOpen] = useState(false);
  const panel = useId();
  if (data === null) return <div data-testid="futures-card-loading" className="h-11 animate-pulse rounded-lg bg-slate-50" aria-busy="true" />;

  const months = data.source === "live" ? data.months ?? [] : [];
  const near = months[0];
  const now = data.receivedAt;
  const stale = !near || isStale(near.lastTradeAt, now, isMarketOpen(new Date(now)), latestSessionDate(new Date(now)), istDay);
  const price = !stale ? near?.price ?? null : null;
  const spot = !stale && data.source === "live" ? data.spot ?? null : null;
  const prem = premium(price, spot);
  const oi = !stale ? near?.oi ?? null : null;
  const oiCh = oiChange(oi, !stale && data.source === "live" ? data.prevOi ?? null : null);
  const kind = futuresBuildup(!stale ? near?.change ?? null : null, oiCh?.change ?? null);
  const roll = stale ? null : rolloverPct(months.map((m) => m.oi));
  const label = near ? `${NAME[underlying]} ${monthName(near.expiry)} futures` : `${NAME[underlying]} futures`;

  const badge = kind ? (
    <span data-testid="futures-tag" className={"rounded px-1.5 py-0.5 text-[10.5px] font-semibold " + BADGE_BG[kind] + " " + BADGE_TEXT[kind]}>
      {BUILDUP_META[kind].label}
    </span>
  ) : (
    <span data-testid="futures-tag" className="rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-600">
      No state
    </span>
  );

  return (
    <section aria-label="Futures" data-testid="futures-card" className="rounded-lg border border-slate-200 bg-surface">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panel}
        data-testid="futures-toggle"
        className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2.5 text-left"
      >
        <span className="text-[12px] font-semibold text-slate-900">{label}</span>
        {price != null ? (
          <>
            <span data-testid="futures-line-price" className="font-mono text-[12.5px] text-slate-900">{num(price)}</span>
            {prem && (
              <span data-testid="futures-line-premium" className="font-mono text-[11.5px] text-slate-600">
                {prem.discount ? "discount" : "premium"} {signed(prem.points)}
              </span>
            )}
            {badge}
          </>
        ) : (
          <span data-testid="futures-line-unavailable" className="text-[12px] text-slate-500">{UNAVAILABLE}</span>
        )}
        <ChevronDown size={14} aria-hidden className={"ml-auto shrink-0 text-slate-400 transition-transform motion-reduce:transition-none " + (open ? "rotate-180" : "")} />
      </button>

      {open && (
        <div id={panel} data-testid="futures-details" className="border-t border-slate-100 px-3 pb-3 pt-1">
          <dl>
            <Row label={near ? `Futures price (${monthName(near.expiry)} expiry)` : "Futures price"} testid="futures-price">{price != null ? num(price) : UNAVAILABLE}</Row>
            <Row label={`${NAME[underlying]} (spot)`} testid="futures-spot">{spot != null ? num(spot) : UNAVAILABLE}</Row>
            <Row label={prem?.discount ? "Discount" : "Premium"} testid="futures-premium">
              {prem ? `${signed(prem.points)} pts (${signed(prem.pct)}%)` : UNAVAILABLE}
            </Row>
            <Row label="Near-month open interest" testid="futures-oi">{oi != null ? whole(oi) : UNAVAILABLE}</Row>
            <Row label="OI change since the previous close" testid="futures-oi-change">
              {oiCh ? `${signedWhole(oiCh.change)} (${signed(oiCh.pct)}%)` : UNAVAILABLE}
            </Row>
            <Row label="Buildup" testid="futures-buildup">
              <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
                {badge}
                <span className="font-sans text-[11px] font-normal text-slate-500">{kind ? FUTURES_BUILDUP_TEXT[kind] : "Price or open interest did not change, or one is not available."}</span>
              </span>
            </Row>
            <Row label="Rollover" testid="futures-rollover">{roll != null ? `${num(roll, 1)}%` : UNAVAILABLE}</Row>
            <Row label="3-month average rollover" testid="futures-rollover-avg">Not enough history</Row>
          </dl>
          <p data-testid="futures-notes" className="mt-2 text-[10.5px] leading-snug text-slate-500">
            {ROLLOVER_FORMULA} {AVERAGE_ROLLOVER_NOTE}
          </p>
          <p data-testid="futures-time" className="mt-1 text-[10.5px] leading-snug text-slate-500">
            {near?.lastTradeAt ? `Last trade ${timeText(near.lastTradeAt)}${stale ? " (too old to show)" : ""}.` : "No trade time from the feed."} {FUTURES_DISCLAIMER}
          </p>
        </div>
      )}
    </section>
  );
}
