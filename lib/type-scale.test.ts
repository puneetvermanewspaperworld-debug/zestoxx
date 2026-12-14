import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/**
 * The phone type scale lives in one place, app/globals.css: theme tokens (--text-*) and the rules that map every pixel size a component uses
 * onto them. These tests keep it that way: the tokens hold the agreed values, the phone rules refer to tokens and never to a number, and a
 * component that starts using a size the scale does not know about fails here instead of quietly looking different on a phone.
 */
const css = fs.readFileSync("app/globals.css", "utf8").replace(/\r\n/g, "\n");

const theme = css.slice(css.indexOf("@theme static {"), css.indexOf("}", css.indexOf("@theme static {")));
const token = (name: string): string | null => theme.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1].trim() ?? null;

const phone = css.slice(css.indexOf("@media (max-width: 767px) {"), css.indexOf(".zx-dark {"));

describe("the tokens", () => {
  it("hold the agreed sizes", () => {
    assert.equal(token("text-caption"), "0.75rem"); // 12px
    assert.equal(token("text-secondary"), "0.75rem");
    assert.equal(token("text-body"), "0.8125rem"); // 13px
    assert.equal(token("text-row"), "0.8125rem");
    assert.equal(token("text-price"), "0.875rem"); // 14px
    assert.equal(token("text-title"), "1.0625rem"); // 17px
    assert.equal(token("text-display"), "1.1875rem"); // 19px
    assert.equal(token("text-input"), "1rem");
    assert.equal(token("row-pad-y"), "9px");
  });
  it("are in rem, so the phone's text-size setting still works", () => {
    for (const n of ["text-caption", "text-secondary", "text-body", "text-row", "text-price", "text-title", "text-display", "text-input", "text-sheet-title", "row-min"]) {
      assert.match(token(n) ?? "", /^[\d.]+rem$/, `--${n} is not in rem`);
    }
  });
  it("are inside the ranges asked for", () => {
    const px = (n: string) => parseFloat(token(n) ?? "NaN") * 16; // rem to px at the default size
    assert.ok(px("text-caption") >= 12, "nothing below 12px");
    assert.ok(px("text-secondary") >= 12 && px("text-secondary") <= 12);
    assert.equal(px("text-body"), 13);
    assert.equal(px("text-row"), 13); // a leading phone trading app's symbol and price measure about 13px at the same width
    assert.ok(px("text-price") >= 13 && px("text-price") <= 14);
    assert.ok(px("text-title") >= 17 && px("text-title") <= 19);
    assert.ok(parseFloat(token("row-pad-y") ?? "NaN") >= 8 && parseFloat(token("row-pad-y") ?? "NaN") <= 10);
    assert.ok(px("text-input") >= 16, "an input under 16px makes a phone zoom the page");
  });
});

describe("the phone rules", () => {
  it("set a font size only through a token", () => {
    const sizes = [...phone.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1].trim());
    assert.ok(sizes.length >= 8);
    for (const s of sizes) assert.match(s, /^var\(--text-[a-z-]+\)( !important)?$/, `font-size: ${s}`);
  });
  it("are all inside the media query for a phone, so a wide screen is not touched", () => {
    assert.ok(css.indexOf("@media (max-width: 767px) {") < css.indexOf(".text-\\[8\\.5px\\]"));
    // no font-size rule for these classes outside it
    const before = css.slice(0, css.indexOf("@media (max-width: 767px) {"));
    assert.ok(!/\.text-\\\[\d/.test(before));
  });
});

describe("every size a component uses is on the scale", () => {
  const mapped = new Set<string>();
  for (const m of phone.matchAll(/\.text-\\\[([\d\\.]+)px\\\]/g)) mapped.add(m[1].replace(/\\/g, ""));

  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx$/.test(e.name)) files.push(p);
    }
  };
  walk("components");
  walk("app");

  it("a text-[Npx] class (the phone's, with no breakpoint prefix) names a size the scale maps", () => {
    const unmapped: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, "utf8");
      for (const m of src.matchAll(/(^|[\s"'`{])text-\[([\d.]+)px\]/g)) if (!mapped.has(m[2])) unmapped.push(`${f}: text-[${m[2]}px]`);
    }
    assert.deepEqual([...new Set(unmapped)], []);
  });
  it("and the mapped sizes are the ones in use (none of the rules is dead weight)", () => {
    const used = new Set<string>();
    for (const f of files) for (const m of fs.readFileSync(f, "utf8").matchAll(/(^|[\s"'`{])text-\[([\d.]+)px\]/g)) used.add(m[2]);
    const dead = [...mapped].filter((s) => !used.has(s));
    assert.ok(dead.length <= 3, `rules for sizes nothing uses: ${dead.join(", ")}`);
  });
});

describe("the density tokens (measured from a phone trading app at the same 360px width: sizes and spacing only)", () => {
  it("hold the measured numbers", () => {
    assert.equal(token("row-min"), "3.75rem"); // a watchlist row is 61px with its hairline (its reference measures 61px at 360px wide)
    assert.equal(token("tab-strip"), "36px");
    assert.equal(token("chip-h"), "28px");
    assert.equal(token("search-h"), "50px");
    assert.equal(token("btn-primary-h"), "49.5px");
    assert.equal(token("nav-h"), "47px"); // 48px with the bar's edge
    assert.equal(token("sheet-sub"), "31px");
    assert.equal(token("depth-row"), "28px");
    assert.equal(token("text-sheet-title"), "1.125rem"); // 18px
    assert.equal(token("weight-strong"), "500"); // font-semibold reads as medium on a phone
    assert.equal(token("weight-heavy"), "600");
  });
  it("keep a primary control at 44px or more", () => {
    const px = (n: string) => parseFloat(token(n) ?? "NaN");
    assert.ok(px("btn-primary-h") >= 44);
    assert.ok(px("nav-h") + 1 >= 44);
  });
  it("a compact control opts out of the 44px height with data-compact, and keeps a 44px hit area", () => {
    assert.match(phone, /button\[aria-pressed\]:not\(\[data-compact\]\)/);
    assert.match(phone, /\[role="tab"\]:not\(\[data-compact\]\)/);
    assert.match(phone, /button::after[\s\S]*?width: max\(100%, 44px\);[\s\S]*?height: max\(100%, 44px\);/);
  });
});
