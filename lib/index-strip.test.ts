import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DEFAULT_STRIP, MAX_STRIP, STRIP_KEY, addToStrip, changePoints, moveInStrip, openChartLabel, parseStrip, removeFromStrip, stripChartPath, stripLabel } from "./index-strip";
import { isChartableId } from "./dynamic-symbols";
import { APP_VERSION, SHARE_URL, SUPPORT_EMAIL, supportHref } from "./account-links";

describe("the index strip's list", () => {
  it("starts with Nifty 50 and Bank Nifty", () => {
    assert.deepEqual([...DEFAULT_STRIP], ["NIFTY50", "BANKNIFTY"]);
    assert.deepEqual(parseStrip(null), ["NIFTY50", "BANKNIFTY"]); // nothing stored on this device yet
  });
  it("holds at most six, refuses a seventh and a duplicate, with the reason", () => {
    let list: string[] = [...DEFAULT_STRIP];
    for (const s of ["SBIN", "ITC", "INFY", "TCS"]) {
      const r = addToStrip(list, s);
      assert.ok(r.ok);
      if (r.ok) list = r.list;
    }
    assert.equal(list.length, MAX_STRIP);
    const full = addToStrip(list, "HDFCBANK");
    assert.ok(!full.ok && /holds 6/.test(full.reason));
    const dup = addToStrip(list, "SBIN");
    assert.ok(!dup.ok && /already/.test(dup.reason));
  });
  it("removes and moves, and a move past either end changes nothing", () => {
    const l = ["A", "B", "C"];
    assert.deepEqual(removeFromStrip(l, "B"), ["A", "C"]);
    assert.deepEqual(moveInStrip(l, "C", -1), ["A", "C", "B"]);
    assert.deepEqual(moveInStrip(l, "A", -1), l);
    assert.deepEqual(moveInStrip(l, "C", 1), l);
    assert.deepEqual(moveInStrip(l, "Z", 1), l);
  });
  it("reads a stored value safely: junk, duplicates and too many never break it", () => {
    assert.deepEqual(parseStrip(JSON.stringify(["SBIN", "SBIN", "ITC"])), ["SBIN", "ITC"]);
    assert.deepEqual(parseStrip(JSON.stringify(["A", "B", "C", "D", "E", "F", "G", "H"])), ["A", "B", "C", "D", "E", "F"]);
    assert.deepEqual(parseStrip(JSON.stringify([1, null, "", "<script>", "IDX NIFTY IT"])), ["IDX NIFTY IT"]);
    assert.deepEqual(parseStrip("not json"), ["NIFTY50", "BANKNIFTY"]);
    assert.deepEqual(parseStrip(JSON.stringify({ a: 1 })), ["NIFTY50", "BANKNIFTY"]);
    assert.deepEqual(parseStrip("[]"), []); // an empty strip is a choice, not a missing value
  });
  it("labels the app's own indices, and drops IDX from the others", () => {
    assert.equal(stripLabel("NIFTY50"), "Nifty 50");
    assert.equal(stripLabel("BANKNIFTY"), "Bank Nifty");
    assert.equal(stripLabel("IDX NIFTY PVT BANK"), "NIFTY PVT BANK");
    assert.equal(stripLabel("SBIN"), "SBIN");
  });
});

describe("the change in points", () => {
  it("comes from the price and the day's per cent, and is null when either is missing (never a made-up figure)", () => {
    assert.ok(Math.abs((changePoints(25250, (50 / 25200) * 100) ?? NaN) - 50) < 1e-9);
    assert.ok(Math.abs((changePoints(54000, (-135 / 54135) * 100) ?? NaN) + 135) < 1e-9);
    assert.equal(changePoints(null, 1), null);
    assert.equal(changePoints(100, null), null);
    assert.equal(changePoints(100, -100), null);
    assert.equal(changePoints(NaN, 1), null);
    assert.equal(changePoints(100, 0), 0);
  });
});

describe("the strip makes no requests of its own beyond the app's", () => {
  const src = fs.readFileSync("components/IndexStrip.tsx", "utf8");
  it("never names a feed, and fetches only the symbol search", () => {
    assert.ok(!/upstox/i.test(src));
    const fetches = [...src.matchAll(/fetch\(([^)]*)\)/g)].map((m) => m[1]);
    assert.equal(fetches.length, 1);
    assert.match(fetches[0], /\/api\/watchlist-search\?q=/);
  });
  it("prices its symbols with the hook every other screen uses (the shared read, the same polling)", () => {
    assert.match(src, /useRowQuotes\(symbols, \{ lastKnown: true \}\)/);
  });
  it("keeps its choice in localStorage only: no request, no database field", () => {
    const store = fs.readFileSync("lib/index-strip.ts", "utf8");
    assert.ok(!/fetch\(/.test(store));
    assert.equal(STRIP_KEY, "zestoxx:index-strip:v1");
    assert.ok(!/index-strip|indexStrip|STRIP/i.test(fs.readFileSync("app/api/portfolio/route.ts", "utf8")));
    assert.ok(!/stripSymbols|indexStrip/i.test(fs.readFileSync("prisma/schema.prisma", "utf8")));
  });
});

describe("tapping a strip cell opens that symbol's chart", () => {
  it("goes to the chart page the watchlist sheet's View chart opens, with an index id's spaces encoded", () => {
    assert.equal(stripChartPath("NIFTY50"), "/app/trade/NIFTY50");
    assert.equal(stripChartPath("BANKNIFTY"), "/app/trade/BANKNIFTY");
    assert.equal(stripChartPath("IDX NIFTY IT"), "/app/trade/IDX%20NIFTY%20IT");
    // the sheet pushes the symbol as it is; the browser reads that as the same address
    const sheet = fs.readFileSync("components/phone/SymbolSheet.tsx", "utf8");
    assert.match(sheet, /router\.push\(`\/app\/trade\/\$\{symbol\}`\)/);
    for (const id of ["NIFTY50", "BANKNIFTY", "IDX NIFTY IT", "SBIN"]) assert.equal(new URL(`/app/trade/${id}`, "http://x").pathname, stripChartPath(id));
  });
  it("has the accessible name 'Open <name> chart'", () => {
    assert.equal(openChartLabel("NIFTY50"), "Open Nifty 50 chart");
    assert.equal(openChartLabel("BANKNIFTY"), "Open Bank Nifty chart");
    assert.equal(openChartLabel("IDX NIFTY IT"), "Open NIFTY IT chart");
    assert.equal(openChartLabel("SBIN"), "Open SBIN chart");
  });
  it("every symbol the strip starts with has a chart; a made-up id has none", () => {
    for (const s of DEFAULT_STRIP) assert.equal(isChartableId(s), true);
    assert.equal(isChartableId("IDX NIFTY IT"), true);
    assert.equal(isChartableId("not a symbol!"), false);
  });
  it("the cell is one real button, off while the panel is open, that only pushes the chart address (no request of its own)", () => {
    const src = fs.readFileSync("components/IndexStrip.tsx", "utf8");
    assert.match(src, /aria-label=\{`\$\{openChartLabel\(s\)\}\. \$\{spoken\}`\}/); // the name starts with "Open <name> chart", then the spoken price
    assert.ok(!/sr-only/.test(src.slice(0, src.indexOf("function Panel"))), "no hidden text is added to a cell");
    assert.match(src, /disabled=\{open\}/);
    assert.match(src, /router\.push\(stripChartPath\(s\)\)/);
    assert.match(src, /min-h-11 w-full/); // the whole cell, at least 44 px tall
  });
});

describe("the Account page's links", () => {
  it("shares the public site, never a preview address", () => {
    assert.equal(new URL(SHARE_URL).hostname, "www.zestoxx.com");
  });
  it("has no contact address until the owner sets one (nothing invented), and then a mailto link", () => {
    assert.equal(SUPPORT_EMAIL, null);
    assert.equal(supportHref(), null);
    assert.equal(supportHref("help@example.com"), "mailto:help@example.com");
    assert.equal(supportHref("not an address"), null);
  });
  it("shows the app's version from package.json", () => {
    assert.equal(APP_VERSION, JSON.parse(fs.readFileSync("package.json", "utf8")).version);
  });
  it("has no row that needs a sign-in or a broker", () => {
    const src = fs.readFileSync("components/phone/PhoneAccount.tsx", "utf8");
    for (const word of ["Profile", "Log out", "Logout", "Connected apps", "App code", "Mandates", "Gift stocks", "Family", "Tax P&amp;L", "Tax P&L"]) assert.ok(!src.includes(`>${word}<`) && !src.includes(`label="${word}"`), word);
  });
});
