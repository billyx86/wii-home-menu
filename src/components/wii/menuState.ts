/**
 * Menu persistence (#10).
 *
 * Remembers where the user was across reloads: the current page, the focused
 * slot, and — if a channel was open — WHICH one and in which mode (info modal
 * vs. running channel screen). Closing the channel/screen records `open: null`,
 * so a reload lands the user exactly where they left off, but never resurrects
 * a channel they had already closed.
 *
 * Hydration-restore contract (#38, #40, #41):
 * - First render (SSR and the initial client hydration pass) starts from
 *   `DEFAULT_MENU_STATE` and never reads `localStorage` during render, keeping
 *   server and client markup identical.
 * - The post-hydration mount restore effect in `WiiMenu.tsx` reads
 *   `getSavedMenuState()` while the stage is still `opacity-0`
 *   (`booted === false`), so jumping to the saved page and focused slot happens
 *   off-screen with no flash.
 * - A `restored` flag in `WiiMenu.tsx` gates both the persistence write-through
 *   effect and the focus-follow effect until that restore commits, so the
 *   initial default mount cannot clobber saved storage or focus slot 0 (which
 *   would overwrite the restored slot via `onFocus`).
 * - Page and focus restore immediately while the stage is hidden; re-opening a
 *   persisted open channel (`open !== null`) is deferred until after the 400 ms
 *   boot fade-in (`booted === true`) so the stage appears first.
 *
 * Audio volume/mute persist in `audio.ts`; this is the menu-position twin.
 *
 * Everything here is a pure function of an explicit storage object so the
 * logic is unit-testable without a real `window` (see `menuState.test.ts`).
 * The thin `window.localStorage` glue lives at the bottom.
 */
import { CHANNEL_PAGES, PAGE_COUNT, type ChannelDef } from "./channels";

const STORAGE_KEY = "wii.menu";
export const MENU_STORAGE_KEY = STORAGE_KEY;

/** Page/slot geometry straight from the channel data (single source of truth). */
export const SLOTS_PER_PAGE = CHANNEL_PAGES[0].length;
export const TOTAL_PAGES = PAGE_COUNT;

/** A channel that was open when the page was persisted. */
export interface OpenChannel {
  /** "modal" = channel info dialog, "screen" = the channel itself is running. */
  mode: "modal" | "screen";
  channelId: string;
}

export interface MenuState {
  /** 0-based page index. */
  page: number;
  /** 0-based slot index within the page. */
  focusIndex: number;
  /** Channel open at persist time (modal or screen), or null for plain menu. */
  open: OpenChannel | null;
}

export const DEFAULT_MENU_STATE: MenuState = {
  page: 0,
  focusIndex: 0,
  open: null,
};

/** Flat map of every channel id -> ChannelDef across all pages. */
const CHANNELS_BY_ID = new Map<string, ChannelDef>();
for (const page of CHANNEL_PAGES) {
  for (const ch of page) CHANNELS_BY_ID.set(ch.id, ch);
}

/** Find a channel by id anywhere in the grid, or undefined. */
export function findChannelById(id: string): ChannelDef | undefined {
  return CHANNELS_BY_ID.get(id);
}

/** Clamp + NaN-guard a persisted page index into the valid range. */
export function clampPage(page: unknown, totalPages: number = TOTAL_PAGES): number {
  const n = Math.floor(Number(page));
  if (!Number.isFinite(n)) return 0;
  return Math.min(Math.max(0, n), Math.max(0, totalPages - 1));
}

/** Clamp + NaN-guard a persisted slot index into the valid range. */
export function clampFocusIndex(
  focusIndex: unknown,
  slotsPerPage: number = SLOTS_PER_PAGE,
): number {
  const n = Math.floor(Number(focusIndex));
  if (!Number.isFinite(n)) return 0;
  return Math.min(Math.max(0, n), Math.max(0, slotsPerPage - 1));
}

/**
 * Coerce a persisted value into a safe {@link MenuState}.
 *
 * Invalid shapes (not an object, missing/NaN fields, out-of-range numbers,
 * unknown channel ids) fall back safely so corrupt or half-written storage
 * can never strand the user off the grid or in a phantom channel.
 */
export function parseMenuState(
  raw: unknown,
  opts?: { totalPages?: number; slotsPerPage?: number },
): MenuState {
  const totalPages = opts?.totalPages ?? TOTAL_PAGES;
  const slotsPerPage = opts?.slotsPerPage ?? SLOTS_PER_PAGE;

  if (!raw || typeof raw !== "object") return DEFAULT_MENU_STATE;
  const obj = raw as Record<string, unknown>;

  const open = parseOpenChannel(obj.open);

  return {
    page: clampPage(obj.page, totalPages),
    focusIndex: clampFocusIndex(obj.focusIndex, slotsPerPage),
    open,
  };
}

function parseOpenChannel(raw: unknown): OpenChannel | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (obj.mode !== "modal" && obj.mode !== "screen") return null;
  if (typeof obj.channelId !== "string" || !obj.channelId) return null;
  if (!findChannelById(obj.channelId)) return null; // stale/unknown channel
  return { mode: obj.mode, channelId: obj.channelId };
}

/** Serialize a menu state for storage (stable key order). */
export function serializeMenuState(state: MenuState): string {
  return JSON.stringify({
    page: state.page,
    focusIndex: state.focusIndex,
    open: state.open ? { mode: state.open.mode, channelId: state.open.channelId } : null,
  });
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Read the persisted menu state (defaults when absent or unreadable). */
export function loadMenuState(storage: StorageLike): MenuState {
  let raw: unknown;
  try {
    const value = storage.getItem(STORAGE_KEY);
    if (value === null) return DEFAULT_MENU_STATE;
    raw = JSON.parse(value);
  } catch {
    return DEFAULT_MENU_STATE;
  }
  return parseMenuState(raw);
}

/** Persist a menu state; silently no-ops when storage rejects the write. */
export function saveMenuState(storage: StorageLike, state: MenuState): void {
  try {
    storage.setItem(STORAGE_KEY, serializeMenuState(state));
  } catch {
    // Storage unavailable (private mode, quota) — state stays in memory only.
  }
}

/* ---- cross-tab sync (#17) ------------------------------------------------
 *
 * A `storage` event only ever fires in OTHER tabs (the writing tab never
 * receives its own event), so menu navigation in one tab can re-hydrate the
 * menu position of every other open tab without a reload. The decision is a
 * pure function of the event (see {@link applyMenuStorageEvent}) so it is
 * unit-testable without a real `window`; the thin `addEventListener` glue
 * lives at the bottom with the rest of the browser-only code.
 */

/** The slice of the browser `storage` event this module cares about. */
export interface StorageEventLike {
  key: string | null;
  newValue: string | null;
}

/**
 * Parse a persisted menu-state string, returning `null` for malformed input
 * (bad JSON, or a parsed value that is not a plain object). The caller keeps
 * its current state, so a corrupt write in another tab can never corrupt this
 * one. Valid input still goes through {@link parseMenuState}'s clamps, so
 * out-of-range page/focus values or a stale channel id degrade safely.
 */
export function parseMenuStateValue(value: string): MenuState | null {
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return parseMenuState(raw);
}

/**
 * Decide how a `storage` event from another tab affects the menu state.
 *
 * Returns `null` — the event is ignored — when:
 * - the key is not `wii.menu` (e.g. a `wii.shop` write),
 * - `newValue` is `null` (the entry was deleted in the other tab — we keep
 *   our position rather than snapping to page 0),
 * - `newValue` equals `lastOwnWrite` (re-entrancy guard: this tab's own
 *   serialized write echoed back — must not churn state or loop),
 * - `newValue` is malformed (see {@link parseMenuStateValue}).
 *
 * Otherwise returns the re-hydrated state.
 */
export function applyMenuStorageEvent(
  event: StorageEventLike,
  opts?: { lastOwnWrite?: string | null },
): MenuState | null {
  if (event.key !== STORAGE_KEY) return null;
  if (event.newValue === null) return null;
  if (opts?.lastOwnWrite != null && event.newValue === opts.lastOwnWrite) return null;
  return parseMenuStateValue(event.newValue);
}

/* ---- thin window.localStorage glue (browser only) ----------------------- */

/** Last value this tab wrote — the re-entrancy guard for applyMenuStorageEvent. */
let lastOwnWrite: string | null = null;

function local(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function getSavedMenuState(): MenuState {
  const s = local();
  return s ? loadMenuState(s) : DEFAULT_MENU_STATE;
}

export function persistMenuState(state: MenuState): void {
  const s = local();
  if (!s) return;
  try {
    const serialized = serializeMenuState(state);
    s.setItem(STORAGE_KEY, serialized);
    lastOwnWrite = serialized;
  } catch {
    // Storage unavailable (private mode, quota) — state stays in memory only.
  }
}

/**
 * Re-hydrate menu state when another tab writes `wii.menu` (#17): navigating
 * pages or opening a channel in one tab is reflected in the others without a
 * reload. Returns an unsubscribe function; no-op when `window` is unavailable.
 */
export function subscribeMenuState(listener: (state: MenuState) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    const next = applyMenuStorageEvent(event, { lastOwnWrite });
    if (next) listener(next);
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
