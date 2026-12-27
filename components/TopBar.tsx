"use client";

import React from "react";
import Link from "next/link";
import { Monitor, Moon, Sun, Wallet } from "lucide-react";
import { useZestoxx } from "./ZestoxxProvider";
import { usePrivacy } from "./usePrivacy";
import { maskValue } from "@/lib/privacy";
import { fmtINR } from "@/lib/helpers";
import { CALENDAR, calendarYearsText } from "@/lib/market-calendar";
import { fmtIsoDate } from "@/lib/helpers";
import { useMarketStatus } from "@/lib/useMarketStatus";
import { useTheme } from "@/lib/theme/store";
import type { ModePref } from "@/lib/theme/prefs";

const NEXT_MODE: Record<ModePref, ModePref> = { light: "dark", dark: "device", device: "light" };
const MODE_ICON = { light: Sun, dark: Moon, device: Monitor } as const;
const MODE_NAME: Record<ModePref, string> = { light: "Light", dark: "Dark", device: "Device" };

export default function TopBar() {
  const { cash } = useZestoxx();
  const { hidden } = usePrivacy();
  const market = useMarketStatus();
  const { prefs, setMode } = useTheme();
  const ModeIcon = MODE_ICON[prefs.mode];

  return (
    <div data-testid="top-bar" className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-3 py-2 md:px-4 md:py-2.5">
      <Link href="/" className="flex items-center gap-2 md:hidden">
        <div className="flex h-6 w-6 items-center justify-center rounded bg-brand-gradient font-display text-[11px] font-bold text-ink">
          Z
        </div>
        <span className="font-display text-[13px] font-semibold">ZESTOXX</span>
      </Link>
      <div className="flex min-w-0 flex-1 items-center justify-end gap-2 text-[12px] text-slate-600 md:flex-none md:justify-start md:text-[11.5px] md:text-slate-500">
        {market !== null && (
          <span
            className="flex items-center gap-2"
            title={`NSE holiday calendar for ${calendarYearsText()}, verified ${fmtIsoDate(CALENDAR.verifiedOn)} (equity derivatives segment${market.calendarCovered ? "" : "; this date is outside the calendar, so only weekday hours are applied"}).`}
          >
            <span className={"h-1.5 w-1.5 rounded-full " + (market.open ? (market.kind === "special" ? "bg-amber-500" : "bg-emerald-500") : "bg-slate-400")} />
            {market.label}
          </span>
        )}
      </div>
      {/* a phone's quick switch between light, dark and the device's setting (the full choices are in Account → Appearance) */}
      <button type="button" onClick={() => setMode(NEXT_MODE[prefs.mode])} data-compact data-testid="theme-cycle" aria-label={`Theme: ${MODE_NAME[prefs.mode]}. Change to ${MODE_NAME[NEXT_MODE[prefs.mode]]}`} className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-600 md:hidden">
        <ModeIcon size={16} aria-hidden />
      </button>
      {/* the balance is on Portfolio and Account (and in the order screens' funds line), not in the phone's top bar */}
      <div data-testid="top-bar-cash" className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-surface px-2.5 py-1 text-[12px] phone:hidden">
        <Wallet size={13} className="text-primary-600" />
        <span className="font-mono text-slate-900">{maskValue(fmtINR(cash), hidden)}</span>
      </div>
    </div>
  );
}
