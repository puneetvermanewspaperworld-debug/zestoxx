import type { Page } from "@playwright/test";
import { DEFAULT_PREFS, THEME_KEY, serialize } from "../lib/theme/prefs";

/**
 * Start a page with the look the app had before Dark became the default: light app, chart setting "not chosen".
 * Specs written against that look (colours, contrast, the chart's own theme switch) pin it with this, so they keep testing what they were
 * written to test; the new defaults are tested in app-defaults.spec.ts. Call it before the first navigation. It writes only when nothing is
 * stored, so a choice made during the test survives a reload, as it would for a person.
 */
export async function legacyLook(page: Page): Promise<void> {
  const raw = serialize({ ...DEFAULT_PREFS, mode: "light", chart: null });
  await page.addInitScript(([k, v]) => { if (window.localStorage.getItem(k) === null) window.localStorage.setItem(k, v); }, [THEME_KEY, raw] as const);
}
