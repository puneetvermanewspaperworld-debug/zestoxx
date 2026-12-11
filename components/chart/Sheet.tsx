"use client";

import React, { useRef } from "react";
import { X } from "lucide-react";
import { useDialogFocus } from "@/components/useDialogFocus";

/**
 * A menu sheet over the chart: a bottom sheet on a phone, a centred panel on a wide screen. Escape, the close button and a tap outside
 * close it. Rendered in place (not in a portal) so it also shows inside the chart's fullscreen view. Every control in it is 44 px.
 */
export default function Sheet({ title, onClose, children, testId, large }: { title: string; onClose: () => void; children: React.ReactNode; testId?: string; large?: boolean }) {
  const panel = useRef<HTMLDivElement | null>(null);
  useDialogFocus(panel, onClose);
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={title} data-testid={testId}>
      <button type="button" aria-label="Close menu" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-black/40" data-testid="sheet-backdrop" />
      <div ref={panel} tabIndex={-1} className="relative z-10 flex max-h-[85dvh] w-full flex-col rounded-t-2xl bg-surface shadow-2xl outline-none sm:w-[460px] sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-4">
          <h2 className={large ? "text-[19px] font-normal text-slate-900" : "font-display text-[14px] font-semibold text-slate-900"}>{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} data-testid="sheet-close" className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:text-slate-900">
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="overflow-y-auto p-2">{children}</div>
      </div>
    </div>
  );
}

/** A 44 px row of a menu. */
export const rowClass = (on = false) =>
  "flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 text-left text-[13px] transition-colors " + (on ? "bg-primary-50 text-primary-700" : "text-slate-700 hover:bg-slate-50");

/** A 44 px button of the chart's control row. */
export const controlBtn = (on = false) =>
  "flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors " +
  (on ? "border-primary-300 bg-primary-50 text-primary-700" : "border-slate-200 bg-surface text-slate-600 hover:text-slate-900");

export function Badge({ children }: { children: React.ReactNode }) {
  return <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700">{children}</span>;
}
