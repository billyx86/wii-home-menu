import { expect, test } from "playwright/test";

/**
 * E2E coverage for the post-hydration menu-state restore contract (#40).
 *
 * PR #39 (#38) deferred reading `wii.menu` from render into a mount effect so
 * SSR markup and the client's first hydration pass always emit identical
 * defaults (`page: 0`, `focusIndex: 0`, `open: null`). The jump to the saved
 * page/slot then happens while the stage (`div.min-h-dvh`) is still hidden at
 * `opacity-0` (`booted === false`), preventing a visible flash.
 *
 * This spec pins that timing contract deterministically: before navigation it
 * seeds `localStorage` and stubs `window.setTimeout` (leaving `setInterval`
 * untouched) so `WiiMenu`'s 400 ms boot timer never flips the stage to
 * `opacity-100`. Polling in a single DOM snapshot then verifies the restored
 * slot (`p2-6`, page 1 slot 5) is highlighted and focused while the stage
 * still carries `opacity-0`, and that a persisted open channel stays deferred
 * until the boot timer actually fires.
 *
 * i18n convention (#18): every selector targets a `data-testid` or structural
 * attribute (`data-channel-id`, `data-focused`) — never translatable UI copy.
 *
 * The dev server is managed by `webServer` in playwright.config.ts.
 *
 * See README.md — Hydration-safe menu restore contract
 */

const TILE = '[data-testid="wii-tile"]';
const FOCUSED_TILE = `${TILE}[data-focused="true"]`;
const STAGE = "div.min-h-dvh";
const MODAL = '[data-testid="channel-modal"]';
const MENU_STORAGE_KEY = "wii.menu";

/** Page 1, slot 5 -> channel id "p2-6" (see src/components/wii/channels.ts). */
const RESTORED_PAGE = 1;
const RESTORED_FOCUS_INDEX = 5;
const RESTORED_CHANNEL_ID = "p2-6";

interface SeedMenuState {
  page: number;
  focusIndex: number;
  open: { mode: "modal" | "screen"; channelId: string } | null;
}

interface FrozenTimerEntry {
  id: number;
  fn: TimerHandler;
  args: unknown[];
  cleared: boolean;
}

/**
 * Seed `wii.menu` before the document loads and freeze `window.setTimeout` so
 * `WiiMenu`'s 400 ms boot timer never transitions the stage to `opacity-100`
 * on its own. `setInterval` (used by `WiiClock`) is intentionally untouched.
 */
async function seedPersistedMenuAndFreezeBoot(
  page: import("playwright").Page,
  state: SeedMenuState,
) {
  await page.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value);

      const captured: FrozenTimerEntry[] = [];
      let nextId = 1;
      const origClearTimeout = window.clearTimeout.bind(window);

      window.setTimeout = ((fn: TimerHandler, _delay?: number, ...args: unknown[]) => {
        const id = nextId++;
        captured.push({ id, fn, args, cleared: false });
        return id;
      }) as typeof window.setTimeout;

      window.clearTimeout = ((id?: number) => {
        const entry = captured.find((t) => t.id === id);
        if (entry) {
          entry.cleared = true;
          return;
        }
        origClearTimeout(id);
      }) as typeof window.clearTimeout;

      (window as unknown as { __flushFrozenTimeouts?: () => number }).__flushFrozenTimeouts =
        () => {
          let fired = 0;
          for (const entry of captured.splice(0)) {
            if (entry.cleared) continue;
            if (typeof entry.fn === "function") {
              entry.fn(...entry.args);
              fired++;
            }
          }
          return fired;
        };
    },
    { key: MENU_STORAGE_KEY, value: JSON.stringify(state) },
  );
}

/**
 * Navigate to `/` and poll a single DOM snapshot until the post-hydration
 * restore commits the expected focused channel while the stage is still
 * hidden (`opacity-0`, never `opacity-100`).
 */
async function gotoMenuWhileBootFrozen(page: import("playwright").Page, expectedChannelId: string) {
  await page.goto("/");

  await expect
    .poll(async () => {
      return page.evaluate(
        ({ focusedSelector, stageSelector }) => {
          const tile = document.querySelector(focusedSelector);
          const stage = document.querySelector(stageSelector);
          if (!tile || !stage) return null;
          return {
            channelId: tile.getAttribute("data-channel-id"),
            isDomFocused: document.activeElement === tile,
            hasOpacity0: stage.classList.contains("opacity-0"),
            hasOpacity100: stage.classList.contains("opacity-100"),
          };
        },
        { focusedSelector: FOCUSED_TILE, stageSelector: STAGE },
      );
    })
    .toEqual({
      channelId: expectedChannelId,
      isDomFocused: true,
      hasOpacity0: true,
      hasOpacity100: false,
    });
}

test.describe("post-hydration menu restore while stage is opacity-0 (#40)", () => {
  test("restores persisted page and focus before boot fade-in while stage stays opacity-0", async ({
    page,
  }) => {
    await seedPersistedMenuAndFreezeBoot(page, {
      page: RESTORED_PAGE,
      focusIndex: RESTORED_FOCUS_INDEX,
      open: null,
    });

    await gotoMenuWhileBootFrozen(page, RESTORED_CHANNEL_ID);

    const focused = page.locator(FOCUSED_TILE);
    await expect(focused).toHaveCount(1);
    await expect(focused).toHaveAttribute("data-channel-id", RESTORED_CHANNEL_ID);
    await expect(focused).toBeFocused();

    const stage = page.locator(STAGE);
    await expect(stage).toHaveClass(/\bopacity-0\b/);
    await expect(stage).not.toHaveClass(/\bopacity-100\b/);

    // Verify the initial SSR-default mount pass did not clobber saved storage.
    const stored = await page.evaluate((key) => window.localStorage.getItem(key), MENU_STORAGE_KEY);
    expect(stored).toContain(`"page":${RESTORED_PAGE}`);
    expect(stored).toContain(`"focusIndex":${RESTORED_FOCUS_INDEX}`);
  });

  test("defers re-opening a persisted channel until after the boot timer fires", async ({
    page,
  }) => {
    await seedPersistedMenuAndFreezeBoot(page, {
      page: RESTORED_PAGE,
      focusIndex: RESTORED_FOCUS_INDEX,
      open: { mode: "modal", channelId: RESTORED_CHANNEL_ID },
    });

    await gotoMenuWhileBootFrozen(page, RESTORED_CHANNEL_ID);

    // Page/focus restored off-screen, while the open modal waits for `booted === true`.
    await expect(page.locator(MODAL)).toHaveCount(0);
    await expect(page.locator(STAGE)).toHaveClass(/\bopacity-0\b/);
    await expect(page.locator(STAGE)).not.toHaveClass(/\bopacity-100\b/);

    // Releasing the frozen 400 ms boot timer reveals the stage and triggers deferred re-open.
    const fired = await page.evaluate(
      () =>
        (window as unknown as { __flushFrozenTimeouts?: () => number }).__flushFrozenTimeouts?.() ??
        0,
    );
    expect(fired).toBeGreaterThanOrEqual(1);

    await expect(page.locator(STAGE)).toHaveClass(/\bopacity-100\b/);
    await expect(page.locator(STAGE)).not.toHaveClass(/\bopacity-0\b/);
    await expect(page.locator(MODAL)).toBeVisible();
  });
});
