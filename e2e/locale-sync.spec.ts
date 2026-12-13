import { expect, test } from "playwright/test";

/**
 * E2E coverage for cross-tab locale sync (#30, #36).
 *
 * When one tab writes `wii.locale` via the Settings language picker, a sibling
 * tab in the same browser context (same origin, shared localStorage) observes
 * the `storage` event via `subscribeLocale` (`src/lib/i18n/index.ts`) and
 * re-renders — updating both `<html lang>` and the UI — without reloading.
 *
 * i18n convention (carried over from wii-menu.spec.ts and settings-panel.spec.ts):
 * every selector targets a `data-testid` — never translatable UI copy — and
 * assertions verify the non-translatable contract (`<html lang>`, `wii.locale`,
 * and the locale `<select>` value).
 *
 * The dev server is managed by `webServer` in playwright.config.ts.
 */

const SETTINGS_OPEN = '[data-testid="settings-open"]';
const PANEL = '[data-testid="settings-panel"]';
const LOCALE_SELECT = '[data-testid="settings-locale-select"]';
const TILE = '[data-testid="wii-tile"]';
const FOCUSED_TILE = `${TILE}[data-focused="true"]`;

/**
 * Wait until the menu is fully ready (same contract as settings-panel.spec.ts):
 * a tile is highlighted AND holds DOM focus, proving the keydown listener
 * and focus-follow effect are attached.
 */
async function menuReady(page: import("playwright").Page) {
  const focused = page.locator(FOCUSED_TILE).first();
  await focused.waitFor();
  await expect(focused).toBeFocused();
}

async function gotoMenu(page: import("playwright").Page) {
  await page.goto("/");
  await menuReady(page);
}

test.describe("cross-tab locale sync (#30)", () => {
  test("switching locale in one tab updates a sibling tab without reload", async ({
    browser,
    baseURL,
  }) => {
    // Two pages in the SAME browser context emulate two tabs of the same origin
    // sharing localStorage (separate contexts are isolated and never fire `storage`).
    const context = await browser.newContext({ baseURL });
    try {
      const tabA = await context.newPage();
      await gotoMenu(tabA);

      const tabB = await context.newPage();
      await gotoMenu(tabB);

      // Both tabs start in the default English locale.
      await expect(tabA.locator("html")).toHaveAttribute("lang", "en");
      await expect(tabB.locator("html")).toHaveAttribute("lang", "en");

      // Tab A opens Settings and selects German, persisting `wii.locale`.
      await tabA.locator(SETTINGS_OPEN).click();
      await expect(tabA.locator(PANEL)).toBeVisible();
      await tabA.locator(LOCALE_SELECT).selectOption("de");

      const stored = await tabA.evaluate(() => localStorage.getItem("wii.locale"));
      expect(stored).toBe("de");
      await expect(tabA.locator("html")).toHaveAttribute("lang", "de");

      // Tab B observes the `storage` event and re-renders without reloading:
      // `document.documentElement.lang` follows and the re-opened select reports `de`.
      await expect
        .poll(() => tabB.evaluate(() => document.documentElement.lang), { timeout: 10_000 })
        .toBe("de");
      await expect(tabB.locator("html")).toHaveAttribute("lang", "de");

      await tabB.locator(SETTINGS_OPEN).click();
      await expect(tabB.locator(PANEL)).toBeVisible();
      await expect(tabB.locator(LOCALE_SELECT)).toHaveValue("de");
    } finally {
      await context.close();
    }
  });
});
