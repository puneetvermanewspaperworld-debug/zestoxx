import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SORT, SORT_CHOICES, describeSort, nextSort, readSort, sortRows, type SortableRow } from "./portfolio-sort";

const row = (name: string, o: Partial<SortableRow> = {}): SortableRow => ({ name, chg: 0, ltp: 100, pnl: 0, pnlpct: 0, invested: 100, ...o });

test("six choices: A to Z, day change, last price, profit and loss in rupees, profit and loss per cent, invested", () => {
  assert.deepEqual(SORT_CHOICES.map((c) => c.key), ["name", "chg", "ltp", "pnl", "pnlpct", "invested"]);
});

test("tap selects a choice in its own first direction, tap the same again flips it, back and forth", () => {
  let s = nextSort(null, "pnl");
  assert.deepEqual(s, { key: "pnl", dir: "desc" });
  s = nextSort(s, "pnl");
  assert.deepEqual(s, { key: "pnl", dir: "asc" });
  s = nextSort(s, "pnl");
  assert.deepEqual(s, { key: "pnl", dir: "desc" });
  s = nextSort(s, "name");
  assert.deepEqual(s, { key: "name", dir: "asc" });
  assert.deepEqual(nextSort(s, "name"), { key: "name", dir: "desc" });
});

test("sorting by each choice, both ways, with ties in A to Z order", () => {
  const rows = [row("B", { ltp: 20, pnl: -5, pnlpct: -1, invested: 300, chg: 2 }), row("A", { ltp: 10, pnl: 9, pnlpct: 4, invested: 100, chg: -1 }), row("C", { ltp: 20, pnl: 1, pnlpct: 0.5, invested: 200, chg: 2 })];
  const names = (k: Parameters<typeof nextSort>[1], dir: "asc" | "desc") => sortRows(rows, { key: k, dir }).map((r) => r.name).join("");
  assert.equal(names("name", "asc"), "ABC");
  assert.equal(names("name", "desc"), "CBA");
  assert.equal(names("ltp", "desc"), "BCA"); // B and C tie on 20: A to Z
  assert.equal(names("ltp", "asc"), "ABC");
  assert.equal(names("pnl", "desc"), "ACB");
  assert.equal(names("pnlpct", "asc"), "BCA");
  assert.equal(names("invested", "desc"), "BCA");
  assert.equal(names("chg", "desc"), "BCA");
});

test("a row with no day change goes last whichever way, and the input is not changed", () => {
  const rows = [row("A", { chg: null }), row("B", { chg: 1 }), row("C", { chg: -1 })];
  assert.deepEqual(sortRows(rows, { key: "chg", dir: "desc" }).map((r) => r.name), ["B", "C", "A"]);
  assert.deepEqual(sortRows(rows, { key: "chg", dir: "asc" }).map((r) => r.name), ["C", "B", "A"]);
  assert.deepEqual(rows.map((r) => r.name), ["A", "B", "C"]);
});

test("nothing chosen means A to Z", () => {
  assert.deepEqual(sortRows([row("B"), row("A")], null).map((r) => r.name), ["A", "B"]);
  assert.deepEqual(DEFAULT_SORT, { key: "name", dir: "asc" });
});

test("what was saved on the device is read back, and anything else is ignored", () => {
  assert.deepEqual(readSort(JSON.stringify({ key: "ltp", dir: "asc" })), { key: "ltp", dir: "asc" });
  for (const bad of [null, undefined, "", "x", "{}", JSON.stringify({ key: "nope", dir: "asc" }), JSON.stringify({ key: "ltp", dir: "up" }), "null", "7"]) assert.equal(readSort(bad), null);
});

test("the words for a screen reader", () => {
  assert.equal(describeSort(null), "Sorted A to Z");
  assert.equal(describeSort({ key: "name", dir: "desc" }), "Sorted Z to A");
  assert.equal(describeSort({ key: "pnl", dir: "desc" }), "Sorted by Profit and loss ₹, high to low");
});
