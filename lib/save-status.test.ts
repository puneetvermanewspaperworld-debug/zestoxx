import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createSaveTracker, SAVE_NOTICE_FAILED, SAVE_NOTICE_UNAVAILABLE } from "./save-status";

/** The "couldn't save" notice is drawn from this: shown once for a run of failed saves, gone when a save works. */
describe("the save tracker", () => {
  const visible = (t: ReturnType<typeof createSaveTracker>) => t.get().problem !== null && !t.get().dismissed;

  it("starts with nothing to show, and a good save changes nothing", () => {
    const t = createSaveTracker();
    let calls = 0;
    t.subscribe(() => calls++);
    assert.equal(visible(t), false);
    t.report("ok");
    assert.equal(visible(t), false);
    assert.equal(calls, 0, "nobody is told when nothing changed");
  });

  it("the first failed save shows the notice, and a run of failures tells the listeners once, not once per failure", () => {
    const t = createSaveTracker();
    let calls = 0;
    t.subscribe(() => calls++);
    t.report("failed");
    assert.equal(visible(t), true);
    assert.equal(t.get().problem, "failed");
    t.report("failed");
    t.report("failed");
    t.report("failed");
    assert.equal(calls, 1, "one streak, one notice");
    assert.equal(visible(t), true);
  });

  it("a later good save clears it, and a failure after that is a new streak that shows it again", () => {
    const t = createSaveTracker();
    let calls = 0;
    t.subscribe(() => calls++);
    t.report("failed");
    t.report("ok");
    assert.equal(visible(t), false);
    assert.deepEqual(t.get(), { problem: null, dismissed: false });
    t.report("failed");
    assert.equal(visible(t), true);
    assert.equal(calls, 3);
  });

  it("closing the notice keeps it closed for the rest of the streak, however many more saves fail, and only a good save resets that", () => {
    const t = createSaveTracker();
    t.report("failed");
    t.dismiss();
    assert.equal(visible(t), false);
    t.report("failed");
    t.report("failed");
    assert.equal(visible(t), false, "not asked again in the same streak");
    t.report("ok");
    t.report("failed");
    assert.equal(visible(t), true, "a new streak");
  });

  it("closing it when there is nothing to show does nothing (a later failure still shows)", () => {
    const t = createSaveTracker();
    t.dismiss();
    t.report("failed");
    assert.equal(visible(t), true);
  });

  it("'unavailable' (this deployment cannot save at all) is not softened back to 'failed' by the next failed save", () => {
    const t = createSaveTracker();
    t.report("failed");
    t.report("unavailable");
    assert.equal(t.get().problem, "unavailable");
    t.report("failed");
    assert.equal(t.get().problem, "unavailable");
  });

  it("unsubscribing stops the calls", () => {
    const t = createSaveTracker();
    let calls = 0;
    const off = t.subscribe(() => calls++);
    off();
    t.report("failed");
    assert.equal(calls, 0);
  });

  it("'Try again' runs the registered save and answers whether it worked; with none registered it answers false", async () => {
    const t = createSaveTracker();
    assert.equal(await t.retry(), false);
    let n = 0;
    t.setRetry(async () => ++n > 1);
    assert.equal(await t.retry(), false);
    assert.equal(await t.retry(), true);
    t.setRetry(null);
    assert.equal(await t.retry(), false);
  });

  it("the words are plain: no blame, no error text, no status code", () => {
    for (const text of [SAVE_NOTICE_FAILED, SAVE_NOTICE_UNAVAILABLE]) {
      assert.ok(text.length < 100);
      assert.ok(!/error|exception|failed|fault|\b[45]\d\d\b|prisma|database|server/i.test(text), text);
    }
    assert.equal(SAVE_NOTICE_FAILED, "Couldn't save your changes. They may be lost if you refresh.");
  });
});
