import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { pollWhileVisible, type PollPage } from "./visible-poll";

function fakePage() {
  const listeners = new Set<() => void>();
  const page: PollPage & { show(state: "hidden" | "visible"): void; listening(): number } = {
    visibilityState: "visible",
    addEventListener: (_t, l) => void listeners.add(l),
    removeEventListener: (_t, l) => void listeners.delete(l),
    show(state) {
      page.visibilityState = state;
      listeners.forEach((l) => l());
    },
    listening: () => listeners.size,
  };
  return page;
}

test("a visible tab is asked every interval", () => {
  mock.timers.enable({ apis: ["setInterval", "Date"] });
  try {
    const page = fakePage();
    let asked = 0;
    const stop = pollWhileVisible(() => void asked++, 5_000, page);
    mock.timers.tick(5_000);
    mock.timers.tick(5_000);
    assert.equal(asked, 2);
    stop();
  } finally {
    mock.timers.reset();
  }
});

test("nothing is asked while the tab is hidden, and it is asked at once when the tab is shown again, then every interval", () => {
  mock.timers.enable({ apis: ["setInterval", "Date"] });
  try {
    const page = fakePage();
    let asked = 0;
    const stop = pollWhileVisible(() => void asked++, 5_000, page);
    mock.timers.tick(5_000);
    assert.equal(asked, 1);
    page.show("hidden");
    mock.timers.tick(120_000); // two minutes in the background
    assert.equal(asked, 1, "no request while hidden");
    page.show("visible"); // the clock is not moved: it is not the next tick that asks
    assert.equal(asked, 2, "asked the moment the tab is back");
    mock.timers.tick(5_000);
    assert.equal(asked, 3, "and then at its own pace");
    stop();
  } finally {
    mock.timers.reset();
  }
});

test("a tab that flickers hidden and visible within 2 s of the last ask is not asked again", () => {
  mock.timers.enable({ apis: ["setInterval", "Date"] });
  try {
    const page = fakePage();
    let asked = 0;
    const stop = pollWhileVisible(() => void asked++, 5_000, page);
    mock.timers.tick(5_000);
    mock.timers.tick(1_000);
    page.show("hidden");
    page.show("visible");
    assert.equal(asked, 1);
    stop();
  } finally {
    mock.timers.reset();
  }
});

test("stopping removes the timer and the listener", () => {
  mock.timers.enable({ apis: ["setInterval", "Date"] });
  try {
    const page = fakePage();
    let asked = 0;
    const stop = pollWhileVisible(() => void asked++, 5_000, page);
    assert.equal(page.listening(), 1);
    stop();
    assert.equal(page.listening(), 0);
    mock.timers.tick(60_000);
    assert.equal(asked, 0);
  } finally {
    mock.timers.reset();
  }
});
