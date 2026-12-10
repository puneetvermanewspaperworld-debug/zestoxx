"use client";

import React from "react";

/** The button under a long list that shows the rest of it: "Show older orders (400 more)". Nothing when the whole list is already shown. */
export default function ShowOlder({ hidden, noun = "orders", onClick }: { hidden: number; noun?: string; onClick: () => void }) {
  if (hidden <= 0) return null;
  return (
    <button
      type="button"
      data-testid="show-older"
      onClick={onClick}
      className="flex min-h-[44px] w-full items-center justify-center rounded-lg border border-slate-200 bg-surface px-3 text-[13px] font-medium text-primary-700"
    >
      Show older {noun} ({hidden} more)
    </button>
  );
}
