import test from "node:test";
import assert from "node:assert/strict";
import { newId, resetIds } from "./ids";

test("ids made in the same millisecond are all different, and in the order they were made", () => {
  resetIds();
  const ids = Array.from({ length: 10_000 }, () => newId(1_790_000_000_000));
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual([...ids].sort((a, b) => a - b), ids);
});

test("when the clock moves on, an id is the time; when it stands still or goes back, the count goes on", () => {
  resetIds();
  assert.equal(newId(1000), 1000);
  assert.equal(newId(1000), 1001);
  assert.equal(newId(900), 1002);
  assert.equal(newId(5000), 5000);
});

test("the old way, `now + Math.random()`, repeated an id about once in 4,096 pairs (why ids no longer use it)", () => {
  let seed = 123456789;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const now = 1_790_000_000_000;
  let same = 0;
  const trials = 400_000;
  for (let i = 0; i < trials; i++) if (now + rnd() === now + rnd()) same++;
  assert.ok(same / trials > 1 / 8192 && same / trials < 1 / 2048, `repeats: ${same} of ${trials}`);
});
