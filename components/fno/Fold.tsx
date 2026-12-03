"use client";

import React, { useState } from "react";
import { ChevronDown } from "lucide-react";

/**
 * A section of the analyzer. On a phone it is folded behind its heading (one line, a chevron, tapped to open) so the page is not a mile long; on a
 * wider screen it is exactly what it was: a heading with the whole section under it. Nothing is removed: the folded content is in the page and opens
 * with a tap. The heading is a real button (aria-expanded) on a phone and a plain heading on a wide screen.
 */
export default function Fold({ label, title, className = "", headingClass = "font-display text-[14px] font-semibold text-slate-900", defaultOpen = false, children }: { label: string; title: string; className?: string; headingClass?: string; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section aria-label={label} className={className}>
      <h2 className={headingClass + " max-md:hidden"}>{title}</h2>
      <h2 className="md:hidden">
        <button type="button" data-fold={label} aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-h-[32px] w-full items-center justify-between gap-2 text-left font-display text-[13px] font-semibold text-slate-900">
          <span>{title}</span>
          <ChevronDown size={16} aria-hidden className={"shrink-0 text-slate-500 transition-transform " + (open ? "rotate-180" : "")} />
        </button>
      </h2>
      <div className={open ? "" : "max-md:hidden"}>{children}</div>
    </section>
  );
}
