import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/** pollWhileVisible is for what only a screen shows. The code that fills orders, fires alerts and runs SIPs must never be paused by it. */
const read = (f: string) => readFileSync(f, "utf8");

test("the checks of stop-loss, target, GTT, price alerts and SIPs, and the price feeds they read, do not use pollWhileVisible", () => {
  for (const f of ["lib/stops.ts", "lib/gtt.ts", "lib/alerts/evaluate.ts", "lib/alerts/store.ts", "components/alerts/AlertsEngine.tsx", "components/alerts/useCandleAlerts.ts", "lib/useWatchlist.ts", "lib/quote-poll.ts"]) {
    assert.ok(!read(f).includes("pollWhileVisible"), `${f} must not use pollWhileVisible`);
  }
});

test("in the provider it is used once: for the marks of held options (nothing fills, cancels or alerts on an option contract)", () => {
  const src = read("components/ZestoxxProvider.tsx");
  const uses = src.split("pollWhileVisible(").length - 1;
  assert.equal(uses, 1);
  const at = src.indexOf("pollWhileVisible(");
  assert.match(src.slice(Math.max(0, at - 400), at), /marks of held options/);
});
