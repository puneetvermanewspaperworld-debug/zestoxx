import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { FAQ_IDS, FAQ_SECTIONS, faqHref } from "./faq";

/** every `<LearnMore id="x" />` and `learn="x"` in the app's components */
function learnMoreIds(dir: string, out: Map<string, string[]> = new Map()): Map<string, string[]> {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) learnMoreIds(p, out);
    else if (/\.tsx$/.test(f)) {
      const src = readFileSync(p, "utf8");
      for (const m of src.matchAll(/<LearnMore id="([a-z0-9-]+)"|\blearn="([a-z0-9-]+)"/g)) {
        const id = m[1] ?? m[2];
        out.set(id, [...(out.get(id) ?? []), p]);
      }
    }
  }
  return out;
}

test("every answer has a unique id, a question and some text", () => {
  assert.equal(new Set(FAQ_IDS).size, FAQ_IDS.length);
  for (const s of FAQ_SECTIONS) {
    for (const i of s.items) {
      assert.match(i.id, /^[a-z0-9-]+$/);
      assert.ok(i.question.endsWith("?"), i.question);
      assert.ok(i.answer.length > 0);
      for (const b of i.answer) assert.ok(b.kind === "p" ? b.text.length > 0 : b.items.length > 0 && b.items.every((t) => t.length > 0));
    }
  }
});

test("every Learn more link in the app points at an answer that exists, and every moved answer has a link", () => {
  const used = learnMoreIds(join(__dirname, "..", "components"));
  assert.ok(used.size >= 6, "the screens link to the FAQ");
  for (const id of used.keys()) assert.ok(FAQ_IDS.includes(id), `no FAQ answer "${id}"`);
  for (const id of ["buildup-read", "oi-change-chart", "oi-levels", "averages", "range-20", "pivots", "candle-patterns", "studies-volume"]) assert.ok(used.has(id), `nothing links to "${id}"`);
  assert.equal(faqHref("averages"), "/app/faq#averages");
});

test("the averages answer is the owner's text", () => {
  const a = FAQ_SECTIONS.flatMap((s) => s.items).find((i) => i.id === "averages")!;
  const text = a.answer.map((b) => (b.kind === "p" ? b.text : b.items.join(" "))).join(" ");
  assert.match(text, /A 5-bar average is the average closing price of the last 5 candles, a 20-bar average of the last 20, a 50-bar of the last 50, and a 200-bar of the last 200\./);
  assert.match(text, /on a daily chart 5 bars is about one trading week, 20 bars about one month, 50 bars about two and a half months and 200 bars about ten months; on a 5-minute chart they are 25 minutes, 100 minutes and so on\./);
  assert.match(text, /Short averages follow price closely; long ones move slowly and show the bigger trend\./);
  assert.match(text, /it is history, not a forecast or a recommendation\./);
});

test("the long text that moved keeps its disclaimers", () => {
  const all = JSON.stringify(FAQ_SECTIONS);
  assert.match(all, /Educational data, not a recommendation/);
  assert.match(all, /not a prediction or advice/);
  assert.match(all, /Not a price floor or ceiling/);
});
