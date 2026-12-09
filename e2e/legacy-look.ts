import type { Page } from "@playwright/test";
import { DEFAULT_PREFS, THEME_KEY, serialize } from "../lib/theme/prefs";

/**
 * Start a page with the look an older device has saved: light app, chart setting "not chosen" (the chart then has its own theme switch).
 * Light is the app's default again, but a new device gets the chart setting "Match app", so specs written against the chart's own switch (colours,
 * contrast, its theme) pin that older record with this, and keep testing what they were written to test; the defaults are tested in app-defaults.spec.ts. Call it before the first navigation. It writes only when nothing is
 * stored, so a choice made during the test survives a reload, as it would for a person.
 */
export async function legacyLook(page: Page): Promise<void> {
  const raw = serialize({ ...DEFAULT_PREFS, mode: "light", chart: null });
  await page.addInitScript(([k, v]) => { if (window.localStorage.getItem(k) === null) window.localStorage.setItem(k, v); }, [THEME_KEY, raw] as const);
}
