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
