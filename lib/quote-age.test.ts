import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { QUOTE_OLD_MS, fmtQuoteClock, quoteAgeLabel, quoteIsOld } from "./quote-age";

// 2026-11-12 10:04:12 IST is 04:34:12 UTC
const at = Date.UTC(2026, 10, 12, 4, 34, 12);

describe("a price is shown with the time it was read once it is older than 10 s", () => {
  it("is current at 10 s and old past it", () => {
    assert.equal(QUOTE_OLD_MS, 10_000);
    assert.equal(quoteIsOld(at, at + 10_000), false);
    assert.equal(quoteIsOld(at, at + 10_001), true);
    assert.equal(quoteAgeLabel(at, at + 9_000), null);
    assert.equal(quoteAgeLabel(at, at + 11_000), "as of 10:04:12");
  });

  it("says nothing for a price with no time (there is nothing to say)", () => {
    assert.equal(quoteIsOld(undefined), false);
    assert.equal(quoteIsOld(null), false);
    assert.equal(quoteIsOld(Number.NaN), false);
    assert.equal(quoteAgeLabel(undefined), null);
  });

  it("names the weekday for an earlier day, and keeps the seconds", () => {
    const friday = Date.UTC(2026, 10, 13, 10, 0, 5); // Fri 15:30:05 IST
    assert.equal(fmtQuoteClock(friday, friday + 60_000), "15:30:05");
    assert.equal(fmtQuoteClock(friday, friday + 3 * 86_400_000), "Fri 15:30:05");
    assert.equal(quoteAgeLabel(friday, friday + 3 * 86_400_000), "as of Fri 15:30:05");
  });

  it("uses Indian time whatever the machine's zone", () => {
    const late = Date.UTC(2026, 10, 12, 20, 0, 0); // 01:30 IST the next day
    assert.equal(fmtQuoteClock(late, late + 1_000), "01:30:00");
  });
});
