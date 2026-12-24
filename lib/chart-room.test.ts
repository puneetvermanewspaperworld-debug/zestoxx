import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, parseSettings } from "./chart/settings";

describe("the phone's drawing tools setting", () => {
  it("starts closed, so the chart has the whole width, and a saved choice (or none, or a bad one) is read back", () => {
    assert.equal(DEFAULT_SETTINGS.phoneTools, false);
    assert.equal(parseSettings(null).phoneTools, false);
    assert.equal(parseSettings({}).phoneTools, false);
    assert.equal(parseSettings({ phoneTools: true }).phoneTools, true);
    assert.equal(parseSettings({ phoneTools: "yes" }).phoneTools, false);
    const kept = parseSettings(JSON.parse(JSON.stringify(parseSettings({ phoneTools: true }))));
    assert.equal(kept.phoneTools, true);
  });
});
