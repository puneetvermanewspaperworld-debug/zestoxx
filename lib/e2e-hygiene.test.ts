import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/**
 * A normal test run must not change a tracked file. The e2e specs may save screenshots and other output, but only under test-results/ (git-ignored),
 * never into docs/ or anywhere else the repository tracks. The reference copies kept in docs/ are updated by hand, on purpose.
 */
const E2E = "e2e";
const specs = fs.readdirSync(E2E).filter((f) => f.endsWith(".ts"));

describe("e2e specs write only into test-results/", () => {
  it("the output folder is ignored by git", () => {
    assert.match(fs.readFileSync(".gitignore", "utf8"), /^\/test-results\/$/m);
  });
  it("no spec saves a screenshot, file or folder outside test-results/", () => {
    const bad: string[] = [];
    for (const f of specs) {
      const src = fs.readFileSync(path.join(E2E, f), "utf8");
      // every literal or template path handed to screenshot / writeFile / mkdir; a path built from the SHOTS constant is checked below
      for (const m of src.matchAll(/(?:path:|writeFileSync\(|writeFile\(|mkdirSync\(|copyFileSync\()\s*[`"']([^`"']+)[`"']/g)) {
        const p = m[1];
        if (!p.startsWith("test-results/") && !p.startsWith("${SHOTS}") && !p.startsWith("${")) bad.push(`${f}: ${p}`);
      }
      const shots = src.match(/const SHOTS = "([^"]+)"/);
      if (shots && !shots[1].startsWith("test-results/")) bad.push(`${f}: SHOTS = ${shots[1]}`);
    }
    assert.deepEqual(bad, [], "these specs write into tracked folders");
  });
  it("the specs that write documentation screenshots keep them under test-results/", () => {
    const src = fs.readFileSync(path.join(E2E, "chart-phone.spec.ts"), "utf8");
    assert.match(src, /const SHOTS = "test-results\//);
    assert.ok(!/["'`]docs\//.test(src), "chart-phone.spec.ts must not name docs/");
  });
});
