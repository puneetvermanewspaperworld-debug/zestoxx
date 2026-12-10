/**
 * Draws the app's icons from its own mark (the charcoal "Z" in Space Grotesk on the brand gradient, as in the top bar and the landing page).
 * Run by hand after changing the mark or the accent; the outputs are committed:
 *
 *   npx tsx --tsconfig tsconfig.json scripts/make-pwa-icons.ts
 *
 *   public/icons/icon-192.png, icon-512.png    rounded square on a transparent ground (purpose "any")
 *   public/icons/icon-maskable-512.png         full bleed, the Z inside the central 60% so any mask keeps it (purpose "maskable")
 *   app/apple-icon.png                         180 x 180, full bleed and opaque (iOS rounds it itself)
 *   app/favicon.ico                            32 x 32 and 48 x 48 PNGs in an icon container
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { BRAND } from "../lib/theme/tokens";

/** The logo mark: the brand gradient (Zest orange to golden yellow) with a charcoal Z, which reads 5.8:1 or more on every part of it. */
const GROUND = `linear-gradient(135deg, ${BRAND.gradient.from}, ${BRAND.gradient.to})`;
const FONT = fs.readFileSync(path.join("app", "fonts", "SpaceGrotesk-latin-wght.woff2")).toString("base64");

/** `radius` and `glyph` are fractions of the side; a radius of 0 is full bleed. */
const page = (size: number, radius: number, glyph: number) => `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:SG;src:url(data:font/woff2;base64,${FONT}) format("woff2");font-weight:300 700}
html,body{margin:0;background:transparent}
div{width:${size}px;height:${size}px;border-radius:${Math.round(size * radius)}px;background:${GROUND};color:${BRAND.charcoal};display:flex;align-items:center;justify-content:center;
font:700 ${Math.round(size * glyph)}px/1 SG,sans-serif;letter-spacing:-0.02em}
span{display:block;transform:translateY(-${(size * glyph * 0.03).toFixed(1)}px)}
</style><div><span>Z</span></div>`;

async function main() {
  const browser = await chromium.launch({ channel: "chrome" }); // the Chrome the e2e suite uses
  const draw = async (size: number, radius: number, glyph: number): Promise<Buffer> => {
    const p = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await p.setContent(page(size, radius, glyph));
    await p.evaluate(() => document.fonts.ready);
    const png = await p.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    await p.close();
    return png;
  };
  fs.mkdirSync(path.join("public", "icons"), { recursive: true });
  fs.writeFileSync(path.join("public", "icons", "icon-192.png"), await draw(192, 0.22, 0.62));
  fs.writeFileSync(path.join("public", "icons", "icon-512.png"), await draw(512, 0.22, 0.62));
  fs.writeFileSync(path.join("public", "icons", "icon-maskable-512.png"), await draw(512, 0, 0.44));
  fs.writeFileSync(path.join("app", "apple-icon.png"), await draw(180, 0, 0.5));
  const ico = [await draw(32, 0.2, 0.64), await draw(48, 0.2, 0.64)];
  const sizes = [32, 48];
  const head = Buffer.alloc(6 + 16 * ico.length);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(ico.length, 4);
  let offset = head.length;
  ico.forEach((png, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(sizes[i], e);
    head.writeUInt8(sizes[i], e + 1);
    head.writeUInt16LE(1, e + 4); // planes
    head.writeUInt16LE(32, e + 6); // bits per pixel
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  fs.writeFileSync(path.join("app", "favicon.ico"), Buffer.concat([head, ...ico]));
  await browser.close();
  console.log("ground", GROUND);
}
void main();
