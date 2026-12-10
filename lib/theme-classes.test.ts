import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkAccent, darkRampFor, SWATCHES, swatchById } from "./theme/accent";
import { STEPS, contrast, hexToRgb, oklchToHexFromString, rgbToHex } from "./theme/color";
import { BRAND, THEME, type SemanticTokens, CB_DOWN_DARK, CB_DOWN_LIGHT, CB_UP_DARK, CB_UP_LIGHT, DARK_AMBER, DARK_EMERALD, DARK_ROSE, DARK_SLATE, FILL, LIGHT_FILL, LIGHT_RAMPS, OTHER_HUES, PAGE, PHONE, SURFACE, ZEST_LIGHT, type Look } from "./theme/tokens";

/**
 * The classes themselves, in every component: where one string of classes sets both a background and a text colour (a chip, a button, a badge),
 * that pair has to read in every look (light, dark, and the colour-blind version of each) and with every accent. Light mode is checked as the
 * phone shows it (its darker small-text colours); the wide screen's lighter greys and greens are Tailwind's own and are listed below as known.
 */
const AA = 4.5;
const ROOTS = ["components", "app"];

function files(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) files(p, out);
    else if (p.endsWith(".tsx")) out.push(p);
  }
  return out;
}

type Resolve = (cls: string) => string | null;

function resolver(look: Look, accentId: string): Resolve {
  const dark = look === "dark" || look === "cbDark";
  const cb = look === "cbLight" || look === "cbDark";
  const acc = checkAccent(swatchById(accentId)!.hex);
  if (!acc.ok) throw new Error("swatch refused");
  const ramp = (name: string, step: number): string | null => {
    const s = step as (typeof STEPS)[number];
    if (name === "slate") return dark ? DARK_SLATE[s] : oklchToHexFromString(LIGHT_RAMPS.slate[s]);
    if (name === "emerald") return cb ? (dark ? CB_UP_DARK[s] : CB_UP_LIGHT[s]) : dark ? DARK_EMERALD[s] : oklchToHexFromString(LIGHT_RAMPS.emerald[s]);
    if (name === "rose") return cb ? (dark ? CB_DOWN_DARK[s] : CB_DOWN_LIGHT[s]) : dark ? DARK_ROSE[s] : oklchToHexFromString(LIGHT_RAMPS.rose[s]);
    if (name === "amber") return dark ? DARK_AMBER[s] : oklchToHexFromString(LIGHT_RAMPS.amber[s]);
    if (name === "primary") return dark ? acc.tokens.dark[s] : acc.tokens.light[s];
    if (name in OTHER_HUES) return dark ? darkRampFor(OTHER_HUES[name].h, OTHER_HUES[name].c)[s] : oklchToHexFromString(LIGHT_RAMPS[name][s]);
    return null; // teal, orange, ...: fixed colours in every look, not themed
  };
  return (cls) => {
    let m: RegExpMatchArray | null;
    if (cls === "white") return "#ffffff";
    if (cls === "black") return "#000000";
    if (cls === "surface") return dark ? SURFACE.dark : SURFACE.light;
    if (cls === "ink") return BRAND.charcoal;
    if (cls === "paper") return BRAND.warmWhite;
    if (cls === "primary") return acc.tokens.solid;
    if (cls === "primary-hover") return acc.tokens.solidHover;
    if (cls === "on-primary") return acc.tokens.on;
    // the other semantic tokens (secondary, on-secondary, accent, on-accent, success, error, gain, loss ...) by their names in THEME
    const sem = cls.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase()) as keyof SemanticTokens;
    if (sem in THEME.light) {
      if (cb && (sem === "gain" || sem === "loss")) return (sem === "gain" ? (dark ? CB_UP_DARK : CB_UP_LIGHT) : dark ? CB_DOWN_DARK : CB_DOWN_LIGHT)[500];
      return THEME[dark ? "dark" : "light"][sem];
    }
    if ((m = cls.match(/^(up|down)-(500|600|700)$/))) {
      const dir = m[1] as "up" | "down";
      if (look !== "light") return FILL[look][dir];
      // on the phone a Buy / Sell button of the 500 step is drawn with the deeper fill (globals.css: button.bg-up-500); the other steps are Tailwind's
      if (m[2] === "500") return dir === "up" ? PHONE.light.upFill : PHONE.light.downFill;
      return oklchToHexFromString(LIGHT_FILL[dir][Number(m[2]) as 500 | 600 | 700]);
    }
    if ((m = cls.match(/^([a-z]+)-(\d+)$/))) {
      const step = Number(m[2]);
      // the phone's own small-text colours (Tailwind's wide-screen ones are lighter)
      if (!dark || true) {
        const p = PHONE[look];
        if (m[1] === "slate" && (step === 300 || step === 400 || step === 500)) return p.quiet; // globals.css maps these three text classes to --phone-quiet, in dark too
        if (m[1] === "emerald" && (step === 500 || step === 600)) return p.up;
        if (m[1] === "rose" && (step === 500 || step === 600)) return p.down;
        if (m[1] === "amber" && (step === 500 || step === 600)) return p.warn;
      }
      return ramp(m[1], step);
    }
    return null;
  };
}

interface Found { file: string; line: number; bg: string; fg: string; classes: string }

/** Every string in the components that has one plain background and one plain text colour class (no hover/focus/opacity variants). */
function pairs(): Found[] {
  const out: Found[] = [];
  const colour = "(?:slate|primary-hover|on-primary|on-secondary|on-accent|primary|secondary-hover|secondary|accent-hover|accent|success|error|gain|loss|paper|emerald|rose|amber|violet|sky|cyan|teal|orange|white|black|surface|ink|up|down)(?:-\\d+)?";
  const bgRe = new RegExp(`(?:^|\\s)bg-(${colour})(?=\\s|$)`);
  const fgRe = new RegExp(`(?:^|\\s)text-(${colour})(?=\\s|$)`, "g");
  for (const root of ROOTS)
    for (const f of files(root)) {
      const text = readFileSync(f, "utf8");
      const lines = text.split(/\r?\n/);
      lines.forEach((l, i) => {
        for (const lit of l.match(/"[^"]*"|`[^`]*`/g) ?? []) {
          const s = lit.slice(1, -1);
          if (!/(^|\s)bg-/.test(s) || !/(^|\s)text-/.test(s)) continue;
          const bg = s.match(bgRe);
          if (!bg) continue;
          for (const fg of s.matchAll(fgRe)) out.push({ file: f.split("\\").join("/"), line: i + 1, bg: bg[1], fg: fg[1], classes: s.length > 90 ? s.slice(0, 90) + "…" : s });
        }
      });
    }
  return out;
}

const LOOKS: Look[] = ["light", "dark", "cbLight", "cbDark"];
// Pairs below 4.5:1 that are known and left alone. None: the three that were here (the option order sheet Buy button, the cyan formula text, the wide-screen green and red text) are fixed.
const KNOWN = new Set<string>([]);

describe("class pairs: text on its background reads in every look and with every accent", () => {
  const found = pairs();
  it("finds the pairs to check (more than a hundred)", () => {
    assert.ok(found.length > 100, `only ${found.length}`);
  });
  for (const look of LOOKS) {
    it(`${look}: every background and text pair reaches ${AA}:1 with each of the eight accents`, () => {
      const bad = new Map<string, string>();
      for (const sw of SWATCHES) {
        const r = resolver(look, sw.id);
        for (const p of found) {
          const bg = r(p.bg);
          const fg = r(p.fg);
          if (!bg || !fg) continue;
          const c = contrast(fg, bg);
          const known = `${p.file} bg-${p.bg} text-${p.fg}`;
          const key = `${p.file}:${p.line} bg-${p.bg} text-${p.fg}`;
          if (c < AA && !KNOWN.has(known)) bad.set(key, `${c.toFixed(2)} (${sw.name}) ${p.classes}`);
        }
      }
      assert.deepEqual([...bad].map(([k, v]) => `${k} → ${v}`), []);
    });
  }
  void PAGE;
  void ZEST_LIGHT;
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
// The rest of the ways a class sets a colour: text on its own (it sits on the page or a card), hover variants, opacity variants (a tint is a fill
// at 10 to 15%), and the colours written on SVG elements as var(--color-...). The same rule: 4.5:1 for text, 3:1 for a graphic or an outline.
// ---------------------------------------------------------------------------------------------------------------------------------------------
const COLOUR = "(?:slate|primary-hover|primary|secondary-hover|secondary|accent-hover|accent|success|error|gain|loss|emerald|rose|amber|violet|sky|cyan|teal|orange|up|down)(?:-\\d+)?";
const blend = (fg: string, bg: string, a: number): string => {
  const f = hexToRgb(fg);
  const b = hexToRgb(bg);
  return rgbToHex(f.map((v, i) => Math.round(v * a + b[i] * (1 - a))) as [number, number, number]);
};
const literals = (): { file: string; line: number; s: string }[] => {
  const out: { file: string; line: number; s: string }[] = [];
  for (const root of ROOTS) for (const f of files(root)) readFileSync(f, "utf8").split(/\r?\n/).forEach((l, i) => { for (const lit of l.match(/"[^"]*"|`[^`]*`/g) ?? []) out.push({ file: f.split("\\").join("/"), line: i + 1, s: lit.slice(1, -1) }); });
  return out;
};
const grounds = (look: Look): [string, string][] => (look === "dark" || look === "cbDark" ? [["the page", PAGE.dark], ["a card", SURFACE.dark]] : [["the page", PAGE.light], ["a card", SURFACE.light]]);

describe("class colours beyond the plain pairs", () => {
  const lits = literals();

  for (const look of LOOKS) {
    it(`${look}: text colour classes with no background of their own read on the page and on a card (4.5:1)`, () => {
      const r = resolver(look, "zest");
      const fgRe = new RegExp(`(?:^|\\s)text-(${COLOUR})(?=\\s|$)`, "g");
      const bad = new Map<string, string>();
      let checked = 0;
      for (const l of lits) {
        // a string with a fill, a hover/focus/group variant or "disabled" is a different case (checked below or by the pair test)
        if (/(^|\s)(?:bg-|from-|to-|disabled:|placeholder:)/.test(l.s) || !/(^|\s)text-/.test(l.s)) continue;
        for (const m of l.s.matchAll(fgRe)) {
          const fg = r(m[1]);
          if (!fg) continue;
          checked++;
          for (const [g, bg] of grounds(look)) if (contrast(fg, bg) < AA) bad.set(`${l.file}:${l.line} text-${m[1]} on ${g}`, `${contrast(fg, bg).toFixed(2)} ${l.s.slice(0, 80)}`);
        }
      }
      assert.ok(checked > 200, `only ${checked} text-only classes checked`);
      assert.deepEqual([...bad].map(([k, v]) => `${k} → ${v}`), []);
    });

    it(`${look}: hover: variants (hover:bg-X with the string's text colour, hover:text-X on the string's background or the page) read (4.5:1)`, () => {
      const r = resolver(look, "zest");
      const bad = new Map<string, string>();
      let checked = 0;
      const hoverBg = new RegExp(`(?:^|\\s)hover:bg-(${COLOUR}|white|surface)(?=\\s|$)`, "g");
      const hoverFg = new RegExp(`(?:^|\\s)hover:text-(${COLOUR}|white|on-primary)(?=\\s|$)`, "g");
      const fg0 = new RegExp(`(?:^|\\s)text-(${COLOUR}|white|on-primary|on-secondary|on-accent)(?=\\s|$)`);
      const bg0 = new RegExp(`(?:^|\\s)bg-(${COLOUR}|white|surface)(?=\\s|$)`);
      for (const l of lits) {
        for (const m of l.s.matchAll(hoverBg)) {
          const fg = fg0.exec(l.s);
          const hb = r(m[1]);
          const f = fg && r(fg[1]);
          if (!hb || !f) continue;
          checked++;
          if (contrast(f, hb) < AA) bad.set(`${l.file}:${l.line} hover:bg-${m[1]} with text-${fg![1]}`, `${contrast(f, hb).toFixed(2)} ${l.s.slice(0, 80)}`);
        }
        for (const m of l.s.matchAll(hoverFg)) {
          const f = r(m[1]);
          if (!f) continue;
          const bgm = bg0.exec(l.s);
          const bgs: [string, string][] = bgm && r(bgm[1]) ? [[`bg-${bgm[1]}`, r(bgm[1])!]] : grounds(look);
          checked++;
          for (const [g, bg] of bgs) if (contrast(f, bg) < AA) bad.set(`${l.file}:${l.line} hover:text-${m[1]} on ${g}`, `${contrast(f, bg).toFixed(2)} ${l.s.slice(0, 80)}`);
        }
      }
      assert.ok(checked > 20, `only ${checked} hover variants checked`);
      assert.deepEqual([...bad].map(([k, v]) => `${k} → ${v}`), []);
    });

    it(`${look}: opacity variants (bg-X/15 under text-Y) read when the fill is blended over the page and over a card (4.5:1)`, () => {
      const r = resolver(look, "zest");
      const bad = new Map<string, string>();
      let checked = 0;
      const bgRe = new RegExp(`(?:^|\\s)bg-(${COLOUR}|white|surface)/(\\d+)(?=\\s|$)`);
      const fgRe = new RegExp(`(?:^|\\s)text-(${COLOUR}|white|on-primary|on-secondary|on-accent)(?=\\s|$)`);
      for (const l of lits) {
        const b = bgRe.exec(l.s);
        const f = fgRe.exec(l.s);
        if (!b || !f) continue;
        const fill = r(b[1]);
        const fg = r(f[1]);
        if (!fill || !fg) continue;
        checked++;
        for (const [g, ground] of grounds(look)) {
          const c = contrast(fg, blend(fill, ground, Number(b[2]) / 100));
          if (c < AA) bad.set(`${l.file}:${l.line} bg-${b[1]}/${b[2]} text-${f[1]} over ${g}`, `${c.toFixed(2)} ${l.s.slice(0, 80)}`);
        }
      }
      assert.deepEqual([...bad].map(([k, v]) => `${k} → ${v}`), [], `${checked} checked`);
    });

    it(`${look}: colours written on SVG elements as var(--color-...) reach 3:1 on the page and on a card (4.5:1 for text elements)`, () => {
      const r = resolver(look, "zest");
      const bad = new Map<string, string>();
      let checked = 0;
      for (const root of ROOTS) for (const f of files(root)) readFileSync(f, "utf8").split(/\r?\n/).forEach((line, i) => {
        for (const m of line.matchAll(/(fill|stroke)=\{?["`]var\(--color-([a-z0-9-]+)\)["`]/g)) {
          if (m[2] === "surface" || m[2] === "paper" || m[2] === "on-primary" || m[2] === "ink") continue; // a label drawn on a fill: checked with that fill by the pair tests
          if (/^slate-(100|200|300)$/.test(m[2])) continue; // gridlines and the selected-column band: decoration, the figures beside them carry the meaning
          if (/opacity=\{0\.[0-4]/.test(line)) continue; // a faint tint behind a column
          if (m[1] === "fill" && /<rect\b/.test(line) && /^(primary|secondary|accent)/.test(m[2])) continue; // a filled badge: its label (on-primary) is what is read, and the pair tests check that
          const c = r(m[2]);
          if (!c) continue;
          checked++;
          const isText = /<text\b/.test(line) || /className="[^"]*\btext-/.test(line);
          for (const [g, bg] of grounds(look)) if (contrast(c, bg) < (isText ? AA : 3)) bad.set(`${f.split("\\").join("/")}:${i + 1} ${m[1]} ${m[2]} on ${g}`, contrast(c, bg).toFixed(2));
        }
      });
      assert.ok(checked > 5, `only ${checked} SVG colours checked`);
      assert.deepEqual([...bad].map(([k, v]) => `${k} → ${v}`), []);
    });
  }
});
