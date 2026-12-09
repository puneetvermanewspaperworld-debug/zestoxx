import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DRAFT_LINE, FOOTER_LEGAL, LEGAL_PAGES } from "./legal-pages";
import { GUEST_COOKIE, GUEST_COOKIE_MAX_AGE, GUEST_CREATION_KEEP_DAYS, GUEST_IDLE_DAYS, STARTING_CASH } from "./guest";

/**
 * The legal pages are drafts for a lawyer, in plain words, written from what the app does. These tests keep them tied to the code (the numbers they quote are
 * the code's own), keep them clear of claims they must not make, and keep the links in place.
 */
const read = (f: string) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const flat = (s: string) => s.replace(/\s+/g, " ").replace(/&rsquo;/g, "’").replace(/&ldquo;|&rdquo;/g, '"');
const pageFile = (href: string) => `app${href}/page.tsx`;
const text = (href: string) => flat(read(pageFile(href)));

describe("the legal pages exist and are framed the same way", () => {
  it("there are four: Terms, Privacy, Risk disclosure, Data sources and attribution", () => {
    assert.deepEqual(LEGAL_PAGES.map((p) => p.href), ["/terms", "/privacy", "/risk", "/data-sources"]);
  });
  it("each page file uses the shared frame and names itself as the current page", () => {
    for (const p of LEGAL_PAGES) {
      const src = read(pageFile(p.href));
      assert.match(src, /<LegalPage /, p.href);
      assert.ok(src.includes(`current="${p.href}"`), p.href);
      assert.match(src, /Draft for legal review, not final/, `${p.href} says so in its description`);
    }
  });
  it("the frame shows the draft line before anything else", () => {
    assert.equal(DRAFT_LINE, "Draft for legal review, not final");
    const frame = read("components/LegalPage.tsx");
    assert.ok(frame.indexOf("{DRAFT_LINE}") > 0 && frame.indexOf("{DRAFT_LINE}") < frame.indexOf("<main"), "the draft line comes before the page text");
  });
});

describe("the text says what the code does", () => {
  const privacy = text("/privacy");
  it("quotes the code's own numbers and names", () => {
    assert.equal(GUEST_IDLE_DAYS, 90);
    assert.match(privacy, new RegExp(`not been seen for ${GUEST_IDLE_DAYS} days`));
    assert.match(privacy, new RegExp(`deleted after ${GUEST_CREATION_KEEP_DAYS} days`));
    assert.match(privacy, new RegExp(`called <code>${GUEST_COOKIE}</code>`));
    assert.equal(GUEST_COOKIE_MAX_AGE, 365 * 24 * 60 * 60);
    assert.match(privacy, /kept for a year/);
    assert.equal(STARTING_CASH, 1_000_000);
    assert.match(text("/terms"), /₹10,00,000/);
    assert.match(text("/terms"), new RegExp(`not opened for ${GUEST_IDLE_DAYS} days`));
  });
  it("say there is no sign-up and no KYC, and paper money only", () => {
    assert.match(privacy, /no sign-up and no KYC/);
    assert.match(privacy, /Paper money only/);
    assert.match(text("/terms"), /No real order is ever sent to an exchange or a broker/);
  });
});

describe("the claims the pages must not make", () => {
  const all = LEGAL_PAGES.map((p) => text(p.href)).join("\n");
  it("never claim to be registered with a regulator, or promise results", () => {
    for (const re of [/SEBI[- ]registered/i, /registered with SEBI/i, /SEBI registration (no|number)/i, /guaranteed returns?/i, /risk[- ]free/i, /we recommend/i, /you should (buy|sell)/i, /complies with/i, /compliant/i]) {
      assert.doesNotMatch(all, re);
    }
  });
  it("the risk page says it is not a broker or adviser and gives no advice, without claiming registration", () => {
    const risk = text("/risk");
    assert.match(risk, /does not claim to be registered as a broker, investment adviser, research analyst/);
    assert.match(risk, /does not give investment advice/);
    assert.match(risk, /does not place orders with any exchange or broker/);
  });
  it("the sources page names Upstox, NSE, CoinGecko and TradingView Lightweight Charts, leaves AMFI out (not shipped), and marks open rights questions as open", () => {
    const d = text("/data-sources");
    for (const n of ["Upstox", "NSE", "CoinGecko", "TradingView Lightweight Charts"]) assert.ok(d.includes(`<h2>${n}</h2>`), n);
    assert.doesNotMatch(d, /AMFI/);
    assert.match(d, /subject to Upstox’s terms and display rights/);
    assert.match(d, /to be confirmed before publishing/);
    assert.match(d, /ATTRIBUTION_NOTICE/);
  });
});

describe("the links", () => {
  it("every footer and Account link goes to a page that exists", () => {
    for (const l of [...FOOTER_LEGAL, ...LEGAL_PAGES]) assert.ok(fs.existsSync(pageFile(l.href)), l.href);
    assert.deepEqual(FOOTER_LEGAL.map((l) => l.href), LEGAL_PAGES.map((l) => l.href));
  });
  it("the landing footer and the Account page use them", () => {
    assert.match(read("components/Landing.tsx"), /FOOTER_LEGAL\.map/);
    assert.match(read("components/LegalLinks.tsx"), /LEGAL_PAGES\.map/);
    assert.match(read("components/phone/PhoneAccount.tsx"), /<LegalLinks \/>/);
  });
});
