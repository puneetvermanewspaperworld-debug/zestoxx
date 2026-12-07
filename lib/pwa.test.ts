import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import manifest from "../app/manifest";
import { DEFAULT_PREFS } from "./theme/prefs";
import { PAGE } from "./theme/tokens";

/** width and height from a PNG's header */
const pngSize = (file: string) => {
  const b = fs.readFileSync(file);
  assert.equal(b.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${file} is a PNG`);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
};

test("the manifest makes the app installable: a name, a standalone display, a start page and icons", () => {
  const m = manifest();
  assert.equal(m.name, "Zestoxx");
  assert.equal(m.short_name, "Zestoxx");
  assert.equal(m.display, "standalone");
  assert.equal(m.scope, "/");
  assert.equal(m.id, "/app/watchlist");
});

test("it starts on the Watchlist, a page that exists, inside its scope", () => {
  const m = manifest();
  assert.equal(m.start_url, "/app/watchlist");
  assert.ok(fs.existsSync("app/app/watchlist/page.tsx"));
  assert.ok(m.start_url!.startsWith(m.scope!));
  assert.doesNotMatch(m.start_url!, /[?#]/, "no tracking in the start address");
});

test("each icon is a real PNG of the size it declares, and there is a 192, a 512 and a maskable one", () => {
  const icons = manifest().icons!;
  for (const i of icons) {
    const { w, h } = pngSize(`public${i.src}`);
    assert.equal(`${w}x${h}`, i.sizes, i.src);
    assert.equal(i.type, "image/png");
  }
  assert.ok(icons.some((i) => i.sizes === "192x192" && i.purpose === "any"));
  assert.ok(icons.some((i) => i.sizes === "512x512" && i.purpose === "any"));
  assert.ok(icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable"));
});

test("the iPhone icon is 180 x 180, the favicon holds a 32 and a 48 pixel icon, and the default Next.js favicon is gone", () => {
  assert.deepEqual(pngSize("app/apple-icon.png"), { w: 180, h: 180 });
  const ico = fs.readFileSync("app/favicon.ico");
  assert.equal(ico.readUInt16LE(2), 1); // an icon
  assert.equal(ico.readUInt16LE(4), 2); // two images
  assert.deepEqual([ico.readUInt8(6), ico.readUInt8(22)], [32, 48]);
  assert.ok(ico.length < 5000, "ours, not the 25 KB default");
});

test("the colours are the light page's, the look a person who never chose gets", () => {
  const m = manifest();
  assert.equal(DEFAULT_PREFS.mode, "light");
  assert.equal(m.background_color, PAGE.light);
  assert.equal(m.theme_color, PAGE.light);
});

test("there is no service worker and no push: nothing is cached, nothing is sent", () => {
  for (const f of ["public/sw.js", "public/service-worker.js", "app/sw.ts"]) assert.equal(fs.existsSync(f), false, f);
  const manifestSrc = fs.readFileSync("app/manifest.ts", "utf8");
  assert.doesNotMatch(manifestSrc, /gcm_sender_id|serviceworker/i);
});
