import type { Locator, Page, Response } from "@playwright/test";

/**
 * Wait until React has hydrated an element of a server-rendered page. A click on it before that is lost (the page is visible and the button
 * looks ready, but nothing is listening yet), which on a busy machine made tests that tap straight after the page loads fail now and then.
 * React puts its props on a DOM node as it hydrates it (a property whose name starts with __reactProps), so that is what is waited for.
 */
export async function hydrated(el: Locator, timeout = 30_000): Promise<void> {
  await el.waitFor({ state: "visible", timeout });
  await el.evaluate(
    (node) =>
      new Promise<void>((resolve) => {
        const check = () => (Object.keys(node).some((k) => k.startsWith("__reactProps")) ? resolve() : setTimeout(check, 50));
        check();
      })
  );
}

/**
 * `page.goto`, then wait until React has hydrated the page's root element. This is how every spec opens a page: a tap, a click or a typed value that
 * lands before hydration is lost (or, for a field, wiped when React hydrates it), which on a busy machine made specs fail now and then.
 *
 * `root` is the test id of the element to wait for; the app shell's `app-content` suits every /app page. React finishes a parent after its children, so
 * a root that has its props means the tree under it is wired too. For a page with no app shell (the landing page, the claim page) or a test that reads a
 * page before it hydrates on purpose, a raw `page.goto` is allowed with a `// raw goto: <reason>` comment on the line (lib/e2e-hygiene.test.ts).
 */
export async function gotoHydrated(page: Page, url: string, { root = "app-content", timeout }: { root?: string; timeout?: number } = {}): Promise<Response | null> {
  const response = await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.getByTestId(root).waitFor({ state: "visible", timeout });
  // the element is looked up afresh on every check: if React replaces the shell while it hydrates, a node held from before never gets its props
  await page.waitForFunction(
    (id) => {
      const el = document.querySelector(`[data-testid="${id}"]`);
      return !!el && Object.keys(el).some((k) => k.startsWith("__reactProps"));
    },
    root,
    { timeout: timeout ?? 30_000, polling: 50 }
  );
  return response; // for a test that looks at the status of the page request
}
