"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Radio } from "lucide-react";
import { NAV } from "./nav";
import { useZestoxx } from "./ZestoxxProvider";
import { useUnseenAlerts } from "@/lib/alerts/useAlerts";

/**
 * The sidebar is in the page on a phone too (hidden by CSS), and the page re-reads the shared account on every price tick. It is drawn only when what it shows
 * changed (the selected symbol, the open page, the alert count), not on every tick: its 18 links and icons were most of what a tick redrew on a phone.
 */
export default function Sidebar() {
  const pathname = usePathname();
  const { selected } = useZestoxx();
  const unseen = useUnseenAlerts();
  return <SidebarBody selected={selected} segment={pathname.split("/")[2] || "dashboard"} unseen={unseen} />;
}

const SidebarBody = React.memo(function SidebarBody({ selected, segment, unseen }: { selected: string; segment: string; unseen: number }) {
  return (
    <div className="hidden w-[168px] shrink-0 flex-col border-r border-slate-200 bg-surface md:flex">
      <Link href="/" className="flex items-center gap-2 px-4 py-4">
        <div className="flex h-7 w-7 items-center justify-center rounded-md bg-brand-gradient font-display text-[13px] font-bold text-ink">
          Z
        </div>
        <span className="font-display text-[15px] font-semibold tracking-tight">ZESTOXX</span>
      </Link>
      <div className="flex-1 space-y-0.5 px-2 pt-2">
        {NAV.map((n) => {
          const Icon = n.icon;
          const active = segment === n.id;
          const href = n.id === "trade" ? `/app/trade/${selected}` : n.href;
          return (
            <Link
              key={n.id}
              href={href}
              data-testid={`side-nav-${n.id}`}
              aria-current={active ? "page" : undefined}
              className={
                "flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-[12.5px] font-medium " +
                (active
                  ? "bg-primary-50 text-primary-600"
                  : "text-slate-500 hover:bg-slate-50 hover:text-slate-900")
              }
            >
              <Icon size={15} />
              {n.label}
              {n.id === "my-alerts" && unseen > 0 && (
                <span data-testid="nav-my-alerts-badge" aria-label={`${unseen} alert${unseen === 1 ? "" : "s"} fired`} className="ml-auto rounded-full bg-primary px-1.5 text-[10px] font-bold text-on-primary">
                  {unseen}
                </span>
              )}
            </Link>
          );
        })}
      </div>
      <div className="flex items-center gap-1.5 border-t border-slate-200 px-4 py-3 text-[10.5px] text-slate-400">
        <Radio size={11} className="text-emerald-500" /> Paper Trading Mode
      </div>
      <Link
        href="/"
        className="border-t border-slate-200 px-4 py-2.5 text-left text-[11px] font-medium text-slate-400 hover:text-primary-600"
      >
        ← Back to homepage
      </Link>
    </div>
  );
});
