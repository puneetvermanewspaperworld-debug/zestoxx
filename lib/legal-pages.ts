/** The public legal pages: where they are, what they are called, and the line every one of them shows at the top. */
export const DRAFT_LINE = "Draft for legal review, not final";

export interface LegalLink {
  href: string;
  title: string;
}

export const LEGAL_PAGES: readonly LegalLink[] = [
  { href: "/terms", title: "Terms" },
  { href: "/privacy", title: "Privacy" },
  { href: "/risk", title: "Risk disclosure and not a broker or adviser" },
  { href: "/data-sources", title: "Data sources and attribution" },
];

/** Where the footer and Account link to, in the short form used in a footer column. */
export const FOOTER_LEGAL: readonly LegalLink[] = [
  { href: "/terms", title: "Terms" },
  { href: "/privacy", title: "Privacy" },
  { href: "/risk", title: "Risk disclosure" },
  { href: "/data-sources", title: "Data sources" },
];
