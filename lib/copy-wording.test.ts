import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/**
 * What the landing page, README and .env.example say about prices. Prices are real (Upstox for NSE, CoinGecko for crypto) and may be delayed; orders are
 * paper trades; nothing is generated for a stock, index or crypto price. Only an option chain that Upstox cannot supply is a labelled example.
 */
const read = (f: string) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const flat = (s: string) => s.replace(/\s+/g, " ");

describe("landing page wording", () => {
  const landing = flat(read("components/Landing.tsx"));
  it("no longer says that prices are simulated, or that only BTC, ETH and SOL are live", () => {
    assert.doesNotMatch(landing, /All prices simulated/);
    assert.doesNotMatch(landing, /only BTC, ETH and SOL/);
    assert.doesNotMatch(landing, /Simulated prices are illustrative/);
    assert.doesNotMatch(landing, /paper-trading simulation/);
    assert.doesNotMatch(landing, /Zestoxx is a simulation/);
  });
  it("says where the prices come from, that they may be delayed, and that orders are paper trades", () => {
    assert.match(landing, /Prices come from Upstox \(NSE\) and CoinGecko \(crypto\) and may be delayed\. Orders are paper trades\./);
    assert.match(landing, /NSE symbols come from Upstox and prices for crypto from CoinGecko; they may be delayed or unavailable/);
  });
  it("says that an unavailable price shows '--' and that only an option chain Upstox cannot supply is labelled Simulated", () => {
    assert.match(landing, /where a price is not available the app shows &quot;--&quot;/);
    assert.match(landing, /Option chains that Upstox cannot supply are shown as examples and labelled &quot;Simulated&quot;/);
  });
});

describe("README and .env.example wording", () => {
  const readme = read("README.md");
  const env = read(".env.example");
  it("do not say that stocks or indices run on a simulation without a token", () => {
    for (const [name, text] of [["README.md", readme], [".env.example", env]] as const) {
      assert.doesNotMatch(text, /equities on the simulation/, name);
      assert.doesNotMatch(text, /stay on the (seeded )?simulation/, name);
      assert.doesNotMatch(text, /symbols stay simulated/, name);
      assert.doesNotMatch(text, /seeded random walk/, name);
      assert.doesNotMatch(text, /from \*\*Simulated\*\* to \*\*Live data\*\*/, name);
    }
  });
  it("say what really happens without a token: no price or chart ('--'), and a labelled example option chain", () => {
    assert.match(env, /Without it NSE prices and charts are unavailable \(shown as "--"\) and option chains show a labelled simulated\n# example/);
    assert.match(readme, /stock and index symbols have no price or chart \(shown as `--`\)/);
    assert.match(readme, /those symbols show `--` \(no price, no chart\)/);
  });
  it("describe the guest account, not a shared demo user", () => {
    assert.doesNotMatch(readme, /one shared demo user/);
    assert.match(readme, /each browser gets its own guest account/);
  });
});
