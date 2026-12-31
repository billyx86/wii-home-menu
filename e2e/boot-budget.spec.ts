import { expect, test } from "playwright/test";

/**
 * E2E coverage for the WiiMenu boot fade-in budget (#43).
 *
 * `WiiMenu` renders the stage (`div.min-h-dvh`) hidden at `opacity-0`
 * (`booted === false`) so post-hydration menu-state restore commits off-screen
 * with no flash, then flips the stage to `opacity-100` after a 400 ms boot
 * timer paired with a 500 ms CSS opacity transition (see
 * `src/components/wii/WiiMenu.tsx`).
 *
 * This spec pins the live boot-visibility contract from a clean page state
 * (`localStorage` cleared via `addInitScript`): right after navigation the
 * stage must still be hidden (`opacity-0`), and it must flip to `opacity-100`
 * within a documented budget of 5000 ms.
 *
 * Budget policy: 5000 ms is an intentionally generous dev-server-suite budget.
 * It acts as a gross-regression guard (broken boot timer, stalled hydration,
 * or a stage stuck at `opacity-0`), NOT a flaky micro-performance gate.
 *
 * See README.md — "### Hydration-safe menu restore" contract.
 *
 * The dev server is managed by `webServer` in playwright.config.ts.
 */

const STAGE = "div.min-h-dvh";
const STAGE_VISIBLE = "div.min-h-dvh.opacity-100";

test.describe("boot fade-in budget (#43)", () => {
  test("starts hidden at opacity-0 and flips to opacity-100 within 5000 ms", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
    });

    const start = Date.now();
    await page.goto("/", { waitUntil: "domcontentloaded" });

    // Right after navigation, the stage must still be hidden before the 400 ms boot timer fires.
    const stage = page.locator(STAGE);
    await expect(stage).toHaveClass(/\bopacity-0\b/);
    await expect(stage).not.toHaveClass(/\bopacity-100\b/);

    await page.waitForSelector(STAGE_VISIBLE, { timeout: 5000 });
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(5000);
    await expect(stage).toHaveClass(/\bopacity-100\b/);
    await expect(stage).not.toHaveClass(/\bopacity-0\b/);
  });
});
