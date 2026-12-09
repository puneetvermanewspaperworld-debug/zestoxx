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

/**
 * A page is opened in a spec with `gotoHydrated` (e2e/hydrate.ts), which waits for React to hydrate the page: a click, a tap or a typed value that lands
 * before that is lost, which made specs fail now and then on a busy machine. A raw `.goto(` is allowed only on a line that says why, with `// raw goto: <reason>`
 * (a page with no app shell, or a test that reads a page before it hydrates on purpose).
 */
describe("e2e specs open pages with gotoHydrated", () => {
  const rawGotos = (src: string): { line: number; text: string }[] =>
    src
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((text, i) => ({ line: i + 1, text }))
      .filter(({ text }) => /\b\w+\.goto\(/.test(text) && !/^\s*(\/\/|\*)/.test(text) && !text.includes("// raw goto:"));

  it("no spec or helper calls .goto( directly without saying why", () => {
    const bad: string[] = [];
    for (const f of specs.filter((x) => x !== "hydrate.ts")) {
      for (const g of rawGotos(fs.readFileSync(path.join(E2E, f), "utf8"))) bad.push(`${f}:${g.line}  ${g.text.trim()}`);
    }
    assert.deepEqual(bad, [], "use gotoHydrated(page, url) from ./hydrate, or add `// raw goto: <reason>` on the line");
  });

  it("the check itself: a raw page.goto( is caught, a gotoHydrated call, a comment and a marked line are not", () => {
    assert.equal(rawGotos('await page.goto("/app/x", { waitUntil: "domcontentloaded" });').length, 1);
    assert.equal(rawGotos("await withHistory.goto(`/app/trade/${s}`);").length, 1);
    assert.equal(rawGotos('await gotoHydrated(page, "/app/x");').length, 0);
    assert.equal(rawGotos('  // page.goto("/app/x") would be lost before hydration').length, 0);
    assert.equal(rawGotos('await page.goto("/", { waitUntil: "domcontentloaded" }); // raw goto: the landing page has no app shell').length, 0);
  });

  it("gotoHydrated waits for the root to be hydrated before it returns", () => {
    const src = fs.readFileSync(path.join(E2E, "hydrate.ts"), "utf8");
    assert.match(src, /export async function gotoHydrated\(/);
    assert.match(src, /await page\.goto\([^)]*\);\s*await page\.getByTestId\(root\)\.waitFor\(\{ state: "visible"[\s\S]*__reactProps/);
  });
});
