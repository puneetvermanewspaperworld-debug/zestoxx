import { test, expect } from "@playwright/test";
import { account, openApp, phone } from "./action-helpers";

/** Installing: the manifest and its icons are served, the page points at them, and Chrome finds nothing in the way of "Add to Home screen". */
test.use(phone(390, 844));

test("the manifest is served as a manifest, starts on the Watchlist and names icons that load", async ({ request, baseURL }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toMatch(/manifest\+json|application\/json/);
  const m = await res.json();
  expect(m).toMatchObject({ name: "Zestoxx", display: "standalone", start_url: "/app/watchlist", scope: "/" });
  for (const icon of m.icons as { src: string; type: string }[]) {
    const r = await request.get(new URL(icon.src, baseURL).toString());
    expect(r.status(), icon.src).toBe(200);
    expect(r.headers()["content-type"], icon.src).toBe(icon.type);
  }
  const apple = await request.get("/apple-icon.png");
  expect(apple.status()).toBe(200);
  expect((await request.get("/favicon.ico")).status()).toBe(200);
});

test("the page links the manifest, the iPhone icon and a theme colour", async ({ page }) => {
  await openApp(page, "/app/watchlist", account());
  await expect(page.locator('head link[rel="manifest"]')).toHaveAttribute("href", /manifest\.webmanifest/);
  await expect(page.locator('head link[rel="apple-touch-icon"]')).toHaveCount(1);
  await expect(page.locator('head meta[name="theme-color"]')).toHaveAttribute("content", "#FFF8F2"); // the light page's (warm white): what a device with nothing saved gets
  await expect(page.locator('head meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "Zestoxx");
});

test("Chrome's installability check finds nothing in the way, without a service worker", async ({ page }) => {
  await openApp(page, "/app/watchlist", account());
  expect(await page.evaluate(() => navigator.serviceWorker?.controller ?? null)).toBeNull();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.enable");
  const { installabilityErrors } = (await cdp.send("Page.getInstallabilityErrors")) as { installabilityErrors: { errorId: string }[] };
  // (a test browser runs as an incognito profile, where Chrome never offers to install: that is the one thing it may still report)
  expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== "in-incognito")).toEqual([]);
  const { url } = (await cdp.send("Page.getAppManifest")) as { url: string };
  expect(url).toMatch(/manifest\.webmanifest$/);
});
