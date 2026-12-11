import React from "react";
import Link from "next/link";
import { DRAFT_LINE, LEGAL_PAGES } from "@/lib/legal-pages";

/**
 * The frame of a legal page: the draft line first (above everything), then the title, the text, and links to the other legal pages.
 * A plain server component: no script is needed to read these pages. Built for a phone first (one column, 16 px text, no fixed widths).
 */
export default function LegalPage({ title, updated, children, current }: { title: string; updated: string; children: React.ReactNode; current: string }) {
  return (
    <div className="min-h-dvh bg-surface text-slate-900">
      <p role="note" data-testid="legal-draft" className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-[13px] font-semibold text-amber-900">
        {DRAFT_LINE}
      </p>
      <main className="mx-auto max-w-2xl px-4 pb-16 pt-5 text-[15px] leading-relaxed [&_h2]:mt-7 [&_h2]:font-display [&_h2]:text-[17px] [&_h2]:font-semibold [&_li]:mt-1.5 [&_p]:mt-2.5 [&_ul]:mt-2 [&_ul]:list-disc [&_ul]:pl-5">
        <Link href="/" className="inline-flex min-h-[44px] items-center text-[13px] font-medium text-primary-600 hover:underline">
          ← Zestoxx home
        </Link>
        <h1 className="mt-1 font-display text-[24px] font-semibold leading-tight">{title}</h1>
        <p className="mt-1 text-[12px] text-slate-500">Last changed: {updated}</p>
        {children}
        <nav aria-label="Legal pages" data-testid="legal-nav" className="mt-10 border-t border-slate-200 pt-4">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">All legal pages</p>
          <ul className="mt-1 !list-none !pl-0">
            {LEGAL_PAGES.map((p) => (
              <li key={p.href}>
                {p.href === current ? (
                  <span className="flex min-h-[44px] items-center text-slate-500" aria-current="page">
                    {p.title}
                  </span>
                ) : (
                  <Link href={p.href} className="flex min-h-[44px] items-center text-primary-600 hover:underline">
                    {p.title}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </nav>
      </main>
    </div>
  );
}
