import assert from "node:assert/strict";
import { LIGHT_SLATE } from "./theme/tokens";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { contrast, hexToRgb, rgbToHex } from "./theme/color";
import { THEMES } from "./chart/theme";
import {
  BRAND,
  CHART_LINES,
  CB_DOWN_DARK,
  CB_DOWN_LIGHT,
  CB_UP_DARK,
  CB_UP_LIGHT,
  DIRECTION,
  DRAWING_COLORS,
  INDICATOR,
  THEME,
  type Mode,
} from "./theme/tokens";

/**
 * The brand tokens, computed. Every text colour on every background it is used on, in light and dark (4.5:1), every label on its fill (4.5:1), every
 * outline and icon (3:1), the price-direction pairs under a simulation of colour blindness, and the chart's lines against the candles and each other.
 * A colour that fails cannot be added to lib/theme/tokens.ts without this test saying which pair broke.
 */
const AA = 4.5;
const NON_TEXT = 3;
const MODES: Mode[] = ["light", "dark"];

// --- a simulation of colour vision (Machado, Oliveira and Fernandes 2009, severity 1.0) and a colour distance (CIE76 in Lab) ---
const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * Math.max(0, v) : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055));
const MATRIX = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
} as const;
type Vision = keyof typeof MATRIX;
const simulate = (hex: string, v: Vision): [number, number, number] => {
  const [r, g, b] = hexToRgb(hex).map(lin);
  const m = MATRIX[v];
  return [0, 1, 2].map((i) => gam(m[i][0] * r + m[i][1] * g + m[i][2] * b)) as [number, number, number];
};
const lab = ([R, G, B]: [number, number, number]): number[] => {
  const [r, g, b] = [R, G, B].map(lin);
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
};
const distance = (a: string, b: string, v: Vision): number => {
  const A = lab(simulate(a, v));
  const B = lab(simulate(b, v));
  return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
};
const worstCvd = (a: string, b: string): number => Math.min(distance(a, b, "protan"), distance(a, b, "deutan"));

type Pair = [name: string, fg: string, bg: string];
const fails = (pairs: Pair[], min: number) => pairs.filter(([, fg, bg]) => contrast(fg, bg) < min).map(([n, fg, bg]) => `${n}: ${fg} on ${bg} is ${contrast(fg, bg).toFixed(2)}`);

describe("brand tokens: text on its background (4.5:1)", () => {
  for (const mode of MODES) {
    const t = THEME[mode];
    const grounds: [string, string][] = [["the page", t.background], ["a card", t.surface]];
    it(`${mode}: body and secondary text on the page and on a card`, () => {
      const pairs: Pair[] = grounds.flatMap(([g, bg]) => [[`textPrimary on ${g}`, t.textPrimary, bg], [`textSecondary on ${g}`, t.textSecondary, bg]] as Pair[]);
      assert.deepEqual(fails(pairs, AA), []);
    });
    it(`${mode}: orange, green, golden, error and success as TEXT (their text steps) on the page, a card and their own tint`, () => {
      const pairs: Pair[] = [];
      const sets: [string, string, string][] = [
        ["primaryText", t.primaryText, t.primaryTint],
        ["secondaryText", t.secondaryText, t.secondaryTint],
        ["accentText", t.accentText, t.accentTint],
        ["errorText", t.errorText, t.errorTint],
        ["successText", t.successText, t.successTint],
      ];
      for (const [n, fg, tint] of sets) for (const [g, bg] of [...grounds, ["its tint", tint] as [string, string]]) pairs.push([`${n} on ${g}`, fg, bg]);
      assert.deepEqual(fails(pairs, AA), []);
    });
    it(`${mode}: gain and loss (price up and down, P&L) as text on the page, a card and their own tint`, () => {
      const pairs: Pair[] = [];
      for (const [n, fg, tint] of [["gain", t.gain, t.gainTint], ["loss", t.loss, t.lossTint]] as [string, string, string][]) for (const [g, bg] of [...grounds, ["its tint", tint] as [string, string]]) pairs.push([`${n} on ${g}`, fg, bg]);
      assert.deepEqual(fails(pairs, AA), []);
    });
    it(`${mode}: the colour-blind up and down as text on the page, a card and their tints`, () => {
      const [up, down] = mode === "light" ? [CB_UP_LIGHT, CB_DOWN_LIGHT] : [CB_UP_DARK, CB_DOWN_DARK];
      const pairs: Pair[] = [];
      for (const [n, r] of [["cb up", up], ["cb down", down]] as const) for (const step of [500, 600, 700] as const) for (const [g, bg] of [...grounds, ["its 100 tint", r[100]] as [string, string]]) pairs.push([`${n} ${step} on ${g}`, r[step], bg]);
      assert.deepEqual(fails(pairs, AA), []);
    });
  }
});

describe("brand tokens: the label on a fill (4.5:1), including hover and pressed", () => {
  for (const mode of MODES) {
    const t = THEME[mode];
    it(`${mode}: charcoal on orange, green and golden, in the rest, hover and pressed states`, () => {
      const pairs: Pair[] = [];
      for (const [n, on, fills] of [
        ["onPrimary", t.onPrimary, [t.primary, t.primaryHover, t.primaryPressed]],
        ["onSecondary", t.onSecondary, [t.secondary, t.secondaryHover, t.secondaryPressed]],
        ["onAccent", t.onAccent, [t.accent, t.accentHover, t.accentPressed]],
      ] as [string, string, string[]][]) fills.forEach((f, i) => pairs.push([`${n} on ${["rest", "hover", "pressed"][i]}`, on, f]));
      assert.deepEqual(fails(pairs, AA), []);
    });
  }
  it("white is not used on orange, green or golden (it would fail), and charcoal is the label on all three", () => {
    for (const fill of [BRAND.orange, BRAND.green, BRAND.gold]) assert.ok(contrast("#ffffff", fill) < AA, `white on ${fill} would pass: the rule is no longer needed`);
    for (const fill of [BRAND.orange, BRAND.green, BRAND.gold]) assert.ok(contrast(BRAND.charcoal, fill) >= AA, `charcoal on ${fill}`);
  });
  it("charcoal on the brand gradient (the logo mark) reaches 4.5:1 at both ends and in the middle", () => {
    const mid = rgbToHex(hexToRgb(BRAND.gradient.from).map((v, i) => Math.round((v + hexToRgb(BRAND.gradient.to)[i]) / 2)) as [number, number, number]);
    for (const end of [BRAND.gradient.from, mid, BRAND.gradient.to]) assert.ok(contrast(BRAND.charcoal, end) >= AA, end);
  });
  it("white on the error text colour (an error fill) reaches 4.5:1", () => {
    assert.ok(contrast("#ffffff", THEME.light.errorText) >= AA);
  });
  it("the hover and pressed fills are darker than the rest state, by 3 to 10% in lightness (never lighter)", () => {
    const lum = (hex: string) => hexToRgb(hex).map(lin).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    for (const [rest, hover, pressed] of [[THEME.light.primary, THEME.light.primaryHover, THEME.light.primaryPressed], [THEME.light.secondary, THEME.light.secondaryHover, THEME.light.secondaryPressed]]) {
      assert.ok(lum(hover) < lum(rest), "hover is darker");
      assert.ok(lum(pressed) < lum(rest), "pressed is darker");
      assert.ok(lum(hover) > lum(rest) * 0.7, "and by a little");
    }
  });
});

describe("brand tokens: outlines and icons (3:1) and the grey that is not for text", () => {
  for (const mode of MODES) {
    const t = THEME[mode];
    it(`${mode}: the control outline and the error colour reach 3:1 on the page and on a card`, () => {
      const pairs: Pair[] = [];
      for (const [g, bg] of [["the page", t.background], ["a card", t.surface]]) pairs.push([`border on ${g}`, t.border, bg], [`error on ${g}`, t.error, bg]);
      assert.deepEqual(fails(pairs, NON_TEXT), []);
    });
  }
  it("light: the brand grey #8A8A94 is for borders (3:1 on the page) and is NOT used as small text (it is under 4.5:1)", () => {
    assert.ok(contrast(BRAND.grey, BRAND.warmWhite) >= NON_TEXT);
    assert.ok(contrast(BRAND.grey, BRAND.warmWhite) < AA);
    assert.notEqual(THEME.light.textSecondary.toLowerCase(), BRAND.grey.toLowerCase());
  });
  it("dark: the orange and the green read as icons on the charcoal page and on a card (3:1)", () => {
    const pairs: Pair[] = [];
    for (const [g, bg] of [["the page", THEME.dark.background], ["a card", THEME.dark.surface]]) pairs.push([`orange on ${g}`, BRAND.orange, bg], [`green on ${g}`, BRAND.green, bg]);
    assert.deepEqual(fails(pairs, NON_TEXT), []);
  });
  it("the page colours: plain white in light (the page, a card and the quiet greys have no warm tint) and charcoal in dark, with #2A2A32 cards", () => {
    assert.equal(THEME.light.background, "#FFFFFF");
    assert.equal(THEME.light.surface, "#FFFFFF");
    // very light neutral greys: the red, green and blue channels of each grey are within 6 of one another (nothing like the old #F7EFE8)
    for (const k of [100, 200, 300] as const) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(LIGHT_SLATE[k].slice(i, i + 2), 16));
      assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 6, `slate-${k} ${LIGHT_SLATE[k]} is neutral`);
    }
    assert.equal(LIGHT_SLATE[50], "#FFFFFF");
    assert.equal(THEME.dark.background, "#1E1E24");
    assert.equal(THEME.dark.surface, "#2A2A32");
    assert.equal(THEME.dark.textPrimary, "#FFF8F2");
  });
});

describe("trading meaning is separate from the brand", () => {
  it("gain and loss are not the brand orange, not the brand green and not the error red, in either mode", () => {
    for (const mode of MODES) {
      const t = THEME[mode];
      for (const [name, v] of [["gain", t.gain], ["loss", t.loss]] as const) for (const [b, hex] of [["orange", BRAND.orange], ["green", BRAND.green], ["error", BRAND.error]] as const) assert.notEqual(v.toLowerCase(), hex.toLowerCase(), `${mode} ${name} is the brand ${b}`);
      assert.notEqual(t.gain.toLowerCase(), t.success.toLowerCase(), `${mode}: gain and success are different tokens`);
      assert.notEqual(t.loss.toLowerCase(), t.error.toLowerCase(), `${mode}: loss and error are different tokens`);
    }
  });
  it("the candles' up and down in every look are distinct from each other (ΔE ≥ 40) under normal vision", () => {
    for (const look of ["normal", "cb"] as const) for (const mode of MODES) assert.ok(distance(DIRECTION[look][mode].up, DIRECTION[look][mode].down, "normal") >= 40, `${look} ${mode}`);
  });
  it("the colour-blind pair is clearly two colours under protanopia, deuteranopia, tritanopia and normal vision (ΔE ≥ 45), in light and dark", () => {
    for (const mode of MODES) for (const v of ["normal", "protan", "deutan", "tritan"] as const) {
      const d = distance(DIRECTION.cb[mode].up, DIRECTION.cb[mode].down, v);
      assert.ok(d >= 45, `colour-blind ${mode}, ${v}: ${d.toFixed(0)}`);
    }
  });
  it("the colour-blind pair is neither brand orange nor green nor red, and not close to them", () => {
    for (const mode of MODES) for (const hex of [DIRECTION.cb[mode].up, DIRECTION.cb[mode].down]) for (const brand of [BRAND.orange, BRAND.green, BRAND.error]) assert.ok(distance(hex, brand, "normal") >= 25, `${mode} ${hex} is too close to ${brand}`);
  });
  it("the colour-blind pair holds up better than blue and magenta would (the pair it replaced scored lower under protanopia)", () => {
    const magentaBlue = distance("#2F5FD0", "#C026D3", "protan");
    assert.ok(distance(DIRECTION.cb.light.up, DIRECTION.cb.light.down, "protan") > magentaBlue, "blue and wine beats blue and magenta under protanopia");
  });
});

describe("chart colours: canvas and SVG", () => {
  const ground = (mode: Mode) => THEMES[mode].background;
  it("the chart's own text and muted text reach 4.5:1 on the chart background, in light and dark", () => {
    for (const mode of MODES) {
      const t = THEMES[mode];
      assert.deepEqual(fails([["text", t.text, t.background], ["muted", t.muted, t.background], ["crosshair label", "#ffffff", t.crosshairLabel]], AA), [], mode);
    }
  });
  it("the chart background is the brand's: a white card in light and the charcoal page in dark", () => {
    assert.equal(THEMES.light.background, THEME.light.surface);
    assert.equal(THEMES.dark.background, BRAND.charcoal);
    assert.equal(THEMES.dark.panel, "#2A2A32");
  });
  it("candles and every indicator line reach 3:1 on the chart in light and dark (a graphic that carries meaning)", () => {
    for (const mode of MODES) for (const look of ["normal", "cb"] as const) {
      const d = DIRECTION[look][mode];
      const pairs: Pair[] = [["up", d.up, ground(mode)], ["down", d.down, ground(mode)], ...INDICATOR.map((c, i): Pair => [`line ${i}`, c, ground(mode)])];
      assert.deepEqual(fails(pairs, NON_TEXT), [], `${look} ${mode}`);
    }
  });
  it("the indicator lines are six different colours (ΔE ≥ 24 apart normally) and no two merge under protanopia or deuteranopia (≥ 8; the closest pair is 14 apart)", () => {
    const out: string[] = [];
    for (let i = 0; i < INDICATOR.length; i++) for (let j = i + 1; j < INDICATOR.length; j++) {
      const n = distance(INDICATOR[i], INDICATOR[j], "normal");
      const c = worstCvd(INDICATOR[i], INDICATOR[j]);
      if (n < 24) out.push(`${INDICATOR[i]} ~ ${INDICATOR[j]} normal ${n.toFixed(0)}`);
      if (c < 8) out.push(`${INDICATOR[i]} ~ ${INDICATOR[j]} cvd ${c.toFixed(0)}`);
    }
    assert.deepEqual(out, []);
  });
  it("no indicator line is mistaken for a candle: ΔE ≥ 24 from up and down in every look, and ≥ 8 under protanopia or deuteranopia", () => {
    const out: string[] = [];
    for (const mode of MODES) for (const look of ["normal", "cb"] as const) for (const dir of ["up", "down"] as const) INDICATOR.forEach((line, i) => {
      const cand = DIRECTION[look][mode][dir];
      const n = distance(line, cand, "normal");
      const c = worstCvd(line, cand);
      if (n < 24) out.push(`${look} ${mode} ${dir} ~ line ${i} ${line}: normal ${n.toFixed(0)}`);
      if (c < 8) out.push(`${look} ${mode} ${dir} ~ line ${i} ${line}: cvd ${c.toFixed(0)}`);
    });
    assert.deepEqual(out, []);
  });
  it("the named chart lines are indicator colours or the brand grey, never a candle colour", () => {
    const allowed = new Set<string>([...INDICATOR, BRAND.grey]);
    for (const [name, hex] of Object.entries(CHART_LINES)) assert.ok(allowed.has(hex), `${name} ${hex} is not in the palette`);
    for (const mode of MODES) for (const look of ["normal", "cb"] as const) for (const hex of Object.values(CHART_LINES)) {
      const d = DIRECTION[look][mode];
      assert.notEqual(hex.toLowerCase(), d.up.toLowerCase());
      assert.notEqual(hex.toLowerCase(), d.down.toLowerCase());
    }
  });
  it("the drawing tools' colours reach 3:1 on the chart in light or dark (the picked colour is stored, so a dark pick on dark is allowed only for the ink)", () => {
    for (const hex of DRAWING_COLORS) {
      if (hex === BRAND.charcoal) continue; // the ink: it is the light chart's text colour and is meant for the light chart
      assert.ok(contrast(hex, THEMES.light.background) >= NON_TEXT || contrast(hex, THEMES.dark.background) >= NON_TEXT, `${hex}`);
    }
  });
});

describe("no colour lives outside the tokens (colours only change in one place)", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
  it("the chart and canvas code names tokens: no #rrggbb or rgb() literal in the chart components", () => {
    const files = ["components/chart/TradeChart.tsx", "components/chart/DrawingLayer.tsx", "components/CandleChart.tsx", "components/technicals/PriceChart.tsx", "components/technicals/SymbolSearch.tsx", "lib/chart/studies.ts", "lib/chart/patterns.ts", "lib/chart/drawings.ts", "lib/technicals/chart-data.ts"];
    const hits: string[] = [];
    for (const f of files) read(f).split(/\r?\n/).forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, "").replace(/\/\*.*?\*\//g, "");
      if (/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![0-9a-fA-F])|rgba?\(\s*\d/.test(code)) hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 90)}`);
    });
    assert.deepEqual(hits, []);
  });
  it("the app's chrome uses no violet, sky, cyan or the old blue as a brand colour (the hues left are for data only)", () => {
    for (const f of ["components/technicals/SymbolSearch.tsx", "components/Landing.tsx"]) assert.ok(!/violet-|sky-|cyan-|blue-\d/.test(read(f)), `${f}`);
  });
  it("the PWA manifest and the page's theme colour are the light page colour (white)", () => {
    assert.ok(read("app/manifest.ts").includes("PAGE.light"));
    assert.ok(read("app/layout.tsx").includes("PAGE.light"));
    assert.equal(THEME.light.background, "#FFFFFF");
  });
});
