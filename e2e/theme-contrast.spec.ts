import { test, expect, type Page } from "@playwright/test";
import type { ThemePrefs } from "../lib/theme/prefs";
import { phone } from "./action-helpers";
import { SCREENS, withTheme } from "./theme-helpers";

/**
 * What is on screen, not what is in the style sheet: every piece of text on the six main screens is measured against the colour behind it, in
 * light and dark, with different accents and the colour-blind look. The light page with the default blue is the baseline (it has a few pairs
 * Tailwind's own greys leave under 4.5:1, which this change does not touch); a theme must add none. Text on a gradient or a picture is skipped.
 */
test.use(phone(390, 844));
test.setTimeout(300_000);

interface Row {
  key: string;
  ratio: number;
  need: number;
}

async function measure(page: Page): Promise<Row[]> {
  return page.evaluate(() => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (css: string): [number, number, number, number] => {
      ctx.globalCompositeOperation = "copy";
      ctx.fillStyle = "#000";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const over = (top: [number, number, number, number], under: number[]): [number, number, number] => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])) as [number, number, number];
    const out: { key: string; ratio: number; need: number }[] = [];
    const root = document.body;
    const all = [root, ...root.querySelectorAll<HTMLElement>("*")];
    for (const el of all) {
      const own = [...el.childNodes].filter((n) => n.nodeType === 3 && (n.textContent ?? "").trim().length > 0);
      if (!own.length) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > document.documentElement.scrollHeight) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      // the colour behind: layers of background from this element upwards until one is solid; a picture or gradient means unknown
      const layers: [number, number, number, number][] = [];
      let unknown = false;
      let opacity = 1;
      for (let n: HTMLElement | null = el; n; n = n.parentElement) {
        const s = getComputedStyle(n);
        opacity *= Number(s.opacity);
        if (s.backgroundImage !== "none") {
          unknown = true;
          break;
        }
        const c = rgba(s.backgroundColor);
        if (c[3] > 0) {
          layers.push(c);
          if (c[3] >= 1) break;
        }
      }
      if (unknown || opacity < 1) continue;
      let under: number[] = [255, 255, 255];
      if (!layers.length || layers[layers.length - 1][3] < 1) under = rgba(getComputedStyle(document.documentElement).backgroundColor)[3] > 0 ? rgba(getComputedStyle(document.documentElement).backgroundColor).slice(0, 3) : [255, 255, 255];
      let bg: number[] = under;
      for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg);
      const fgRaw = rgba(cs.color);
      const fg = over(fgRaw, bg);
      const l1 = lum(fg), l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const size = parseFloat(cs.fontSize);
      const weight = Number(cs.fontWeight) || 400;
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const text = (own[0].textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 28);
      out.push({ key: `${el.tagName.toLowerCase()}|${text}`, ratio, need: large ? 3 : 4.5 });
    }
    return out;
  });
}

const failing = (rows: Row[]) => new Map(rows.filter((r) => r.ratio < r.need - 0.005).map((r) => [r.key, r.ratio]));

const VARIANTS: { name: string; prefs: Partial<ThemePrefs> }[] = [
  { name: "dark, blue", prefs: { mode: "dark" } },
  { name: "dark, violet, colour-blind", prefs: { mode: "dark", accent: { id: "violet" }, colourBlind: true } },
  { name: "light, teal", prefs: { accent: { id: "teal" } } },
  { name: "light, orange, colour-blind", prefs: { accent: { id: "orange" }, colourBlind: true } },
];

for (const screen of SCREENS) {
  test(`${screen.name}: no theme adds text under its contrast (4.5:1, or 3:1 for large text) that the plain light page did not already have`, async ({ page }) => {
    // the plain light page with the default blue
    await screen.open(page);
    const base = failing(await measure(page));
    const measured = (await measure(page)).length;
    expect(measured, "the screen has text to measure").toBeGreaterThan(8);
    for (const v of VARIANTS) {
      const p = await page.context().newPage();
      await withTheme(p, v.prefs);
      await screen.open(p);
      const bad = [...failing(await measure(p))].filter(([k]) => !base.has(k)).map(([k, r]) => `${k} ${r.toFixed(2)}`);
      await p.close();
      expect(bad, `${screen.name}, ${v.name}`).toEqual([]);
    }
  });
}

/**
 * Green and red text and the white-on-green Buy button on a wide screen (where Tailwind's own emerald-500/600 and rose-500/600 are lighter than
 * 4.5:1 on white): probes built from the real classes, set on the page's own backgrounds, in light and dark and with the colour-blind look.
 */
test.describe("wide screen", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  const LOOKS: { name: string; prefs: Partial<ThemePrefs> }[] = [
    { name: "light", prefs: {} },
    { name: "dark", prefs: { mode: "dark" } },
    { name: "light, colour-blind", prefs: { colourBlind: true } },
    { name: "dark, colour-blind", prefs: { mode: "dark", colourBlind: true } },
  ];
  for (const look of LOOKS) {
    test(`green and red text reads at 4.5:1 on white, the tinted cards and the page (${look.name})`, async ({ page }) => {
      await withTheme(page, look.prefs);
      await SCREENS[0].open(page);
      const bad = await page.evaluate(() => {
        const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
        const rgb = (css: string) => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = "#000";
          ctx.fillStyle = css;
          ctx.fillRect(0, 0, 1, 1);
          return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
        };
        const lum = (c: number[]) => {
          const f = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
          return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
        };
        const ratio = (a: number[], b: number[]) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
        const out: string[] = [];
        const host = document.createElement("div");
        document.body.appendChild(host);
        for (const bg of ["bg-surface", "bg-slate-50", "bg-emerald-50", "bg-rose-50"]) {
          for (const fg of ["text-emerald-500", "text-emerald-600", "text-rose-500", "text-rose-600"]) {
            if ((bg === "bg-emerald-50" && fg.includes("rose")) || (bg === "bg-rose-50" && fg.includes("emerald"))) continue;
            const el = document.createElement("span");
            el.className = `${bg} ${fg}`;
            el.textContent = "1,234.50";
            host.appendChild(el);
            const cs = getComputedStyle(el);
            const r = ratio(rgb(cs.color), rgb(cs.backgroundColor));
            if (r < 4.5) out.push(`${bg} ${fg} ${r.toFixed(2)}`);
          }
        }
        const btn = document.createElement("button");
        btn.className = "bg-up-600 text-white";
        host.appendChild(btn);
        const bs = getComputedStyle(btn);
        const rb = ratio(rgb(bs.color), rgb(bs.backgroundColor));
        if (rb < 4.5) out.push(`bg-up-600 text-white ${rb.toFixed(2)}`);
        host.remove();
        return out;
      });
      expect(bad).toEqual([]);
    });
  }
});
