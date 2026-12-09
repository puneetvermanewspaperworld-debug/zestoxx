import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { gzipSync } from "node:zlib";
import { GET as searchGET } from "../app/api/watchlist-search/route";
import { GET as candlesGET } from "../app/api/candles/route";
import { GET as quotesGET } from "../app/api/quotes/route";
import { searchPage, searchSymbols, SEARCH_LIMIT } from "./upstox-watchlist";
import { equityKey } from "./upstox-quotes";
import { bseIndices } from "./upstox-movers";
import { matchRank, rankMatches, type Candidate } from "./search-match";
import { isChartIndex, isChartableId, isOnDemandId } from "./dynamic-symbols";

/**
 * Search and chart coverage of the index list: every index on the NSE list opens a chart, the BSE indices (Sensex, Bankex) are found, a search reads
 * company-name words and the other names people use, indices come before ETFs among equal matches, and a search shows 25 with "show more". The
 * instrument lists and the feed are replaced by a stand-in for fetch: no network and no token are used.
 */
const nseIndex = (symbol: string, name: string) => ({ segment: "NSE_INDEX", instrument_type: "INDEX", trading_symbol: symbol, name, instrument_key: `NSE_INDEX|${name}` });
const nse = [
  { segment: "NSE_EQ", instrument_type: "EQ", trading_symbol: "RELIANCE", name: "RELIANCE INDUSTRIES LTD", instrument_key: "NSE_EQ|INE002A01018", isin: "INE002A01018" },
  { segment: "NSE_EQ", instrument_type: "EQ", trading_symbol: "NIFTYBEES", name: "NIPPON NIFTY BEES", short_name: "Nippon Nifty 50 ETF", instrument_key: "NSE_EQ|INF204KB14I2", isin: "INF204KB14I2" },
  { segment: "NSE_EQ", instrument_type: "EQ", trading_symbol: "JUNIORBEES", name: "NIPPON NIFTY NEXT 50 JUNIOR BEES", short_name: "Nippon Nifty Next 50 Junior ETF", instrument_key: "NSE_EQ|INF204KB17I5", isin: "INF204KB17I5" },
  { segment: "NSE_EQ", instrument_type: "EQ", trading_symbol: "MIDCAPETF", name: "MIRAE MIDCAP ETF", short_name: "Mirae Midcap Select ETF", instrument_key: "NSE_EQ|INF769K01EI2", isin: "INF769K01EI2" },
  nseIndex("NIFTY", "Nifty 50"),
  nseIndex("BANKNIFTY", "Nifty Bank"),
  nseIndex("NIFTYNXT50", "Nifty Next 50"),
  nseIndex("MIDCPNIFTY", "NIFTY MID SELECT"),
  nseIndex("NIFTY IT", "Nifty IT"),
  nseIndex("NIFTY PVT BANK", "Nifty Pvt Bank"),
  { segment: "NSE_FO", instrument_type: "FUT", name: "NIFTY", underlying_symbol: "NIFTY", underlying_type: "INDEX", underlying_key: "NSE_INDEX|Nifty 50", instrument_key: "NSE_FO|2", expiry: Date.parse("2026-11-26T10:00:00Z"), lot_size: 75 },
  // forty stocks whose names all contain "testco": a search for it has more than one page of matches
  ...Array.from({ length: 40 }, (_, i) => ({ segment: "NSE_EQ", instrument_type: "EQ", trading_symbol: `TESTCO${String(i).padStart(2, "0")}`, name: `TESTCO NUMBER ${i} LTD`, instrument_key: `NSE_EQ|INE9${String(i).padStart(8, "0")}`, isin: `INE9${String(i).padStart(8, "0")}` })),
];
const bse = [
  { segment: "BSE_INDEX", instrument_type: "INDEX", trading_symbol: "SENSEX", name: "SENSEX", instrument_key: "BSE_INDEX|SENSEX" },
  { segment: "BSE_INDEX", instrument_type: "INDEX", trading_symbol: "BANKEX", name: "BSE BANKEX", instrument_key: "BSE_INDEX|BANKEX" },
  { segment: "BSE_EQ", instrument_type: "A", trading_symbol: "BSEONLYCO", name: "BSE ONLY CO LTD", instrument_key: "BSE_EQ|INE777A01011", isin: "INE777A01011" },
];
const nseGz = gzipSync(Buffer.from(JSON.stringify(nse)));
const bseGz = gzipSync(Buffer.from(JSON.stringify(bse)));

const realFetch = globalThis.fetch;
const realToken = process.env.UPSTOX_ANALYTICS_TOKEN;
let urls: string[] = [];
const ltp: Record<string, { last_price: number; cp: number; volume: number }> = {
  "NSE_INDEX|Nifty IT": { last_price: 38210.5, cp: 38000, volume: 0 },
  "BSE_INDEX|BANKEX": { last_price: 62000, cp: 61800, volume: 0 },
};
const candleRow = (iso: string, c: number) => [iso, c, c + 1, c - 1, c, 0, 0];
const feed = (async (input: string | URL | Request) => {
  const url = String(input);
  urls.push(url);
  if (url.includes("market-quote/ltp")) {
    const keys = decodeURIComponent(new URL(url).searchParams.get("instrument_key") ?? "").split(",");
    const data: Record<string, unknown> = {};
    for (const k of keys) if (ltp[k]) data[k.replace("|", ":")] = { ...ltp[k], instrument_token: k };
    return new Response(JSON.stringify({ status: "success", data }));
  }
  if (url.includes("historical-candle") || url.includes("intraday")) return new Response(JSON.stringify({ status: "success", data: { candles: [candleRow("2026-11-13T00:00:00+05:30", 38200), candleRow("2026-11-12T00:00:00+05:30", 38000)] } }));
  if (url.includes("/BSE.json.gz")) return new Response(bseGz);
  return new Response(nseGz); // the NSE instrument list
}) as typeof fetch;

beforeEach(() => {
  urls = [];
  process.env.UPSTOX_ANALYTICS_TOKEN = "test-token";
  globalThis.fetch = feed;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realToken === undefined) delete process.env.UPSTOX_ANALYTICS_TOKEN;
  else process.env.UPSTOX_ANALYTICS_TOKEN = realToken;
});

describe("search finds the indices people ask for by name", () => {
  it("SENSEX is found (and is first)", async () => {
    const r = await searchSymbols("SENSEX");
    assert.equal(r[0]?.symbol, "SENSEX");
    assert.equal(r[0].kind, "index");
  });
  it("'NIFTY NEXT 50' finds the index, above the ETF that holds it", async () => {
    const r = await searchSymbols("NIFTY NEXT 50");
    assert.equal(r[0].symbol, "IDX NIFTYNXT50");
    assert.ok(r.some((x) => x.symbol === "JUNIORBEES"), "the ETF is still there, after the index");
    assert.ok(r.findIndex((x) => x.symbol === "IDX NIFTYNXT50") < r.findIndex((x) => x.symbol === "JUNIORBEES"));
  });
  it("'MIDCAP SELECT' finds NIFTY MID SELECT (MIDCPNIFTY)", async () => {
    const r = await searchSymbols("MIDCAP SELECT");
    assert.equal(r[0].symbol, "IDX MIDCPNIFTY");
    assert.equal(r[0].name, "NIFTY MID SELECT");
    assert.equal(r[0].fno, false);
  });
  it("BANKEX is found, from the BSE list", async () => {
    const r = await searchSymbols("BANKEX");
    assert.equal(r[0].symbol, "IDX BSE BANKEX");
    assert.equal(r[0].kind, "index");
  });
  it("a search for the three together finds all three, one query each, and the lists were downloaded once each", async () => {
    for (const [q, id] of [["SENSEX", "SENSEX"], ["NIFTY NEXT 50", "IDX NIFTYNXT50"], ["MIDCAP SELECT", "IDX MIDCPNIFTY"]] as const) {
      assert.equal((await searchSymbols(q))[0]?.symbol, id, q);
    }
    assert.ok(urls.filter((u) => u.endsWith("NSE.json.gz")).length <= 1);
    assert.ok(urls.filter((u) => u.endsWith("BSE.json.gz")).length <= 1);
  });
  it("a BSE stock is not in the list: only the BSE indices are", async () => {
    assert.deepEqual(await searchSymbols("BSEONLY"), []);
  });
  it("an index ranks above an ETF with the same match quality", async () => {
    const r = await searchSymbols("nifty");
    const idx = r.findIndex((x) => x.symbol === "IDX NIFTY IT");
    const etf = r.findIndex((x) => x.symbol === "NIFTYBEES");
    assert.ok(idx >= 0 && etf >= 0 && idx < etf, `${r.map((x) => x.symbol).join(",")}`);
  });
  it("search still ranks an exact symbol first and F&O names ahead of the rest", async () => {
    assert.equal((await searchSymbols("RELIANCE"))[0].symbol, "RELIANCE");
    assert.equal((await searchSymbols("nifty"))[0].symbol, "NIFTY50");
  });
});

describe("a search shows 25 results, and 'show more' asks for up to 100", () => {
  it("25 to begin with, and says there are more", async () => {
    assert.equal(SEARCH_LIMIT, 25);
    const p = await searchPage("testco");
    assert.equal(p.results.length, 25);
    assert.equal(p.more, true);
  });
  it("up to 100 when asked, and then nothing is left", async () => {
    const p = await searchPage("testco", 100);
    assert.equal(p.results.length, 40);
    assert.equal(p.more, false);
  });
  it("the route gives 25 and `more`, then the whole 40 with limit=100, and keeps limit to 100", async () => {
    const first = await (await searchGET(new Request("http://localhost/api/watchlist-search?q=testco"))).json();
    assert.equal(first.results.length, 25);
    assert.equal(first.more, true);
    const all = await (await searchGET(new Request("http://localhost/api/watchlist-search?q=testco&limit=100"))).json();
    assert.equal(all.results.length, 40);
    assert.equal(all.more, false);
    const silly = await (await searchGET(new Request("http://localhost/api/watchlist-search?q=testco&limit=100000"))).json();
    assert.equal(silly.results.length, 40);
    const odd = await (await searchGET(new Request("http://localhost/api/watchlist-search?q=testco&limit=-5"))).json();
    assert.equal(odd.results.length, 25);
  });
});

describe("every index on the lists has a chart", () => {
  it("equityKey resolves an NSE index id through the index map", async () => {
    assert.equal(await equityKey("IDX NIFTY IT"), "NSE_INDEX|Nifty IT");
    assert.equal(await equityKey("IDX NIFTYNXT50"), "NSE_INDEX|Nifty Next 50");
    assert.equal(await equityKey("IDX MIDCPNIFTY"), "NSE_INDEX|NIFTY MID SELECT");
    assert.equal(await equityKey("IDX NIFTY PVT BANK"), "NSE_INDEX|Nifty Pvt Bank");
  });
  it("...every index row of the NSE list, whatever its name", async () => {
    const rows = nse.filter((r) => r.segment === "NSE_INDEX");
    for (const r of rows) {
      const id = r.trading_symbol === "NIFTY" ? "NIFTY50" : r.trading_symbol === "BANKNIFTY" ? "BANKNIFTY" : `IDX ${r.trading_symbol}`;
      assert.equal(await equityKey(id), r.instrument_key, id);
    }
  });
  it("...and the BSE ones: Sensex by its fixed key, Bankex from the BSE list", async () => {
    assert.equal(await equityKey("SENSEX"), "BSE_INDEX|SENSEX");
    assert.equal(await equityKey("IDX BSE BANKEX"), "BSE_INDEX|BANKEX");
  });
  it("an index that is not on the lists, a made-up id and crypto get no key", async () => {
    assert.equal(await equityKey("IDX NO SUCH INDEX"), null);
    assert.equal(await equityKey("IDX bad;id"), null);
    assert.equal(await equityKey("BTC"), null);
  });
  it("an equity still resolves, as before", async () => {
    assert.equal(await equityKey("RELIANCE"), "NSE_EQ|INE002A01018");
  });
  it("/api/candles serves an index id (with its space) as a chart", async () => {
    const res = await candlesGET(new Request(`http://localhost/api/candles?symbol=${encodeURIComponent("IDX NIFTY IT")}&interval=1D&range=1Y`));
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.source, "live");
    assert.ok(j.bars.length >= 2);
    assert.ok(urls.some((u) => u.includes(encodeURIComponent("NSE_INDEX|Nifty IT"))), "asked for the index's own key");
  });
  it("/api/quotes prices an index id, NSE or BSE, and calls an unlisted one unknown", async () => {
    const res = await quotesGET(new Request(`http://localhost/api/quotes?symbols=${encodeURIComponent("IDX NIFTY IT,IDX BSE BANKEX,IDX NOPE")}`));
    const j = await res.json();
    assert.equal(j.source, "live");
    assert.equal(j.quotes["IDX NIFTY IT"].state, "live");
    assert.equal(j.quotes["IDX NIFTY IT"].ltp, 38210.5);
    assert.equal(j.quotes["IDX BSE BANKEX"].ltp, 62000);
    assert.equal(j.quotes["IDX NOPE"].state, "unknown");
  });
  it("an index is chart-only: it can be opened, loaded on demand, and cannot be traded", () => {
    assert.equal(isChartIndex("IDX NIFTY IT"), true);
    assert.equal(isChartableId("IDX NIFTY IT"), true);
    assert.equal(isOnDemandId("IDX NIFTY IT"), true);
    assert.equal(isChartIndex("RELIANCE"), false);
    assert.equal(isChartIndex("NIFTY50"), false, "the app's own index is charted by the app");
  });
});

describe("a chart page asks for the quote of an index too", () => {
  it("the quote subscription of a page takes the indices that have a chart, not only equities", () => {
    const src = fs.readFileSync("components/useWatchSymbols.ts", "utf8");
    assert.ok(src.includes("ids.filter(isOnDemandId)"));
    assert.ok(!src.includes("ids.filter(isDynamicEquity)"));
  });
});

describe("BSE indices from the BSE list", () => {
  it("only indices are kept: Sensex keeps its id, the others are IDX BSE <symbol>, and no BSE stock is kept", () => {
    const m = bseIndices(bse as never);
    assert.deepEqual([...m.keys()].sort(), ["IDX BSE BANKEX", "SENSEX"]);
    assert.equal(m.get("IDX BSE BANKEX")?.key, "BSE_INDEX|BANKEX");
  });
});

describe("how a query is matched", () => {
  const c = (symbol: string, name: string, kind: Candidate["kind"] = "index"): Candidate => ({ symbol, name, kind, fno: false, hay: symbol.replace(/^IDX /, "") });
  it("a name word, a word of the name in the middle and an alias all match", () => {
    assert.ok(matchRank("next 50", c("IDX NIFTYNXT50", "Nifty Next 50")) >= 0);
    assert.ok(matchRank("bank", c("IDX NIFTY PVT BANK", "Nifty Pvt Bank")) >= 0);
    assert.ok(matchRank("private bank", c("IDX NIFTY PVT BANK", "Nifty Pvt Bank")) >= 0, "Pvt is read as private");
    assert.ok(matchRank("midcap select", c("IDX MIDCPNIFTY", "NIFTY MID SELECT")) >= 0);
    assert.ok(matchRank("fin nifty", c("IDX FINNIFTY", "Nifty Fin Service")) >= 0);
  });
  it("things that are not there do not match", () => {
    assert.equal(matchRank("smallcap", c("IDX NIFTY IT", "Nifty IT")), -1);
    assert.equal(matchRank("", c("IDX NIFTY IT", "Nifty IT")), -1);
  });
  it("the symbol beats the name, and the index beats the ETF when they match equally", () => {
    const ranked = rankMatches("nifty", [c("NIFTYBEES", "Nippon Nifty Bees", "etf"), c("IDX NIFTY IT", "Nifty IT"), c("RELNIFTYCO", "Rel Co", "equity")]);
    assert.equal(ranked[0].symbol, "IDX NIFTY IT");
    assert.ok(ranked.findIndex((x) => x.symbol === "IDX NIFTY IT") < ranked.findIndex((x) => x.symbol === "NIFTYBEES"));
  });
});
