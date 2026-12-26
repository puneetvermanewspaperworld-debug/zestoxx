import { test } from "node:test";
import assert from "node:assert/strict";
import { quoteIdsFor } from "./quote-ids";

test("what is held, ordered or alerted on comes before what a screen wants, without repeats; the app's own symbols and contracts are left out", () => {
  const r = quoteIdsFor(["ITC", "RELIANCE", "NIFTY 50#C1"], ["WIPRO", "ITC"], ["SUZLON"], ["ITC", "IRCTC"]);
  assert.deepEqual(r.ids, ["ITC", "WIPRO", "SUZLON", "IRCTC"]);
  assert.deepEqual(r.shared, ["ITC", "WIPRO", "SUZLON"], "a screen's own symbols are not shared");
});

test("a screen cannot push a symbol with an order or an alert out of the cap", () => {
  const many = Array.from({ length: 30 }, (_, i) => `SYM${i}`);
  const r = quoteIdsFor(["ITC"], ["WIPRO"], ["SUZLON"], many, 25);
  assert.equal(r.ids.length, 25);
  assert.deepEqual(r.ids.slice(0, 3), ["ITC", "WIPRO", "SUZLON"]);
  assert.deepEqual(r.shared, ["ITC", "WIPRO", "SUZLON"]);
});

test("more than the cap held: only the ones that are asked about are shared", () => {
  const held = Array.from({ length: 30 }, (_, i) => `SYM${i}`);
  const r = quoteIdsFor(held, [], [], ["IRCTC"], 25);
  assert.equal(r.ids.length, 25);
  assert.deepEqual(r.shared, r.ids, "the ones past the cap are not asked, so no list may count on them");
});
