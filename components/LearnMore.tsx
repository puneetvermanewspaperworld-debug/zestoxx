import React from "react";
import Link from "next/link";
import { faqHref } from "@/lib/faq";

/**
 * "Learn more": the link a short line on a screen carries to its full explanation in the FAQ (Account → Help → FAQ). The answer is the one with this id
 * in lib/faq.ts, and the FAQ page scrolls to it.
 */
export default function LearnMore({ id, className = "" }: { id: string; className?: string }) {
  return (
    <Link href={faqHref(id)} data-testid={`learn-more-${id}`} className={"whitespace-nowrap font-medium text-primary-700 underline underline-offset-2 " + className}>
      Learn more
    </Link>
  );
}
