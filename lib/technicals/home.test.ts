import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { isChartableId } from "../dynamic-symbols";
import { rankMatches, type Candidate } from "../search-match";
import { QUICK, shortName, technicalsPath, watchlistChoices } from "./home";
import { MAX_RECENTS, RECENTS_KEY, addRecent, parseRecents, type Recent } from "./recents";

const R = (symbol: string, name = symbol): Recent => ({ symbol, name });

test("quick indices: Nifty 50, Bank Nifty and Sensex, each of which can open Technicals", () => {
  assert.deepEqual(QUICK.map((q) => q.label), ["NIFTY 50", "BANK NIFTY", "SENSEX"]);
  for (const q of QUICK) assert.ok(isChartableId(q.symbol), q.symbol);
});

test("an address round-trips: an index id with spaces and a symbol with an ampersand", () => {
  assert.equal(technicalsPath("RELIANCE"), "/app/technicals/RELIANCE");
  assert.equal(technicalsPath("IDX NIFTY IT"), "/app/technicals/IDX%20NIFTY%20IT");
  assert.equal(technicalsPath("M&M"), "/app/technicals/M%26M");
  for (const id of ["IDX NIFTY IT", "M&M", "SENSEX"]) assert.equal(decodeURIComponent(technicalsPath(id).split("/").pop()!), id);
  assert.equal(shortName("IDX NIFTY IT"), "NIFTY IT");
  assert.equal(shortName("TCS"), "TCS");
});

test("recents: newest first, a symbol once, at most five", () => {
  let list: Recent[] = [];
  for (const s of ["A1", "B2", "C3", "D4", "E5", "F6"]) list = addRecent(list, R(s));
  assert.deepEqual(list.map((r) => r.symbol), ["F6", "E5", "D4", "C3", "B2"]);
  assert.equal(list.length, MAX_RECENTS);
  // a symbol searched for again moves to the front and is not listed twice
  list = addRecent(list, R("C3", "Three"));
  assert.deepEqual(list.map((r) => r.symbol), ["C3", "F6", "E5", "D4", "B2"]);
  assert.equal(list[0].name, "Three");
});

test("recents read back: what is kept is what comes back, and nothing else gets in", () => {
  const kept = JSON.stringify([R("RELIANCE", "Reliance Industries Ltd"), R("IDX NIFTY IT", "Nifty IT"), R("SENSEX", "BSE Sensex")]);
  assert.deepEqual(parseRecents(kept).map((r) => r.symbol), ["RELIANCE", "IDX NIFTY IT", "SENSEX"]);
  assert.deepEqual(parseRecents(null), []);
  assert.deepEqual(parseRecents(""), []);
  assert.deepEqual(parseRecents("not json"), []);
  assert.deepEqual(parseRecents('{"symbol":"TCS"}'), []);
  // entries that are not symbols are dropped, doubles are dropped, and the list is cut to five
  const messy = JSON.stringify([null, 5, { symbol: 7 }, { symbol: "bad symbol!" }, { symbol: "../../etc" }, R("TCS"), R("TCS"), R("A1"), R("B2"), R("C3"), R("D4"), R("E5")]);
  assert.deepEqual(parseRecents(messy).map((r) => r.symbol), ["TCS", "A1", "B2", "C3", "D4"]);
  // a name that is missing or not text is the symbol; a long one is cut
  assert.equal(parseRecents(JSON.stringify([{ symbol: "TCS" }]))[0].name, "TCS");
  assert.equal(parseRecents(JSON.stringify([{ symbol: "TCS", name: "x".repeat(500) }]))[0].name.length, 80);
  assert.equal(RECENTS_KEY, "zestoxx:technicals-recent:v1"); // (the e2e specs set it by name)
});

test("watchlist choices: the symbols Technicals can read, in the watchlist's order, once each; crypto and what cannot open a chart are left out", () => {
  const got = watchlistChoices(["NIFTY50", "BANKNIFTY", "SENSEX", "BTC", "IDX INDIA VIX", "RELIANCE", "RELIANCE", "not a symbol!", "ETH"]);
  assert.deepEqual(got.map((c) => c.symbol), ["NIFTY50", "BANKNIFTY", "SENSEX", "IDX INDIA VIX", "RELIANCE"]);
  assert.equal(got[0].name.length > 0, true);
  assert.deepEqual(watchlistChoices([]), []);
  assert.deepEqual(watchlistChoices(["BTC", "ETH"]), []);
});

/* The search itself is the app's one search (rankMatches over the instrument list). These are the rows of the exchange's list the Technicals home must find. */
const row = (symbol: string, name: string, kind: Candidate["kind"], fno = false): Candidate => ({ symbol, name, kind, fno, hay: symbol.replace(/^IDX /, "") });
const LIST: Candidate[] = [
  row("RELIANCE", "Reliance Industries Ltd", "equity", true),
  row("RELIANCEPP", "Reliance Power Ltd", "equity"),
  row("SENSEX", "S&P BSE SENSEX", "index", true),
  row("IDX NIFTYNXT50", "Nifty Next 50", "index"),
  row("IDX MIDCPNIFTY", "Nifty Midcap Select", "index", true),
  row("IDX NIFTY BANK", "Nifty Bank", "index"),
  row("NIFTYBEES", "Nippon India ETF Nifty 50 BeES", "etf"),
  row("TCS", "Tata Consultancy Services Ltd", "equity", true),
];
test("the shared search finds RELIANCE, SENSEX, NIFTY NEXT 50 and MIDCAP SELECT, each first", () => {
  assert.equal(rankMatches("reliance", LIST)[0].symbol, "RELIANCE");
  assert.equal(rankMatches("sensex", LIST)[0].symbol, "SENSEX");
  assert.equal(rankMatches("nifty next 50", LIST)[0].symbol, "IDX NIFTYNXT50");
  assert.equal(rankMatches("midcap select", LIST)[0].symbol, "IDX MIDCPNIFTY");
  assert.deepEqual(rankMatches("zzzzqq", LIST), []);
  // every id the list can give opens Technicals
  for (const c of LIST) assert.ok(isChartableId(c.symbol), c.symbol);
});

test("the Technicals home has one search and asks the market for nothing of its own", () => {
  const search = fs.readFileSync("components/technicals/SymbolSearch.tsx", "utf8");
  assert.match(search, /\/api\/watchlist-search\?q=/);
  assert.doesNotMatch(search, /SYMBOLS|instrument|rankMatches/); // no second list or index of its own
  assert.doesNotMatch(search, /autoFocus=\{true\}/);
  assert.match(search, /autoFocus = false/); // the keyboard of a phone is not raised unasked
  const home = fs.readFileSync("components/views/TechnicalsHome.tsx", "utf8");
  assert.doesNotMatch(home, /fetch\(|useWatchSymbols|useCandles|loadCandleRows|\/api\//);
  assert.doesNotMatch(home, /autoFocus/);
  assert.match(home, /prefetch=\{false\}/);
  // the Explore tile opens the home, and the symbol page keeps its own address
  assert.match(fs.readFileSync("components/phone/PhoneExplore.tsx", "utf8"), /id: "technicals"[^\n]*href: "\/app\/technicals"/);
  assert.ok(fs.existsSync("app/app/technicals/page.tsx") && fs.existsSync("app/app/technicals/[symbol]/page.tsx"));
});
