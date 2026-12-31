import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, HardDrive, Settings2 } from "lucide-react";
import {
  getWiiMuted,
  getWiiVolume,
  playBack,
  playBoot,
  playHover,
  playOpen,
  playPage,
  playSelect,
  setWiiMuted,
  setWiiVolume,
  subscribeAudioPrefs,
} from "./audio";
import { t } from "../../lib/i18n";
import { CHANNEL_PAGES, PAGE_COUNT, type ChannelDef } from "./channels";
import { ChannelModal } from "./ChannelModal";
import { ChannelScreen } from "./ChannelScreen";
import { ChannelTile } from "./ChannelTile";
import {
  DEFAULT_MENU_STATE,
  findChannelById,
  getSavedMenuState,
  persistMenuState,
  subscribeMenuState,
  type OpenChannel,
} from "./menuState";
import { WiiClock } from "./Clock";
import { SettingsPanel } from "./SettingsPanel";
import { useFocusTrap } from "./focusTrap";
import { WiiPointer } from "./WiiPointer";

const COLS = 4;
const ROWS = 3;

type DeferredOpen = {
  channel: ChannelDef;
  mode: OpenChannel["mode"];
};

export function WiiMenu() {
  // Start with SSR-safe defaults so server markup and the initial client
  // hydration pass always match (#38). Persisted page/focus/open state (#10)
  // is restored in a mount effect below while the stage is still opacity-0
  // (`booted === false`), so the jump happens off-screen — no flash.
  const [page, setPage] = useState(DEFAULT_MENU_STATE.page);
  const [focusIndex, setFocusIndex] = useState(DEFAULT_MENU_STATE.focusIndex);
  const [selected, setSelected] = useState<ChannelDef | null>(null);
  const [running, setRunning] = useState<ChannelDef | null>(null);
  // A channel that was open last session is re-opened only AFTER the boot
  // fade-in, so the stage is visible first.
  const [deferredOpen, setDeferredOpen] = useState<DeferredOpen | null>(null);
  // Flips true once the post-hydration localStorage restore has been queued so
  // the mount commit does not overwrite saved storage with defaults or focus
  // slot 0 (which would clobber the restored focusIndex via onFocus).
  const [restored, setRestored] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sdOpen, setSdOpen] = useState(false);
  const [volume, setVolume] = useState(getWiiVolume);
  const [muted, setMuted] = useState(getWiiMuted);
  const [booted, setBooted] = useState(false);
  const lastHoverRef = useRef<string | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const sdRef = useRef<HTMLDivElement | null>(null);
  // #25: the SD-card dialog traps focus like ChannelModal (#9) — Escape
  // closes it and focus returns to the opener. `playBack` + the state setter
  // are both stable, so a useCallback keeps the trap's effect from
  // re-arming on every render (see the SettingsPanel wiring for why).
  const closeSd = useCallback(() => {
    playBack();
    setSdOpen(false);
  }, []);
  useFocusTrap(sdOpen, sdRef, closeSd);
  const pageChannels = CHANNEL_PAGES[page] ?? CHANNEL_PAGES[0];

  // Restore persisted page/focus/open state after hydration (#38, #10).
  useEffect(() => {
    const saved = getSavedMenuState();
    setPage(saved.page);
    setFocusIndex(saved.focusIndex);
    if (saved.open) {
      const ch = findChannelById(saved.open.channelId);
      if (ch) setDeferredOpen({ channel: ch, mode: saved.open.mode });
    }
    setRestored(true);
  }, []);

  // 400 ms boot fade-in timer: reveals the stage after post-hydration restore.
  // See README.md — Hydration-safe menu restore contract
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setBooted(true);
      playBoot();
    }, 400);
    return () => window.clearTimeout(timer);
  }, []);

  // Re-open a channel that was open last session, once the stage is visible.
  // Skips the open sound — the boot jingle already plays for it.
  useEffect(() => {
    if (!booted || !deferredOpen) return;
    setDeferredOpen(null);
    if (deferredOpen.mode === "screen") setRunning(deferredOpen.channel);
    else setSelected(deferredOpen.channel);
  }, [booted, deferredOpen]);

  const openChannel = useCallback((ch: ChannelDef) => {
    playSelect();
    setSelected(ch);
  }, []);

  const closeModal = useCallback(() => {
    playBack();
    setSelected(null);
  }, []);

  // Persist "where we are" (#10): page/focus plus any channel that is open
  // (info modal or running screen). Closing a channel sets `open: null`, so a
  // reload lands on the plain menu — never resurrects a closed channel.
  // Wait for `restored` (#38) so the initial SSR-default mount pass cannot
  // clobber persisted storage before the mount-restore commits.
  useEffect(() => {
    if (!restored) return;
    persistMenuState({
      page,
      focusIndex,
      open: selected
        ? { mode: "modal", channelId: selected.id }
        : running
          ? { mode: "screen", channelId: running.id }
          : null,
    });
  }, [restored, page, focusIndex, selected, running]);

  // Cross-tab sync (#17): navigating or opening a channel in another tab
  // writes `wii.menu` and fires a `storage` event here — adopt the new
  // position so both tabs stay in lockstep without a reload. The
  // subscription ignores malformed payloads and this tab's own writes (see
  // menuState.ts). An open channel is resolved back to its definition via
  // findChannelById; unknown ids were already filtered at parse time.
  useEffect(() => {
    return subscribeMenuState((next) => {
      setPage(next.page);
      setFocusIndex(next.focusIndex);
      if (next.open) {
        const ch = findChannelById(next.open.channelId);
        if (ch) {
          if (next.open.mode === "modal") {
            setSelected(ch);
            setRunning(null);
          } else {
            setRunning(ch);
            setSelected(null);
          }
        }
      } else {
        setSelected(null);
        setRunning(null);
      }
    });
  }, []);

  // Cross-tab audio sync (#26): a volume/mute change in another tab writes
  // `wii.audio` and fires a `storage` event here — adopt the sibling's
  // volume + mute so the UI (slider, mute toggle) and the live masterGain
  // follow without a reload. The subscription ignores malformed payloads and
  // this tab's own writes (see audio.ts).
  useEffect(() => {
    return subscribeAudioPrefs((next) => {
      setVolume(next.volume);
      setMuted(next.muted);
    });
  }, []);

  // A11y (#9): DOM focus follows the highlighted tile while the menu is the
  // active surface (no modal/screen/settings open). Guards skip the move when
  // focus already sits on the target (e.g. after a tile click) or when the
  // document focus is elsewhere on purpose. Wait for `restored` (#38) so the
  // initial mount pass does not focus slot 0 and clobber the restored
  // focusIndex via ChannelTile's onFocus handler.
  useEffect(() => {
    if (!restored || selected || running || settingsOpen || sdOpen) return;
    const tile = gridRef.current?.querySelector<HTMLButtonElement>(
      `[data-channel-id="${pageChannels[focusIndex]?.id ?? "__none__"}"]`,
    );
    if (tile && document.activeElement !== tile) tile.focus();
  }, [restored, page, focusIndex, selected, running, settingsOpen, sdOpen, pageChannels]);

  const startChannel = useCallback(() => {
    if (!selected || selected.kind === "empty") return;
    playOpen();
    setRunning(selected);
    setSelected(null);
  }, [selected]);

  const exitChannel = useCallback(() => {
    playBack();
    setRunning(null);
  }, []);

  const changePage = useCallback(
    (next: number) => {
      if (next < 0 || next >= PAGE_COUNT || next === page) return;
      playPage();
      setPage(next);
      setFocusIndex(0);
      lastHoverRef.current = null;
    },
    [page],
  );

  const hoverSound = useCallback((id: string) => {
    if (lastHoverRef.current === id) return;
    lastHoverRef.current = id;
    playHover();
  }, []);

  useEffect(() => {
    if (selected || running || settingsOpen || sdOpen) return;

    const onKey = (e: KeyboardEvent) => {
      const key = e.key;
      // The handler closure always holds the current focusIndex / page /
      // pageChannels (the effect resubscribes when any of them change, see
      // the deps below), so the next focus position is computed HERE — all
      // side effects (page-turn + hover sounds, nested setFocusIndex inside
      // changePage) stay OUT of the setFocusIndex updater, which React may
      // invoke twice to verify purity.
      if (key === "ArrowRight") {
        e.preventDefault();
        const next = focusIndex + 1;
        if (next >= COLS * ROWS) {
          if (page < PAGE_COUNT - 1) changePage(page + 1);
          return;
        }
        const ch = pageChannels[next];
        if (ch) hoverSound(ch.id);
        setFocusIndex(next);
      } else if (key === "ArrowLeft") {
        e.preventDefault();
        const next = focusIndex - 1;
        if (next < 0) {
          if (page > 0) {
            changePage(page - 1);
            // Land on the right edge of the previous page, like the real menu
            // (changePage resets focus to 0; this second, later update wins).
            setFocusIndex(COLS * ROWS - 1);
          }
          return;
        }
        const ch = pageChannels[next];
        if (ch) hoverSound(ch.id);
        setFocusIndex(next);
      } else if (key === "ArrowDown") {
        e.preventDefault();
        const next = focusIndex + COLS;
        if (next >= COLS * ROWS) return;
        const ch = pageChannels[next];
        if (ch) hoverSound(ch.id);
        setFocusIndex(next);
      } else if (key === "ArrowUp") {
        e.preventDefault();
        const next = focusIndex - COLS;
        if (next < 0) return;
        const ch = pageChannels[next];
        if (ch) hoverSound(ch.id);
        setFocusIndex(next);
      } else if (key === "Enter" || key === " ") {
        e.preventDefault();
        const ch = pageChannels[focusIndex];
        if (ch) openChannel(ch);
      } else if (key === "[" || key === "PageUp") {
        e.preventDefault();
        changePage(page - 1);
      } else if (key === "]" || key === "PageDown") {
        e.preventDefault();
        changePage(page + 1);
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    selected,
    running,
    settingsOpen,
    sdOpen,
    page,
    pageChannels,
    focusIndex,
    changePage,
    hoverSound,
    openChannel,
  ]);

  return (
    <div className="wii-stage" data-pointer="custom">
      <div className="wii-orb wii-orb-a" />
      <div className="wii-orb wii-orb-b" />
      <div className="wii-orb wii-orb-c" />

      <WiiPointer enabled={!running} />

      <div
        className={`relative z-10 flex flex-col min-h-dvh transition-opacity duration-500 ${booted ? "opacity-100" : "opacity-0"}`}
      >
        <header className="flex items-center justify-between px-3 sm:px-8 pt-3 sm:pt-5 pb-1 sm:pb-2">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <div
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-gradient-to-b from-white to-wii-bg-soft shadow-[0_2px_8px_rgb(70_90_120/0.16),inset_0_0_0_1.5px_rgb(160_172_188/0.45)] flex items-center justify-center"
              aria-hidden
            >
              <span className="text-[0.7rem] sm:text-xs font-bold tracking-tight text-wii-accent-deep">
                Wii
              </span>
            </div>
            <div className="leading-tight">
              <div className="text-sm font-semibold text-wii-fg" data-testid="wii-menu-title">{t("menu.homeTitle")}</div>
              <div className="text-[0.7rem] text-wii-muted">
                {t("menu.pageOf", { current: page + 1, total: PAGE_COUNT })}
              </div>
            </div>
          </div>
          <WiiClock />
        </header>

        <div className="flex-1 flex items-center px-0.5 sm:px-4 lg:px-8 py-1 sm:py-4 min-h-0">
          <button
            type="button"
            className="wii-page-btn shrink-0"
            disabled={page <= 0}
            aria-label={t("menu.previousPage")}
            onClick={() => changePage(page - 1)}
          >
            <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6" />
          </button>

          <div className="flex-1 min-w-0 px-1.5 sm:px-5 lg:px-8">
            <div
              ref={gridRef}
              className="grid grid-cols-4 gap-1.5 sm:gap-3 md:gap-4 max-w-4xl mx-auto"
              role="listbox"
              aria-label={t("menu.channelGrid")}
              data-testid="channel-grid"
            >
              {pageChannels.map((ch, i) => (
                <div key={ch.id} role="presentation">
                  <ChannelTile
                    channel={ch}
                    focused={focusIndex === i && !selected && !running && !settingsOpen && !sdOpen}
                    tabIndex={
                      focusIndex === i && !selected && !running && !settingsOpen && !sdOpen ? 0 : -1
                    }
                    onFocus={() => setFocusIndex(i)}
                    onOpen={() => openChannel(ch)}
                    onHoverSound={() => hoverSound(ch.id)}
                  />
                </div>
              ))}
            </div>

            <div className="flex items-center justify-center gap-2.5 mt-3 sm:mt-5">
              {Array.from({ length: PAGE_COUNT }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  className="wii-dot"
                  data-active={page === i ? "true" : "false"}
                  aria-label={t("menu.goToPage", { page: i + 1 })}
                  aria-current={page === i ? "page" : undefined}
                  onClick={() => changePage(i)}
                />
              ))}
            </div>
          </div>

          <button
            type="button"
            className="wii-page-btn shrink-0"
            disabled={page >= PAGE_COUNT - 1}
            aria-label={t("menu.nextPage")}
            onClick={() => changePage(page + 1)}
          >
            <ChevronRight className="w-5 h-5 sm:w-6 sm:h-6" />
          </button>
        </div>

        <footer className="px-2 sm:px-6 pb-0">
          <div className="wii-bottom-bar max-w-4xl mx-auto px-3 sm:px-5 py-2.5 sm:py-3.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                className="wii-bar-btn"
                data-testid="settings-open"
                data-active={settingsOpen ? "true" : "false"}
                onClick={() => {
                  playSelect();
                  setSettingsOpen(true);
                }}
              >
                <Settings2 className="w-4 h-4 text-wii-accent-deep" />
                <span>{t("menu.settings")}</span>
              </button>
              <button
                type="button"
                className="wii-bar-btn"
                data-testid="sd-card-open"
                data-active={sdOpen ? "true" : "false"}
                onClick={() => {
                  playSelect();
                  setSdOpen(true);
                }}
              >
                <HardDrive className="w-4 h-4 text-wii-accent-deep" />
                <span>{t("menu.sdCard")}</span>
              </button>
            </div>
            <div className="hidden md:block text-xs text-wii-muted font-medium shrink-0">
              {t("menu.controlsHint")}
            </div>
          </div>
        </footer>
      </div>

      {selected && <ChannelModal channel={selected} onLaunch={startChannel} onClose={closeModal} />}

      {running && <ChannelScreen channel={running} onExit={exitChannel} />}

      <SettingsPanel
        open={settingsOpen}
        volume={volume}
        muted={muted}
        onVolume={(v) => {
          setVolume(v);
          setWiiVolume(v);
        }}
        onMuted={(m) => {
          setMuted(m);
          setWiiMuted(m);
        }}
        onClose={() => {
          playBack();
          setSettingsOpen(false);
        }}
      />

      {sdOpen && (
        <div
          className="wii-modal-backdrop flex items-center justify-center p-4"
          onClick={closeSd}
        >
          <div
            ref={sdRef}
            className="wii-modal max-w-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sd-title"
            data-testid="sd-card-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-6 text-center">
              <div className="mx-auto w-16 h-16 rounded-2xl bg-wii-bg-soft flex items-center justify-center mb-4 border border-wii-tile-edge/40">
                <HardDrive className="w-8 h-8 text-wii-accent-deep" />
              </div>
              <h2 id="sd-title" className="text-xl font-semibold">{t("menu.sdTitle")}</h2>
              <p className="mt-2 text-sm text-wii-muted leading-relaxed">{t("menu.sdEmpty")}</p>
              <button
                type="button"
                className="wii-primary-btn mt-6 w-full"
                data-testid="sd-card-close"
                onClick={closeSd}
              >
                {t("menu.close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
