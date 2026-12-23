"use client";

import React from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import Sheet, { rowClass } from "@/components/chart/Sheet";
import { SORT_CHOICES, describeSort, type SortKey, type SortState } from "@/lib/portfolio-sort";

/**
 * The Sort sheet: six choices; a tap uses one, a tap on the one in use flips it (the arrow shows which way); Clear goes back to A to Z.
 * It stays open so the flip can be seen; the close button, Escape and a tap outside close it.
 */
export function SortSheet({ sort, onPick, onClear, onClose }: { sort: SortState | null; onPick: (key: SortKey) => void; onClear: () => void; onClose: () => void }) {
  return (
    <Sheet title="Sort" onClose={onClose} testId="pf-sort-sheet">
      <p data-testid="pf-sort-state" className="px-3 pb-1 text-[12px] text-slate-500">
        {describeSort(sort)}. Tap a choice to use it; tap it again to turn it around.
      </p>
      <ul>
        {SORT_CHOICES.map((c) => {
          const on = sort?.key === c.key;
          return (
            <li key={c.key}>
              <button type="button" data-testid={`pf-sort-${c.key}`} aria-pressed={on} onClick={() => onPick(c.key)} className={rowClass(on) + " justify-between"}>
                <span>{c.label}</span>
                {on && (sort!.dir === "asc" ? <ArrowUp size={16} aria-label="low to high" data-testid="pf-sort-arrow" data-dir="asc" /> : <ArrowDown size={16} aria-label="high to low" data-testid="pf-sort-arrow" data-dir="desc" />)}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-1 border-t border-slate-100 pt-1">
        <button type="button" data-testid="pf-sort-clear" onClick={onClear} disabled={sort === null} className={rowClass() + " justify-center font-medium disabled:opacity-40"}>
          Clear
        </button>
      </div>
    </Sheet>
  );
}

/** One line of the action sheet: a 44 px button and, under it, which existing screen it opens. */
function Action({ testId, label, hint, onClick, tone }: { testId: string; label: string; hint: string; onClick: () => void; tone?: "sell" | "buy" }) {
  const border = tone === "sell" ? "border-rose-200 text-rose-600" : tone === "buy" ? "border-primary-200 text-primary-700" : "border-slate-200 text-slate-700";
  return (
    <li>
      <button type="button" data-testid={testId} onClick={onClick} className={"flex min-h-[44px] w-full items-center justify-center rounded-lg border text-[14px] font-medium " + border}>
        {label}
      </button>
      <p className="px-1 pb-1 pt-1 text-[12px] leading-snug text-slate-500">{hint}</p>
    </li>
  );
}

/**
 * What a row opens when it is tapped. Exit and Add are the screens Sell and Buy open, filled in; Add stop-loss and Add target open the order
 * screen on a sale of what is held, on that choice. Nothing here places anything: the order screen does, after its own confirmation.
 */
export function ActionSheet({ name, summary, contract, onExit, onAdd, onStop, onTarget, onClose }: { name: string; summary: string; contract: boolean; onExit: () => void; onAdd: () => void; onStop: () => void; onTarget: () => void; onClose: () => void }) {
  return (
    <Sheet title={name} onClose={onClose} testId="pf-sheet">
      <p data-testid="pf-sheet-summary" className="px-1 pb-2 font-mono text-[12px] text-slate-500">
        {summary}
      </p>
      <ul className="space-y-1 px-1 pb-1">
        <Action testId={`pf-exit-${name}`} label="Exit" tone="sell" hint="Sell everything you hold of it: opens the Sell order screen with the quantity filled in." onClick={onExit} />
        <Action testId={`pf-add-${name}`} label="Add" tone="buy" hint="Buy more: opens the Buy order screen." onClick={onAdd} />
        {!contract && <Action testId={`pf-stop-${name}`} label="Add stop-loss" hint="A sale that triggers if the price falls to your level: opens the order screen on Stop-loss." onClick={onStop} />}
        {!contract && <Action testId={`pf-target-${name}`} label="Add target" hint="A sale that triggers if the price rises to your level: opens the order screen on Target." onClick={onTarget} />}
      </ul>
    </Sheet>
  );
}
