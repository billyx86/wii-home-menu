import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useI18n } from "../../lib/i18n";
import { MENU_STORAGE_KEY } from "./menuState";

/**
 * Unit coverage for WiiMenu SSR / first-render hydration stability (#38).
 *
 * Mirrors Clock.test.ts (#35): server rendering has no `window` and emits
 * DEFAULT_MENU_STATE (Page 1 of 3, slot 0 focused, no open channel). The
 * client's initial hydration pass runs in a fresh module graph while
 * `window.localStorage` is available and may already hold persisted
 * page/focus/open state (#10). Both passes must emit identical markup so
 * React hydrates cleanly, with persisted state applied in a post-hydration
 * mount effect.
 *
 * See README.md — Hydration-safe menu restore contract
 */
function stubWindowWithMenuStorage(serialized: string | null): void {
  const storage = {
    getItem: (key: string) => (key === MENU_STORAGE_KEY ? serialized : null),
    setItem: () => undefined,
  };
  vi.stubGlobal("window", { localStorage: storage });
}

async function renderFreshWiiMenu(): Promise<string> {
  vi.resetModules();
  const { WiiMenu } = await import("./WiiMenu");
  return renderToString(createElement(WiiMenu));
}

describe("WiiMenu SSR / first-render hydration stability (#38)", () => {
  beforeEach(() => {
    useI18n.getState().setLocale("en");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    useI18n.getState().setLocale("en");
  });

  it("matches SSR markup on initial client render even when persisted page/focus differ", async () => {
    // 1. SSR pass: no `window` in Vitest's node environment.
    const ssrHtml = await renderFreshWiiMenu();

    // 2. Client initial hydration pass: fresh module with persisted state in localStorage.
    stubWindowWithMenuStorage(
      JSON.stringify({
        page: 1,
        focusIndex: 5,
        open: { mode: "modal", channelId: "mii" },
      }),
    );
    const clientFirstRenderHtml = await renderFreshWiiMenu();

    expect(clientFirstRenderHtml).toBe(ssrHtml);
    expect(clientFirstRenderHtml).toContain("Page 1 of 3");
    expect(clientFirstRenderHtml).not.toContain("Page 2 of 3");
    // Slot 0 ("disc") is the sole focused/selected tab stop before mount restore.
    expect(clientFirstRenderHtml).toMatch(
      /data-channel-id="disc"[^>]*data-focused="true"|data-focused="true"[^>]*data-channel-id="disc"/,
    );
    expect(clientFirstRenderHtml).not.toContain('data-testid="channel-modal"');
    expect(clientFirstRenderHtml).not.toContain('data-testid="channel-screen-exit"');
  });

  it("matches SSR markup when persisted state has a running channel on page 3", async () => {
    const ssrHtml = await renderFreshWiiMenu();

    stubWindowWithMenuStorage(
      JSON.stringify({
        page: 2,
        focusIndex: 7,
        open: { mode: "screen", channelId: "shop" },
      }),
    );
    const clientFirstRenderHtml = await renderFreshWiiMenu();

    expect(clientFirstRenderHtml).toBe(ssrHtml);
    expect(clientFirstRenderHtml).toContain("Page 1 of 3");
    expect(clientFirstRenderHtml).not.toContain("Page 3 of 3");
  });
});
