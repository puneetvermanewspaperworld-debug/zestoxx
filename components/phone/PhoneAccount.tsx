"use client";

import React, { useState } from "react";
import Link from "next/link";
import { BellRing, BookOpen, CalendarDays, ChevronDown, CircleHelp, ChevronRight, FileText, ListChecks, Mail, Palette, Share2, ShieldCheck, UserRound, type LucideIcon } from "lucide-react";
import AccountPanel from "@/components/AccountPanel";
import AppearanceSettings from "@/components/AppearanceSettings";
import PrivacyEye from "@/components/PrivacyEye";
import { usePrivacy } from "@/components/usePrivacy";
import { useZestoxx } from "@/components/ZestoxxProvider";
import { APP_VERSION, SHARE_TEXT, SHARE_TITLE, SHARE_URL, supportHref } from "@/lib/account-links";
import { fmtINR } from "@/lib/helpers";
import { LEGAL_PAGES } from "@/lib/legal-pages";
import { portfolioTotals } from "@/lib/portfolio-totals";
import { maskPnl, maskValue } from "@/lib/privacy";

const ROW = "flex min-h-[3.25rem] w-full items-center gap-3 px-4 py-2 text-left text-[13px] text-slate-900";

/** A group of rows: a small heading, then the rows in one card with hairlines between them. */
function Group({ title, id, children }: { title: string; id: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} data-testid={`acct-group-${id}`}>
      <h2 id={id} className="px-1 pb-1 font-display text-[12px] font-medium uppercase tracking-wide text-slate-500">
        {title}
      </h2>
      <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-surface">{children}</div>
    </section>
  );
}

function LinkRow({ href, icon: Icon, label, hint, testId }: { href: string; icon: LucideIcon; label: string; hint?: string; testId: string }) {
  return (
    <Link href={href} data-testid={testId} className={ROW}>
      <Icon size={18} className="shrink-0 text-slate-500" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block">{label}</span>
        {hint && <span className="block text-[12px] text-slate-500">{hint}</span>}
      </span>
      <ChevronRight size={16} className="shrink-0 text-slate-400" aria-hidden />
    </Link>
  );
}

/**
 * Account, on a phone. The top card says plainly that this is a guest paper account on this device; Virtual funds holds the figures (cash, total value,
 * unrealised P&L) and the reset action; then grouped rows: Account, Reports, Help, Others. Nothing here needs a sign-in or a broker: those rows
 * (profile, log out, connected apps, mandates, tax reports ...) are not built, and none is faked.
 */
export default function PhoneAccount() {
  const { hidden, toggle } = usePrivacy();
  const { cash, holdings, live } = useZestoxx();
  const t = portfolioTotals(cash, holdings, live);
  const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + fmtINR(Math.abs(n));
  const [look, setLook] = useState(false);
  const [shared, setShared] = useState<string | null>(null);
  const contact = supportHref();

  /** the phone's own share sheet; where there is none (a desktop browser), the link is copied instead */
  const invite = async () => {
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: SHARE_TITLE, text: SHARE_TEXT, url: SHARE_URL });
        return;
      }
      await navigator.clipboard.writeText(SHARE_URL);
      setShared(`Link copied: ${SHARE_URL}`);
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return; // closed the share sheet
      setShared(`Share this link: ${SHARE_URL}`);
    }
  };

  return (
    <div className="space-y-3" data-testid="phone-account">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-[20px] font-semibold text-slate-900">Account</h1>
        <PrivacyEye />
      </div>

      <section aria-label="Your account" data-testid="acct-guest" className="flex items-start gap-3 rounded-xl border border-slate-200 bg-surface p-4">
        <UserRound size={20} className="mt-0.5 shrink-0 text-primary-600" aria-hidden />
        <div className="min-w-0">
          <h2 className="font-display text-[13px] font-semibold text-slate-900">Guest paper account on this device</h2>
          <p className="mt-1 text-[12px] leading-relaxed text-slate-600">
            Your virtual money, holdings, orders and alerts are kept in this browser, in a cookie on this device. A friend who opens Zestoxx on their own phone gets their own account. Clearing cookies starts a new account.
          </p>
        </div>
      </section>

      <Group title="Virtual funds" id="funds">
        <dl className="divide-y divide-slate-100 px-4" data-testid="acct-balance">
          {(
            [
              ["Virtual cash", "acct-cash", maskValue(fmtINR(cash), hidden), "text-slate-900"],
              ["Total value", "acct-total", maskValue(fmtINR(t.total), hidden), "text-slate-900"],
              ["Unrealised P&L", "acct-pnl", maskPnl(signed(t.pnl), hidden), hidden ? "text-slate-500" : t.pnl > 0 ? "text-emerald-600" : t.pnl < 0 ? "text-rose-500" : "text-slate-500"],
            ] as const
          ).map(([label, id, value, cls]) => (
            <div key={id} className="flex min-h-11 items-center justify-between gap-3">
              <dt className="text-[13px] text-slate-500">{label}</dt>
              <dd data-testid={id} className={"font-mono text-[14px] font-semibold " + cls}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <div className="p-3">
          <AccountPanel bare />
        </div>
      </Group>

      <Group title="Account" id="account">
        <button type="button" data-testid="acct-appearance" aria-expanded={look} onClick={() => setLook((v) => !v)} className={ROW}>
          <Palette size={18} className="shrink-0 text-slate-500" aria-hidden />
          <span className="flex-1">Appearance</span>
          <ChevronDown size={16} aria-hidden className={"shrink-0 text-slate-400 transition-transform " + (look ? "rotate-180" : "")} />
        </button>
        {look && (
          <div className="p-3">
            <AppearanceSettings />
          </div>
        )}
        <LinkRow href="/app/my-alerts" icon={BellRing} label="My alerts" hint="Every alert in one list" testId="acct-my-alerts" />
        <button type="button" role="switch" aria-checked={hidden} onClick={toggle} data-testid="privacy-switch" className={ROW}>
          <ShieldCheck size={18} className="shrink-0 text-slate-500" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block">Privacy mode</span>
            <span className="block text-[12px] text-slate-500">Hides your portfolio value as **** and your profit and loss as ***. Remembered on this device.</span>
          </span>
          <span className={"shrink-0 rounded-full px-2.5 py-0.5 text-[12px] font-semibold " + (hidden ? "bg-primary text-on-primary" : "bg-slate-100 text-slate-600")}>{hidden ? "On" : "Off"}</span>
        </button>
      </Group>

      <Group title="Reports" id="reports">
        <LinkRow href="/app/orders?tab=executed" icon={ListChecks} label="Tradebook" hint="Your executed orders" testId="acct-tradebook" />
        <LinkRow href="/app/journal" icon={BookOpen} label="P&L" hint="Profit and loss of each trade, with a CSV download" testId="acct-pnl-report" />
      </Group>

      <Group title="Help" id="help">
        <LinkRow href="/app/faq" icon={CircleHelp} label="FAQ" hint="How to read the charts and tables" testId="acct-faq" />
        <LinkRow href="/app/calendar" icon={CalendarDays} label="Market hours and holidays" hint="Expiry dates, holidays and special sessions" testId="acct-calendar" />
        {contact && <LinkRow href={contact} icon={Mail} label="Contact us" testId="acct-contact" />}
      </Group>

      <Group title="Others" id="others">
        <button type="button" data-testid="acct-invite" onClick={invite} className={ROW}>
          <Share2 size={18} className="shrink-0 text-slate-500" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block">Invite friends</span>
            {shared && (
              <span role="status" data-testid="acct-invite-note" className="block break-all text-[12px] text-slate-500">
                {shared}
              </span>
            )}
          </span>
        </button>
        {LEGAL_PAGES.map((p) => (
          <LinkRow key={p.href} href={p.href} icon={FileText} label={p.title} testId={`acct-legal-${p.href.slice(1)}`} />
        ))}
        <div className="flex min-h-[3.25rem] items-center justify-between gap-3 px-4 text-[13px]" data-testid="acct-version">
          <span className="text-slate-900">App version</span>
          <span className="font-mono text-slate-500">{APP_VERSION}</span>
        </div>
      </Group>
    </div>
  );
}
