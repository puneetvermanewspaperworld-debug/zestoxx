import React from "react";
import Link from "next/link";
import { LEGAL_PAGES } from "@/lib/legal-pages";

/** Links to the legal pages, for the Account page. */
export default function LegalLinks() {
  return (
    <section className="rounded-xl border border-slate-200 bg-surface p-4" aria-label="Legal" data-testid="account-legal">
      <h3 className="mb-1 font-display text-[13px] font-semibold text-slate-900">Legal and data</h3>
      <ul>
        {LEGAL_PAGES.map((p) => (
          <li key={p.href}>
            <Link href={p.href} className="flex min-h-[44px] items-center text-[13px] text-primary-600 hover:underline">
              {p.title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
