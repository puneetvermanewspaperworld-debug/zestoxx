"use client";

import React, { useRef, useState } from "react";
import { ArrowLeft, ChevronDown, CircleHelp, Info, Minus, Plus } from "lucide-react";
import Sheet from "@/components/chart/Sheet";
import { useDialogFocus } from "@/components/useDialogFocus";
import { fmt, fmtSigned } from "@/lib/helpers";
import type { AssetType } from "@/lib/types";

/**
 * The order ticket and the position ticket: one family. Every measure is a token in app/globals.css (--ticket-*), every colour is the theme's (up, down, primary), so the
 * light, dark and colour-blind looks all follow. The parts here are shared by the share ticket (OrderScreen), the option ticket (OptionScreen) and the ticket of a position
 * or a holding, which is the same screen with a summary card and a mode strip above its controls.
 */
export const ticketUi = {
  card: "rounded-[var(--ticket-radius)] border border-slate-200 bg-surface",
  control: "min-h-[var(--ticket-control-h)]",
  gap: "space-y-[var(--ticket-gap)]",
  body: "p-[var(--ticket-pad)]",
  label: "text-[14px] font-medium text-slate-800",
  small: "text-[12px] leading-snug text-slate-500",
};

export interface TicketHead {
  /** the symbol, or the contract's name */
  name: string;
  exchange: string;
  price: number | null;
  type: AssetType;
  change?: number | null;
  /** the day's change in percent, or null when there is no previous close */
  pct: number | null;
  noPriceText?: string;
}

export interface TicketFooter {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  tone: "buy" | "sell" | "primary";
  testId?: string;
}

/**
 * The shell: a header (the back arrow, the name and exchange, the price and the day's change under it, the Paper trade chip and, for a position, a "?" that lists what the
 * modes do), a body that scrolls, and the main button pinned at the foot, always in view, with one small line under it.
 */
export function TicketScreen({ head, label, onBack, help, helpTitle = "About this screen", footer, noteLine, noteMore, children }: { head: TicketHead; /** the action, for a screen reader and the dialog's name */ label: string; onBack: () => void; help?: React.ReactNode; helpTitle?: string; footer?: TicketFooter; /** the one small line under the button */ noteLine?: string; /** what the line's info icon opens, in full */ noteMore?: React.ReactNode; children: React.ReactNode }) {
  const panel = useRef<HTMLDivElement | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  // while a sheet of this screen is open it is the dialog that handles Escape
  useDialogFocus(panel, () => {
    if (!helpOpen && !noteOpen) onBack();
  });
  const tone = head.pct == null || head.pct === 0 ? "text-slate-600" : head.pct > 0 ? "text-emerald-600" : "text-rose-500";
  const bg = { buy: "bg-up-600", sell: "bg-down-600", primary: "bg-primary" }[footer?.tone ?? "primary"];
  return (
    <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`${label} ${head.name}`} data-testid="action-screen" className="zx-app fixed inset-0 z-[80] flex flex-col bg-slate-100 outline-none">
      <header className="flex shrink-0 items-center gap-1 border-b border-slate-200 bg-surface py-1.5 pl-1 pr-2">
        <button type="button" onClick={onBack} aria-label="Back" data-testid="action-back" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-700">
          <ArrowLeft size={20} aria-hidden />
        </button>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="flex items-baseline gap-1.5">
            <h1 data-testid="action-symbol" className="truncate text-[15px] font-semibold text-slate-900">
              {head.name}
            </h1>
            <span data-testid="strip-exchange" className="shrink-0 text-[12px] text-slate-500">
              {head.exchange}
            </span>
          </div>
          <div className="mt-0.5 flex items-baseline gap-2 font-mono text-[13px]">
            <span data-testid="strip-price" className={head.price == null ? "text-slate-500" : tone}>
              {head.price == null ? (head.noPriceText ?? "--") : fmt(head.price, head.type)}
            </span>
            {head.price != null && head.change != null && (
              // on the narrowest phones the "?" of a position's ticket takes the room of the rupee change: the percentage says the same
              <span data-testid="strip-change" className={tone + (help != null ? " hidden min-[380px]:inline" : "")}>
                {fmtSigned(head.change, 2)}
              </span>
            )}
            {head.price != null && (
              <span data-testid="strip-pct" className={tone}>
                {head.pct == null ? "--" : fmtSigned(head.pct, 2, "%")}
              </span>
            )}
          </div>
        </div>
        <span data-testid="paper-badge" className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[12px] font-medium text-amber-800">
          Paper trade
        </span>
        {help != null && (
          <button type="button" onClick={() => setHelpOpen(true)} aria-label="What the choices do" title="What the choices do" aria-haspopup="dialog" data-testid="ticket-help" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-600">
            <CircleHelp size={19} aria-hidden />
          </button>
        )}
      </header>
      <span data-testid="action-label" className="sr-only">
        {label}
      </span>
      <div data-testid="action-body" className="min-h-0 flex-1 space-y-[var(--ticket-gap)] overflow-y-auto p-[var(--ticket-pad)] pb-6">
        {children}
      </div>
      {footer && (
        <div className="shrink-0 border-t border-slate-200 bg-surface px-[var(--ticket-pad)] pt-[var(--ticket-pad)] pb-[calc(8px+env(safe-area-inset-bottom))]">
          <button type="button" onClick={footer.onPress} disabled={footer.disabled} data-testid={footer.testId ?? "action-submit"} className={"h-[var(--btn-primary-h)] w-full rounded-[var(--ticket-radius)] text-[14px] font-semibold text-white disabled:opacity-40 " + bg}>
            {footer.label}
          </button>
          {noteLine != null && (
            <div className="mt-1 flex min-h-[20px] items-center justify-center gap-1 text-[12px] text-slate-500">
              <span data-testid="ticket-note-line">{noteLine}</span>
              {noteMore != null && (
                <button type="button" onClick={() => setNoteOpen(true)} aria-label="More about this order" title="More about this order" aria-haspopup="dialog" data-compact data-testid="ticket-note-info" className="flex h-5 w-5 items-center justify-center rounded-full text-slate-500">
                  <Info size={14} aria-hidden />
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {helpOpen && (
        <Sheet title={helpTitle} onClose={() => setHelpOpen(false)} testId="ticket-help-sheet">
          {help}
        </Sheet>
      )}
      {noteOpen && (
        <Sheet title="About this order" onClose={() => setNoteOpen(false)} testId="ticket-note-sheet">
          <div className="space-y-2 p-2">{noteMore}</div>
        </Sheet>
      )}
    </div>
  );
}

/** The small "i" of a row: it opens the row's explanation, one line, under the row. */
export function InfoDot({ open, onToggle, label, testId }: { open: boolean; onToggle: () => void; label: string; testId?: string }) {
  return (
    <button type="button" data-compact onClick={onToggle} aria-label={`About ${label}`} aria-expanded={open} data-testid={testId} className={"flex h-6 w-6 shrink-0 items-center justify-center rounded-full " + (open ? "text-primary-700" : "text-slate-500")}>
      <Info size={15} aria-hidden />
    </button>
  );
}

/** One segmented control: the choices fill the row side by side; the one in use is filled. `tone` colours it (Buy green, Sell red) or leaves it the theme's primary. */
export function Segments<T extends string>({ label, value, onChange, options, testId, size = "md" }: { label: string; value: T; onChange: (v: T) => void; options: { id: T; label: string; testId?: string; tone?: "buy" | "sell" }[]; testId?: string; size?: "md" | "sm" }) {
  return (
    <div role="radiogroup" aria-label={label} data-testid={testId} className={"flex gap-1 rounded-[var(--ticket-radius)] bg-slate-200/70 p-1"}>
      {options.map((o) => {
        const on = value === o.id;
        const fill = o.tone === "buy" ? "bg-up-600 text-white" : o.tone === "sell" ? "bg-down-600 text-white" : "bg-primary text-on-primary";
        return (
          <button key={o.id} type="button" role="radio" data-compact aria-checked={on} data-testid={o.testId} onClick={() => onChange(o.id)} className={"min-w-0 flex-1 rounded-[calc(var(--ticket-radius)-4px)] px-1 font-semibold whitespace-nowrap " + (size === "sm" ? "min-h-[36px] text-[12px] " : "min-h-[36px] text-[14px] ") + (on ? fill : "text-slate-700")}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Two or three chips on a row (Market, Limit): the one in use has the theme's primary outline. */
export function Chips<T extends string>({ label, value, onChange, options, testId }: { label: string; value: T; onChange: (v: T) => void; options: { id: T; label: string; testId?: string }[]; testId?: string }) {
  return (
    <div role="radiogroup" aria-label={label} data-testid={testId} className="flex gap-2">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" data-compact aria-checked={value === o.id} data-testid={o.testId} onClick={() => onChange(o.id)} className={"h-10 min-w-[84px] flex-1 rounded-[var(--ticket-radius)] border px-3 text-[13px] font-medium " + (value === o.id ? "border-primary-600 bg-primary-50 text-primary-700" : "border-slate-200 bg-surface text-slate-700")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A quantity (or lots) with a minus and a plus, a number you can type, and a small chip that fills the most (cash) or all (held). */
export function QtyStepper({ id, testId, label, value, onChange, error, chip, unit }: { id: string; testId: string; label: string; value: string; onChange: (v: string) => void; error?: boolean; chip?: { label: string; value: number; title?: string } | null; unit?: string }) {
  const n = /^\d+$/.test(value.trim()) && Number(value) >= 1 ? Number(value) : null;
  const step = (d: number) => onChange(String(Math.max(1, (n ?? (d > 0 ? 0 : 2)) + d)));
  const btn = "flex h-[var(--ticket-control-h)] w-[var(--ticket-control-h)] shrink-0 items-center justify-center rounded-[var(--ticket-radius)] border border-slate-200 bg-surface text-slate-700 disabled:opacity-40";
  return (
    <div className="flex items-center gap-2">
      <button type="button" data-compact aria-label={`Decrease ${label.toLowerCase()}`} data-testid="qty-minus" disabled={n != null && n <= 1} onClick={() => step(-1)} className={btn}>
        <Minus size={18} aria-hidden />
      </button>
      <div className={"flex min-w-0 flex-1 items-center rounded-[var(--ticket-radius)] border bg-surface " + (error ? "border-rose-400" : "border-slate-200 focus-within:border-primary-500")}>
        <input id={id} data-testid={testId} aria-label={label} aria-invalid={error || undefined} inputMode="numeric" value={value} autoComplete="off" autoCorrect="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} className="min-h-[var(--ticket-control-h)] min-w-0 flex-1 bg-transparent px-2 text-center font-mono text-slate-900 outline-none" />
        {unit && <span className="shrink-0 pr-3 text-[12px] text-slate-500">{unit}</span>}
      </div>
      <button type="button" data-compact aria-label={`Increase ${label.toLowerCase()}`} data-testid="qty-plus" onClick={() => step(1)} className={btn}>
        <Plus size={18} aria-hidden />
      </button>
      {chip && (
        <button type="button" data-compact data-testid="qty-max" title={chip.title} aria-label={chip.title ?? chip.label} onClick={() => onChange(String(chip.value))} className="h-9 shrink-0 rounded-full border border-primary-200 bg-primary-50 px-3 text-[12px] font-semibold text-primary-700">
          {chip.label}
        </button>
      )}
    </div>
  );
}

/** A labelled field of the ticket: the label (with its "i"), the field, and a small line under it. */
export function TicketField({ label, htmlFor, info, hint, children, testId }: { label: string; htmlFor?: string; /** the one-line explanation behind the "i" */ info?: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode; testId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-testid={testId}>
      <div className="mb-1 flex items-center gap-1">
        <label htmlFor={htmlFor} className={ticketUi.label}>
          {label}
        </label>
        {info != null && <InfoDot open={open} onToggle={() => setOpen((v) => !v)} label={label} testId={testId ? `${testId}-info` : undefined} />}
      </div>
      {open && info != null && (
        <p data-testid={testId ? `${testId}-info-text` : undefined} className={ticketUi.small + " mb-1.5"}>
          {info}
        </p>
      )}
      {children}
      {hint != null && hint !== false && <div className={"mt-1 " + ticketUi.small}>{hint}</div>}
    </div>
  );
}

/** A row of the "More options" fold: a name, its "i", and a switch; what the switch turns on is shown under it. */
export function SwitchRow({ id, label, info, on, onChange, children, testId }: { id: string; label: string; info: React.ReactNode; on: boolean; onChange: (on: boolean) => void; children?: React.ReactNode; testId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-testid={`row-${id}`} className="px-3">
      <div className="flex min-h-[var(--ticket-control-h)] items-center gap-1">
        <span className={"flex-1 " + ticketUi.label}>{label}</span>
        <InfoDot open={open} onToggle={() => setOpen((v) => !v)} label={label} testId={`info-${id}`} />
        <button type="button" role="switch" data-compact aria-checked={on} aria-label={label} data-testid={testId} onClick={() => onChange(!on)} className={"relative ml-1 h-7 w-12 shrink-0 rounded-full transition-colors " + (on ? "bg-primary" : "bg-slate-300")}>
          <span aria-hidden className={"absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all " + (on ? "left-[22px]" : "left-0.5")} />
        </button>
      </div>
      {open && (
        <p data-testid={`info-text-${id}`} className={ticketUi.small + " pb-1.5"}>
          {info}
        </p>
      )}
      {on && children != null && <div className="space-y-2.5 pb-3 pt-0.5">{children}</div>}
    </div>
  );
}

/** A row of the fold that opens another screen (a GTT): the name, its "i", and an arrow. */
export function LinkRow({ id, label, info, onPress, testId }: { id: string; label: string; info: React.ReactNode; onPress: () => void; testId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-testid={`row-${id}`} className="px-3">
      <div className="flex min-h-[var(--ticket-control-h)] items-center gap-1">
        <button type="button" data-compact onClick={onPress} data-testid={testId} className={"flex min-h-[var(--ticket-control-h)] flex-1 items-center text-left text-primary-700 " + ticketUi.label}>
          {label}
        </button>
        <InfoDot open={open} onToggle={() => setOpen((v) => !v)} label={label} testId={`info-${id}`} />
      </div>
      {open && (
        <p data-testid={`info-text-${id}`} className={ticketUi.small + " pb-1.5"}>
          {info}
        </p>
      )}
    </div>
  );
}

/** The "More options" fold: closed, it is one slim row. */
export function MoreOptions({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section data-testid="more-options" className={ticketUi.card}>
      <button type="button" aria-expanded={open} data-testid="more-options-toggle" onClick={() => setOpen((v) => !v)} className="flex min-h-[var(--ticket-control-h)] w-full items-center justify-between px-3 text-[14px] font-medium text-slate-800">
        More options
        <ChevronDown size={18} aria-hidden className={"text-slate-500 transition-transform " + (open ? "rotate-180" : "")} />
      </button>
      {open && <div data-testid="more-options-body" className="divide-y divide-slate-100 border-t border-slate-100">{children}</div>}
    </section>
  );
}
