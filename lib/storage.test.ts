import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { KEEPALIVE_MAX_BYTES, storage } from "./storage";
import { saveStatus } from "./save-status";

/** The save of the portfolio must reach the server however big the account is: see KEEPALIVE_MAX_BYTES. */
describe("storage.set", () => {
  const g = globalThis as unknown as { window?: unknown; fetch: typeof fetch };
  const real = { window: g.window, fetch: g.fetch };
  let sent: { url: string; init: RequestInit }[] = [];
  beforeEach(() => {
    sent = [];
    g.window = {};
    g.fetch = (async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return new Response("{}");
    }) as typeof fetch;
  });
  afterEach(() => {
    g.window = real.window;
    g.fetch = real.fetch;
  });

  it("a small account is sent with keepalive, so a save made as the page closes still finishes", async () => {
    await storage.set("zestoxx:portfolio", JSON.stringify({ orderLog: [] }));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].init.method, "PUT");
    assert.equal(sent[0].init.keepalive, true);
  });

  it("an account over the limit is sent without it, because the browser would refuse it and the save would be lost", async () => {
    const big = "x".repeat(KEEPALIVE_MAX_BYTES + 1);
    await storage.set("zestoxx:portfolio", big);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].init.keepalive, false);
    assert.equal(sent[0].init.body, big);
  });

  it("the size is in bytes, not characters: a note in another script counts for more", async () => {
    await storage.set("zestoxx:portfolio", "é".repeat(KEEPALIVE_MAX_BYTES / 2 + 1)); // 2 bytes each
    assert.equal(sent[0].init.keepalive, false);
    await storage.set("zestoxx:portfolio", "é".repeat(KEEPALIVE_MAX_BYTES / 2));
    assert.equal(sent[1].init.keepalive, true);
  });

  it("a full account of 500 orders is over the limit, so this matters", () => {
    const entry = JSON.stringify({ id: 1733480000000.123456, symbol: "RELIANCE", side: "buy", qty: 10, price: 1341.6, mode: "market", time: "10:00:11 AM", orderType: "MARKET", status: "filled", date: "2026-11-02" });
    assert.ok(Buffer.byteLength(entry) * 500 > KEEPALIVE_MAX_BYTES);
  });

  it("any other key is ignored", async () => {
    await storage.set("something-else", "x");
    assert.equal(sent.length, 0);
    assert.equal(saveStatus.get().problem, null);
  });
});

/** A save that does not go through is told to saveStatus (the notice at the top of the page), once per streak; the app itself carries on. */
describe("storage.set tells the not-saved notice how the save went", () => {
  const g = globalThis as unknown as { window?: unknown; fetch: typeof fetch };
  const real = { window: g.window, fetch: g.fetch };
  const answer = (init: ResponseInit | "network") => {
    g.fetch = (async () => {
      if (init === "network") throw new TypeError("Failed to fetch");
      return new Response("{}", init);
    }) as typeof fetch;
  };
  let told = 0;
  let off = () => {};
  beforeEach(() => {
    g.window = {};
    saveStatus.report("ok");
    told = 0;
    off = saveStatus.subscribe(() => told++);
  });
  afterEach(() => {
    off();
    saveStatus.report("ok");
    g.window = real.window;
    g.fetch = real.fetch;
  });

  it("a good save answers true and shows nothing", async () => {
    answer({ status: 200 });
    assert.equal(await storage.set("zestoxx:portfolio", "{}"), true);
    assert.equal(saveStatus.get().problem, null);
  });

  it("a server error and a lost connection both show the notice, and neither throws", async () => {
    answer({ status: 500 });
    assert.equal(await storage.set("zestoxx:portfolio", "{}"), false);
    assert.equal(saveStatus.get().problem, "failed");
    saveStatus.report("ok");
    answer("network");
    assert.equal(await storage.set("zestoxx:portfolio", "{}"), false);
    assert.equal(saveStatus.get().problem, "failed");
  });

  it("failing again and again is one notice; a later good save clears it", async () => {
    answer({ status: 500 });
    for (let i = 0; i < 5; i++) await storage.set("zestoxx:portfolio", "{}");
    assert.equal(told, 1);
    answer({ status: 200 });
    assert.equal(await storage.set("zestoxx:portfolio", "{}"), true);
    assert.equal(saveStatus.get().problem, null);
    assert.equal(told, 2);
  });

  it("a deployment that cannot save at all (the unavailable header on a 503) is told apart from a failure worth trying again", async () => {
    answer({ status: 503, headers: { "x-guest-storage": "unavailable" } });
    await storage.set("zestoxx:portfolio", "{}");
    assert.equal(saveStatus.get().problem, "unavailable");
  });

  it("a rate limit or a body that is too large is a failure as well, not silence", async () => {
    for (const status of [413, 429, 400]) {
      saveStatus.report("ok");
      answer({ status });
      await storage.set("zestoxx:portfolio", "{}");
      assert.equal(saveStatus.get().problem, "failed", String(status));
    }
  });

  it("reading the account (storage.get) never raises the notice, whatever it answers", async () => {
    answer({ status: 500 });
    assert.deepEqual(await storage.get("zestoxx:portfolio"), { value: null });
    answer("network");
    assert.deepEqual(await storage.get("zestoxx:portfolio"), { value: null });
    assert.equal(saveStatus.get().problem, null);
  });
});
