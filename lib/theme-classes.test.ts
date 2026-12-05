import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkAccent, darkRampFor, SWATCHES, swatchById } from "./theme/accent";
import { STEPS, contrast, oklchToHexFromString } from "./theme/color";
import { CB_DOWN_DARK, CB_DOWN_LIGHT, CB_UP_DARK, CB_UP_LIGHT, DARK_AMBER, DARK_EMERALD, DARK_ROSE, DARK_SLATE, FILL, LIGHT_FILL, LIGHT_RAMPS, OTHER_HUES, PAGE, PHONE, SURFACE, TAILWIND_BLUE, type Look } from "./theme/tokens";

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
    if (name === "blue") return dark ? acc.tokens.dark[s] : accentId === "blue" ? oklchToHexFromString(TAILWIND_BLUE[s]) : acc.tokens.light[s];
    if (name in OTHER_HUES) return dark ? darkRampFor(OTHER_HUES[name].h, OTHER_HUES[name].c)[s] : oklchToHexFromString(LIGHT_RAMPS[name][s]);
    return null; // teal, orange, ...: fixed colours in every look, not themed
  };
  return (cls) => {
    let m: RegExpMatchArray | null;
    if (cls === "white") return "#ffffff";
    if (cls === "black") return "#000000";
    if (cls === "surface") return dark ? SURFACE.dark : SURFACE.light;
    if (cls === "ink") return "#0f172a";
    if (cls === "accent") return acc.tokens.solid;
    if (cls === "accent-hover") return acc.tokens.solidHover;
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
        if (m[1] === "slate" && (step === 300 || step === 400 || step === 500) && !dark) return p.quiet;
        if (m[1] === "emerald" && (step === 500 || step === 600)) return p.up;
        if (m[1] === "rose" && (step === 500 || step === 600)) return p.down;
        if (m[1] === "amber" && (step === 500 || step === 600) && !dark) return p.warn;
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
  const colour = "(?:slate|blue|emerald|rose|amber|violet|sky|cyan|teal|orange|white|black|surface|ink|accent-hover|accent|up|down)(?:-\\d+)?";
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
// Tailwind's own wide-screen pairs that were below 4.5:1 before the themes (a light grey or a mid green on a tint). Kept so a new failure shows up.
const KNOWN = new Set<string>([
  // the option order sheet's Buy button: white on Tailwind's emerald-600 (3.8:1), as it has always been. Not changed here (it would change the light look); see the report.
  "components/OptionOrderSheet.tsx bg-up-600 text-white",
  // the formula and readout line: cyan-600 on the slate-50 field (3.5:1), as it has always been
  "components/chart/PhoneBars.tsx bg-slate-50 text-cyan-600",
  "components/views/TradeView.tsx bg-slate-50 text-cyan-600",
]);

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
  void TAILWIND_BLUE;
});
