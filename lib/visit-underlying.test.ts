import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_UNDERLYING, appId, optionName, validUnderlying } from "./visit-underlying";

test("nothing picked means the Nifty 50", () => {
  assert.equal(DEFAULT_UNDERLYING, "NIFTY50");
});

test("the analyzer's and Buildup's name for the Nifty 50 is NIFTY, and back; every other id is the same", () => {
  assert.equal(optionName("NIFTY50"), "NIFTY");
  assert.equal(appId("NIFTY"), "NIFTY50");
  for (const id of ["BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "RELIANCE", "M&M", "BAJAJ-AUTO"]) {
    assert.equal(optionName(id), id);
    assert.equal(appId(id), id);
  }
});

test("only a plain symbol is kept", () => {
  for (const ok of ["NIFTY50", "RELIANCE", "M&M", "BAJAJ-AUTO", "A"]) assert.equal(validUnderlying(ok), true);
  for (const bad of ["", "reliance", "A B", "X".repeat(21), "<img>", null, undefined, 5, "IDX NIFTY"]) assert.equal(validUnderlying(bad), false);
});
