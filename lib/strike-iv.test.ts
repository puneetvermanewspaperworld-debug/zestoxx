import { test } from "node:test";
import assert from "node:assert/strict";
import { atmRow, chainStats, strikeIv, type ChainRow, type OptionLeg } from "./options";
import { cellFor } from "./chain-view";

const leg = (iv: number): OptionLeg => ({ ltp: 100, prevClose: 90, oi: 1000, prevOi: 900, volume: 10, iv });
/** the call's IV is the higher one at every strike, as the feed sends it */
const row = (strike: number, callIv: number, putIv: number): ChainRow => ({ strike, call: leg(callIv), put: leg(putIv) });
const rows = [row(25700, 15.12, 14.1), row(25750, 14.9, 13.91), row(25800, 14.74, 13.73), row(25850, 14.5, 13.5), row(25900, 14.3, 13.2)];
const SPOT = 25782.9; // nearest strike: 25800

test("the strike nearest the spot is the at-the-money one", () => {
  assert.equal(atmRow(rows, SPOT)?.strike, 25800);
  assert.equal(atmRow([], SPOT), null);
});

test("below the at-the-money strike the IV is the put's", () => {
  assert.equal(strikeIv(rows[0], 25800), 14.1);
  assert.equal(strikeIv(rows[1], 25800), 13.91);
});

test("above the at-the-money strike the IV is the call's", () => {
  assert.equal(strikeIv(rows[3], 25800), 14.5);
  assert.equal(strikeIv(rows[4], 25800), 14.3);
});

test("at the at-the-money strike the IV is the mean of the two legs, as the ATM IV is", () => {
  const atm = rows[2];
  assert.equal(strikeIv(atm, 25800), (14.74 + 13.73) / 2);
  assert.equal(strikeIv(atm, 25800), chainStats(rows, SPOT)?.atmIv);
});

test("a figure from the feed is used as it is: never recalculated, and never taken from the other leg", () => {
  // the leg to read has no IV: the strike has none, the in-the-money leg's is not put in its place
  assert.equal(strikeIv(row(25750, 14.9, 0), 25800), null);
  assert.equal(strikeIv(row(25850, 0, 13.5), 25800), null);
  // at the ATM strike one leg with an IV is the mean of one (the ATM IV does the same)
  assert.equal(strikeIv(row(25800, 0, 13.73), 25800), 13.73);
  assert.equal(strikeIv(row(25800, 0, 0), 25800), null);
  // no ATM strike (no rows to find it in): nothing
  assert.equal(strikeIv(rows[0], undefined), null);
});

test("a spot just above or below a strike still gives the same side by the ATM strike", () => {
  // spot 25810: the ATM strike is 25800, which is below the spot but is still read as the mean of the two
  const atm = atmRow(rows, 25810)!.strike;
  assert.equal(atm, 25800);
  assert.equal(strikeIv(rows[1], atm), 13.91);
  assert.equal(strikeIv(rows[3], atm), 14.5);
});

test("the chain's IV column draws the strike's IV on both sides, and a leg's own when none is given", () => {
  const r = rows[1];
  const iv = strikeIv(r, 25800);
  assert.equal(cellFor("iv", r.call, "abs", iv).text, "13.9%");
  assert.equal(cellFor("iv", r.put, "abs", iv).text, "13.9%");
  assert.equal(cellFor("iv", r.call, "abs").text, "14.9%");
  assert.equal(cellFor("iv", r.call, "abs", null).text, "--");
});
