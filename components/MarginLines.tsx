"use client";

import React from "react";
import { fmtINR } from "@/lib/helpers";
import { MARGIN_UNAVAILABLE, blockedBy, upstoxMarginText, type UpstoxMargin } from "@/lib/margin";
import { maskValue } from "@/lib/privacy";
import { usePrivacy } from "@/components/usePrivacy";

/**
 * The two lines every buy and sell ticket shares, so that the wording and the privacy masking are one thing in one place (the phone's share and option
 * tickets, the desktop order panel and the desktop option form all use them).
 */

/** What a purchase blocks and the virtual cash left after it: shown when the order fits the cash (when it does not, the funds message says so). Masked in privacy mode. */
export function CashLeft({ qty, price, cash, what = "amount", className = "" }: { qty: number | null; price: number | null; cash: number; what?: "amount" | "premium"; className?: string }) {
  const { hidden } = usePrivacy();
  const b = blockedBy(qty, price, cash);
  if (!b || b.short) return null;
  return (
    <p data-testid="funds-after" className={className}>
      This blocks the {what} above. Virtual cash left after it: <span className="font-mono text-slate-900">{maskValue(fmtINR(b.after as number), hidden)}</span>
    </p>
  );
}

/**
 * The line for a sale of something not held (it would be a short, which paper trading cannot open): Upstox's own margin figure when it answered (an
 * option), else "Margin for this is not available in paper trading." Never an estimate. `lead` says which button it is about where a ticket offers both.
 */
export function ShortMarginLine({ margin, settled, hasKey, lead = "", className = "" }: { margin: UpstoxMargin | null; settled: boolean; hasKey: boolean; lead?: string; className?: string }) {
  const { hidden } = usePrivacy();
  if (hasKey && !settled) return null;
  return (
    <p data-testid="margin-line" className={className}>
      {lead}
      {margin ? upstoxMarginText(margin, maskValue(fmtINR(margin.required), hidden)) : MARGIN_UNAVAILABLE}
    </p>
  );
}
