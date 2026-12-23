import { test } from "node:test";
import assert from "node:assert/strict";
import { exchangeOf } from "./exchange-label";

test("a share, an ETF and an NSE index are NSE; the BSE Sensex is BSE; a coin is Crypto", () => {
  assert.equal(exchangeOf("stock", "Reliance Industries"), "NSE");
  assert.equal(exchangeOf("index", "Nifty 50"), "NSE");
  assert.equal(exchangeOf("index", "NIFTY PVT BANK"), "NSE");
  assert.equal(exchangeOf("index", "BSE Sensex"), "BSE");
  assert.equal(exchangeOf("crypto", "Bitcoin"), "Crypto");
});
