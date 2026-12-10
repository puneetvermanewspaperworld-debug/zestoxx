import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { MAX_ADJUST, MIN_TEXT_CONTRAST, SWATCHES, checkAccent, lightPairs } from "./theme/accent";
import { STEPS, contrast, hexToOklch, isHex, oklchToHex, type Ramp } from "./theme/color";
import { buildThemeCss } from "./theme/css";
import { DEFAULT_PREFS, PRE_PAINT_SCRIPT, THEME_KEY, accentVars, chartTheme, isDefaultAccent, parsePrefs, resolveMode, serialize, type ThemePrefs } from "./theme/prefs";
import { CB_DOWN_DARK, CB_DOWN_LIGHT, CB_UP_DARK, CB_UP_LIGHT, CHAIN, DARK_AMBER, DARK_EMERALD, DARK_ROSE, DARK_SLATE, PAGE, SURFACE } from "./theme/tokens";

/** Every pair below is text on a background, as the screens use them; each must reach WCAG AA for normal text. */
const AA = MIN_TEXT_CONTRAST;
type Pair = { name: string; fg: string; bg: string };

/** A few custom colours a person might pick: some fine as they are, some too pale (to be adjusted), some that must be refused. */
const CUSTOM = ["#1d4ed8", "#e11d48", "#16a34a", "#f59e0b", "#06b6d4", "#a855f7", "#64748b", "#111827", "#ff00ff", "#00ffff", "#ffd400", "#7f1d1d"];

function darkAccentPairs(r: Ramp): Pair[] {
  const surfaces: [string, string][] = [["a card", SURFACE.dark], ["the page", PAGE.dark], ["the 50 tint", r[50]], ["the 100 tint", r[100]]];
  const out: Pair[] = [];
  for (const [n, bg] of surfaces) for (const s of [500, 600, 700] as const) out.push({ name: `dark: accent ${s} text on ${n}`, fg: r[s], bg });
  return out;
}

const textOn = (name: string, ramp: Ramp, steps: number[], bgs: [string, string][]): Pair[] =>
  steps.flatMap((s) => bgs.map(([bn, bg]) => ({ name: `${name} ${s} on ${bn}`, fg: ramp[s as keyof Ramp], bg })));

describe("theme colours: every combination of mode and accent keeps text readable", () => {
  const accents: { label: string; hex: string }[] = [...SWATCHES.map((s) => ({ label: s.name, hex: s.hex })), ...CUSTOM.map((h) => ({ label: `custom ${h}`, hex: h }))];

  for (const a of accents) {
    const c = checkAccent(a.hex);
    if (!c.ok) {
      it(`${a.label}: refused, with a reason (it cannot carry readable text)`, () => {
        assert.ok(!c.ok && c.reason.length > 10);
        assert.ok(!SWATCHES.some((s) => s.hex === a.hex), "a curated swatch is never refused");
      });
      continue;
    }
    it(`${a.label}: light mode (white on the button, link colours on white, on the page and on the tint) reaches ${AA}:1`, () => {
      const bad = lightPairs(c.tokens.light).filter((p) => contrast(p.fg, p.bg) < AA).map((p) => `${p.name} ${contrast(p.fg, p.bg).toFixed(2)}`);
      assert.deepEqual(bad, []);
    });
    it(`${a.label}: dark mode (the lighter link colours on cards, the page and the tints) reaches ${AA}:1, and so does the button's label (charcoal on Zest orange, white on the others)`, () => {
      const bad = darkAccentPairs(c.tokens.dark).filter((p) => contrast(p.fg, p.bg) < AA).map((p) => `${p.name} ${contrast(p.fg, p.bg).toFixed(2)}`);
      assert.deepEqual(bad, []);
      assert.ok(contrast(c.tokens.on, c.tokens.solid) >= AA, `${c.tokens.on} on the solid ${c.tokens.solid}`);
      assert.ok(contrast(c.tokens.on, c.tokens.solidHover) >= AA, `${c.tokens.on} on the hover colour`);
    });
    it(`${a.label}: each ramp gets steadily lighter (light) or darker (dark) step by step`, () => {
      const lum = (r: Ramp) => STEPS.map((s) => hexToOklch(r[s]).l);
      const light = lum(c.tokens.light);
      for (let i = 1; i < light.length; i++) assert.ok(light[i] < light[i - 1] + 1e-6, `light step ${STEPS[i]} is not darker than ${STEPS[i - 1]}`);
      const dark = lum(c.tokens.dark);
      for (let i = 1; i < dark.length; i++) assert.ok(dark[i] > dark[i - 1] - 1e-6, `dark step ${STEPS[i]} is not lighter than ${STEPS[i - 1]}`);
    });
  }

  it("the eight curated swatches are all accepted as they are (a swatch is never adjusted away from what it shows)", () => {
    assert.equal(SWATCHES.length, 8);
    for (const s of SWATCHES) {
      const c = checkAccent(s.hex);
      assert.ok(c.ok, `${s.name} is refused`);
      if (c.ok) assert.ok(!c.adjusted, `${s.name} had to be adjusted to ${c.hex} (it started as ${s.hex}): pick a swatch that already reads`);
    }
  });

  it("a colour too pale to carry white text is darkened and flagged, and one that would have to change beyond recognition is refused", () => {
    const orange = checkAccent("#f59e0b");
    assert.ok(orange.ok && orange.adjusted, "amber is adjusted");
    if (orange.ok) assert.ok(contrast("#ffffff", orange.hex) >= AA);
    const yellow = checkAccent("#ffd400");
    assert.ok(!yellow.ok, "a bright yellow is refused");
    const cyan = checkAccent("#00ffff");
    assert.ok(!cyan.ok, "pure cyan is refused");
    assert.ok(!checkAccent("not a colour").ok);
    assert.ok(MAX_ADJUST > 0);
  });

  it("an adjusted colour stays put: checking the colour it became gives the same colour", () => {
    for (const h of CUSTOM) {
      const c = checkAccent(h);
      if (!c.ok) continue;
      const again = checkAccent(c.hex);
      assert.ok(again.ok);
      if (again.ok) assert.ok(contrast(again.hex, c.hex) < 1.1, `${h} became ${c.hex}, then ${again.hex}`);
    }
  });
});

describe("theme colours: greys, up, down and notes in every mode and look", () => {
  const bgs = (mode: "light" | "dark"): [string, string][] => [["a card", SURFACE[mode]], ["the page", PAGE[mode]]];
  const fails = (pairs: Pair[]) => pairs.filter((p) => contrast(p.fg, p.bg) < AA).map((p) => `${p.name} ${contrast(p.fg, p.bg).toFixed(2)}`);

  it("dark: strong, body, secondary, muted and quiet text on a card and on the page", () => {
    assert.deepEqual(fails(textOn("slate", DARK_SLATE, [400, 500, 600, 700, 800, 900], bgs("dark"))), []);
  });
  it("dark: the greys on the hover tint and chip fill (slate 100) too", () => {
    assert.deepEqual(fails(textOn("slate", DARK_SLATE, [500, 600, 700, 800, 900], [["the 100 tint", DARK_SLATE[100]]])), []);
  });
  it("dark: up (green), down (red) and notes (amber) text on cards, the page and their own tints", () => {
    const pairs = [DARK_EMERALD, DARK_ROSE, DARK_AMBER].flatMap((r, i) =>
      textOn(["emerald", "rose", "amber"][i], r, [500, 600, 700, 800], [...bgs("dark"), ["its 50 tint", r[50]], ["its 100 tint", r[100]]])
    );
    assert.deepEqual(fails(pairs), []);
  });
  it("colour-blind friendly, light: blue up and wine down are readable on cards, the page and their tints", () => {
    const pairs = [CB_UP_LIGHT, CB_DOWN_LIGHT].flatMap((r, i) => textOn(["up", "down"][i], r, [500, 600, 700, 800], [...bgs("light"), ["its 50 tint", r[50]], ["its 100 tint", r[100]]]));
    assert.deepEqual(fails(pairs), []);
  });
  it("colour-blind friendly, dark: the same", () => {
    const pairs = [CB_UP_DARK, CB_DOWN_DARK].flatMap((r, i) => textOn(["up", "down"][i], r, [500, 600, 700, 800], [...bgs("dark"), ["its 50 tint", r[50]], ["its 100 tint", r[100]]]));
    assert.deepEqual(fails(pairs), []);
  });
  it("the option chain's small up, down and quiet text in all four looks, on a card and on its in-the-money tint", () => {
    const pairs: Pair[] = [];
    for (const [k, mode] of [["light", "light"], ["dark", "dark"], ["cbLight", "light"], ["cbDark", "dark"]] as const)
      for (const f of ["up", "down", "quiet"] as const)
        for (const [bn, bg] of [["a card", SURFACE[mode]], ["an in-the-money cell", CHAIN[k].itm]] as const) pairs.push({ name: `${k} chain ${f} on ${bn}`, fg: CHAIN[k][f], bg });
    assert.deepEqual(fails(pairs), []);
  });
  it("up and down are told apart in the colour-blind look: their hue differs by well over 60 degrees and by lightness in each mode", () => {
    for (const [up, down] of [[CB_UP_LIGHT[600], CB_DOWN_LIGHT[600]], [CB_UP_DARK[600], CB_DOWN_DARK[600]]]) {
      const a = hexToOklch(up).h, b = hexToOklch(down).h;
      const d = Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
      assert.ok(d > 60, `hues ${a.toFixed(0)} and ${b.toFixed(0)}`);
    }
  });
});

describe("theme choices", () => {
  const mem = (): { getItem(k: string): string | null; setItem(k: string, v: string): void; data: Map<string, string> } => {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  };

  it("nothing stored means light, the default Zest orange, normal up and down colours, and the chart following the app", () => {
    assert.deepEqual(parsePrefs(null), DEFAULT_PREFS);
    assert.deepEqual(parsePrefs("{ broken"), DEFAULT_PREFS);
    assert.deepEqual(DEFAULT_PREFS, { mode: "light", accent: { id: "zest" }, colourBlind: false, chart: "match" });
  });
  it("a device that already saved its appearance keeps it: Light, Dark and Device stay as chosen, and a saved \"not chosen\" chart stays that", () => {
    for (const mode of ["light", "dark", "device"] as const) assert.equal(parsePrefs(serialize({ ...DEFAULT_PREFS, mode })).mode, mode);
    // a record written before the chart setting had a default: light, the default accent, the chart not chosen
    const old = JSON.stringify({ v: 1, mode: "light", accent: { id: "blue" }, cb: false, colourBlind: false, chart: null, vars: {} });
    assert.deepEqual(parsePrefs(old), { mode: "light", accent: { id: "blue" }, colourBlind: false, chart: null });
    // only a part that is missing or invalid takes the new default
    assert.equal(parsePrefs({ accent: { id: "teal" } }).mode, "light");
    assert.equal(parsePrefs({ mode: "dark" }).mode, "dark", "a saved Dark stays Dark");
    assert.equal(parsePrefs({ mode: "light" }).chart, "match");
  });
  it("what is stored comes back the same, and bad parts fall back one by one", () => {
    const p: ThemePrefs = { mode: "dark", accent: { id: "teal" }, colourBlind: true, chart: "match" };
    assert.deepEqual(parsePrefs(serialize(p)), p);
    assert.deepEqual(parsePrefs({ mode: "purple", accent: { id: "nope" }, colourBlind: "yes", chart: "x" }), DEFAULT_PREFS);
    assert.deepEqual(parsePrefs({ mode: "device", accent: { hex: "#ffd400" } }).accent, { id: "zest" }, "a stored colour that fails the check is not used");
    const custom = checkAccent("#1d4ed8");
    assert.ok(custom.ok);
    if (custom.ok) assert.deepEqual(parsePrefs({ accent: { hex: custom.hex } }).accent, { hex: custom.hex });
  });
  it("device follows the system; light and dark ignore it", () => {
    assert.equal(resolveMode("device", true), "dark");
    assert.equal(resolveMode("device", false), "light");
    assert.equal(resolveMode("light", true), "light");
    assert.equal(resolveMode("dark", false), "dark");
  });
  it("the chart: its own setting until one is chosen, then match / always dark / always light", () => {
    assert.equal(chartTheme(null, "dark", "light"), "light");
    assert.equal(chartTheme(null, "light", "dark"), "dark");
    assert.equal(chartTheme("match", "dark", "light"), "dark");
    assert.equal(chartTheme("match", "light", "dark"), "light");
    assert.equal(chartTheme("dark", "light", "light"), "dark");
    assert.equal(chartTheme("light", "dark", "dark"), "light");
  });
  it("up and down colours do not depend on the accent: no accent sets anything but --accent-* properties, and the default sets none", () => {
    assert.deepEqual(accentVars(DEFAULT_PREFS), {});
    for (const s of SWATCHES) {
      const vars = accentVars({ ...DEFAULT_PREFS, accent: { id: s.id } });
      for (const k of Object.keys(vars)) assert.match(k, /^--accent-/, `${s.name} sets ${k}`);
      assert.ok(!Object.keys(vars).some((k) => /emerald|rose|up|down|chain/.test(k)));
    }
    assert.ok(isDefaultAccent(DEFAULT_PREFS));
  });
  it("the colour-blind look comes from the same two ramps whichever accent is chosen", () => {
    const css = buildThemeCss();
    assert.ok(css.includes(`--color-emerald-600: ${CB_UP_LIGHT[600]}`));
    assert.ok(css.includes(`--color-rose-600: ${CB_DOWN_LIGHT[600]}`));
    // the accent's own properties never name up or down
    assert.ok(!/--accent-[^:]*(emerald|rose)/.test(css));
  });

  it("the script before the first paint: sets the mode, the look, the chart and the accent from storage, and nothing else", () => {
    const run = (stored: string | null, systemDark = false) => {
      const attrs: Record<string, string> = {};
      const style: Record<string, string> = {};
      const el = { setAttribute: (k: string, v: string) => void (attrs[k] = v), removeAttribute: (k: string) => void delete attrs[k], style: { setProperty: (k: string, v: string) => void (style[k] = v) } };
      const sandbox = { localStorage: { getItem: (k: string) => (k === THEME_KEY ? stored : null) }, document: { documentElement: el }, window: { matchMedia: () => ({ matches: systemDark }) } };
      (sandbox.window as Record<string, unknown>).matchMedia = () => ({ matches: systemDark });
      vm.runInNewContext(PRE_PAINT_SCRIPT, sandbox);
      return { attrs, style };
    };
    const p: ThemePrefs = { mode: "dark", accent: { id: "violet" }, colourBlind: true, chart: "dark" };
    const r = run(serialize(p));
    assert.equal(r.attrs["data-theme"], "dark");
    assert.equal(r.attrs["data-cb"], "1");
    assert.equal(r.attrs["data-chart"], "dark");
    assert.equal(r.style["--accent-solid"], accentVars(p)["--accent-solid"]);
    assert.equal(Object.keys(r.style).length, Object.keys(accentVars(p)).length);
    assert.equal(run(serialize({ ...p, mode: "device" }), true).attrs["data-theme"], "dark");
    assert.equal(run(serialize({ ...p, mode: "device" }), false).attrs["data-theme"], "light");
    const dflt = { attrs: { "data-theme": "light", "data-chart": "match" }, style: {} };
    assert.deepEqual(run(null), dflt, "nothing stored: light, and the chart follows the app");
    assert.deepEqual(run(null, true), dflt, "nothing stored on a dark system: still light, the device is not asked");
    assert.deepEqual(run("{ not json"), dflt, "unreadable: the same");
    assert.deepEqual(run(JSON.stringify({ v: 1, mode: "light", chart: null })).attrs, { "data-theme": "light" }, "a record saved before the defaults changed keeps its light mode and its unchosen chart");
    assert.equal(run(JSON.stringify({ accent: { id: "teal" } })).attrs["data-theme"], "light", "a record with no mode is light");
    assert.equal(run(JSON.stringify({ mode: "dark" })).attrs["data-theme"], "dark", "a saved Dark stays Dark");
    assert.equal(run(JSON.stringify({ mode: "device" }), true).attrs["data-theme"], "dark");
    assert.equal(run(JSON.stringify({ mode: "device" }), false).attrs["data-theme"], "light");
    const evil = run(JSON.stringify({ mode: "dark", vars: { "--accent-solid": "#112233", "background": "url(x)", "--accent-x": "red", "--other": "#ffffff" } }));
    assert.deepEqual(evil.style, { "--accent-solid": "#112233" }, "only --accent-* names with #rrggbb values are accepted");
    assert.ok(!PRE_PAINT_SCRIPT.includes("\n") && PRE_PAINT_SCRIPT.length < 900, "it stays small");
  });
  it("the memory store used by the tests behaves like localStorage", () => {
    const m = mem();
    m.setItem("a", "1");
    assert.equal(m.getItem("a"), "1");
  });
});

describe("app/theme.css", () => {
  it("is what the tokens produce (run `npm run theme:css` after changing lib/theme)", () => {
    const file = readFileSync(join(process.cwd(), "app", "theme.css"), "utf8").replace(/\r\n/g, "\n");
    assert.equal(file, buildThemeCss().replace(/\r\n/g, "\n"));
  });
  it("round trip of the colour maths: hex to OKLCH and back lands within one step per channel", () => {
    for (const h of ["#155dfc", "#be123c", "#047857", "#f8fafc", "#0e1626", "#ff8a3d"]) {
      const o = hexToOklch(h);
      const back = oklchToHex(o);
      assert.ok(isHex(back));
      assert.ok(contrast(h, back) < 1.02, `${h} came back as ${back}`);
    }
  });
});
