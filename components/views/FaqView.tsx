"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { ChevronLeft, CircleHelp } from "lucide-react";
import { FAQ_SECTIONS, type FaqBlock } from "@/lib/faq";

function Block({ b }: { b: FaqBlock }) {
  if (b.kind === "p") return <p className="text-[13px] leading-relaxed text-slate-700">{b.text}</p>;
  return (
    <ul className="list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-slate-700">
      {b.items.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ul>
  );
}

/** Mark the answer the address names (…/faq#averages) and bring it into view; a new hash does the same. */
function useTarget() {
  useEffect(() => {
    const go = () => {
      const id = decodeURIComponent(window.location.hash.replace(/^#/, ""));
      for (const el of document.querySelectorAll<HTMLElement>("[data-faq-item]")) delete el.dataset.target;
      const el = id ? document.getElementById(id) : null;
      if (el && el.hasAttribute("data-faq-item")) {
        el.dataset.target = "1";
        el.scrollIntoView({ block: "start" });
      }
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, []);
}

/**
 * Account → Help → FAQ. The long "how to read this" explanations that the screens keep one line of; each answer has an address (/app/faq#<id>) that
 * the "Learn more" links use. Text is in lib/faq.ts.
 */
export default function FaqView() {
  useTarget();
  return (
    <div className="mx-auto max-w-2xl space-y-4" data-testid="faq-view">
      <div>
        <Link href="/app/account" data-testid="faq-back" className="mb-1 inline-flex items-center gap-1 text-[13px] font-medium text-primary-700">
          <ChevronLeft size={16} aria-hidden /> Account
        </Link>
        <h1 className="flex items-center gap-2 font-display text-[18px] font-semibold text-slate-900">
          <CircleHelp size={18} className="text-primary-600" aria-hidden /> FAQ
        </h1>
        <p className="mt-1 text-[12px] text-slate-500">How to read the charts and tables. The screens keep one short line and link here for the rest. Educational data, not a recommendation.</p>
      </div>

      <nav aria-label="Questions" data-testid="faq-index" className="rounded-xl border border-slate-200 bg-surface p-3">
        {FAQ_SECTIONS.map((s) => (
          <div key={s.id} className="mb-2 last:mb-0">
            <h2 className="font-display text-[12px] font-medium uppercase tracking-wide text-slate-500">{s.title}</h2>
            <ul className="mt-1">
              {s.items.map((i) => (
                <li key={i.id}>
                  <a href={`#${i.id}`} data-testid={`faq-index-${i.id}`} className="block py-1.5 text-[13px] text-primary-700 underline underline-offset-2">
                    {i.question}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      {FAQ_SECTIONS.map((s) => (
        <section key={s.id} aria-label={s.title} className="space-y-3">
          <h2 className="px-1 font-display text-[12px] font-medium uppercase tracking-wide text-slate-500">{s.title}</h2>
          {s.items.map((i) => (
            <article
              key={i.id}
              id={i.id}
              data-faq-item
              data-testid={`faq-${i.id}`}
              className="scroll-mt-3 space-y-2 rounded-xl border border-slate-200 bg-surface p-4 data-[target=1]:border-primary data-[target=1]:ring-2 data-[target=1]:ring-primary/30"
            >
              <h3 className="font-display text-[14px] font-semibold text-slate-900">{i.question}</h3>
              {i.answer.map((b, n) => (
                <Block key={n} b={b} />
              ))}
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}
