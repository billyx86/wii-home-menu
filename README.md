# Wii Home Menu

A polished **fan recreation** of the classic Wii System Menu — soft ambient chrome, multi-page channel grid, pointer cursor, light UI sounds, and a full **Shop Channel** browse flow.

> Not affiliated with Nintendo. Original demo catalog and channel art only.

<p align="center">
  <img src="docs/images/home-menu.jpg" alt="Wii Home Menu channel grid" width="900" />
</p>

<p align="center">
  <em>The Home Menu — channel tiles, page dots, Settings & SD Card bar</em>
</p>

## Features

- Living-room **Home Menu** with a 4×3 channel grid across multiple pages  
- Soft hover focus rings, custom desktop pointer, and Web Audio beeps  
- Keyboard navigation (arrows, Enter, Esc, `[` `]`)  
- Channel experiences: Disc, Mii Plaza, Photo, News, Forecast, Internet, Votes, Message Board, and more  
- **Shop Channel** — Start Shopping → categories → title lists → download with demo Wii Points  
- **Remembers where you were** — menu position/focus, audio volume/mute, and the Shop Channel's Wii Points balance + owned titles all persist across reloads via `localStorage`  
- Responsive layout for desktop and phone  

### UI sounds and the browser autoplay policy

Browsers create the `AudioContext` **suspended** until the visitor makes a
real gesture (click, keypress — hover doesn't count), and refuse to resume
it before then. So on a first visit with no prior interaction, the boot
jingle scheduled at 400 ms cannot play yet: it is **parked** and played
exactly once on the first click or keypress (or immediately, if the browser
grants audio without a gesture). Hover/select sounds before that first
gesture are dropped rather than queued. Manual repro: open a fresh,
incognito window and click a channel before interacting — the boot jingle
and the click sound both land on that first interaction, exactly once.
Covered by the suspended-context scenarios in
`src/components/wii/audio.test.ts` (issue #24).

### Settings follow you across tabs

Volume and mute are a single source of truth in `localStorage`
(`wii.audio`) with a `storage`-event subscription — the same pattern as the
menu position (`wii.menu`, issue #17) and the Shop Channel balance
(`wii.shop`). Turning the volume or muting in one tab is heard in the others
immediately: the sibling's volume/mute is re-applied to the live
`masterGain`, so a mute in tab A silences tab B without a reload. Each tab
ignores other storage keys, its own writes (re-entrancy guard), deletions,
and malformed payloads, so a broken sibling can never clobber a healthy one.
The Settings panel no longer double-writes: the slider and mute toggle both
flow through `WiiMenu`'s handlers, so one slider step is exactly one
`wii.audio` write. Covered by the cross-tab scenarios in
`src/components/wii/audio.test.ts` and the write-count check in
`e2e/settings-panel.spec.ts` (issue #26).

### Hydration-safe menu restore

On a reload, `WiiMenu` initializes `page`, `focusIndex`, and any open channel
to **SSR-safe defaults** (`DEFAULT_MENU_STATE`: page 0, slot 0, nothing open)
so server markup and the client's first hydration pass always match. Persisted
state in `localStorage` (`wii.menu`) is then restored in a post-hydration mount
effect queued while the stage is still hidden at `opacity-0` (`booted === false`),
so jumping to the saved page and tile happens completely off-screen with no
visual flash. A `restored` flag gates both the persistence write-through effect
and the focus-follow effect until that restore commits, preventing the initial
default mount from clobbering saved storage or focusing slot 0 (which would
overwrite the restored slot via `onFocus`). If a channel modal or running
screen was open last session, page and focus restore immediately while hidden,
whereas re-opening the channel itself is deferred until **after** the 400 ms
boot fade-in (`booted === true`) so the stage appears first. Covered by the
SSR/first-render identity checks in `src/components/wii/WiiMenu.test.ts`
(issue #38), the off-screen restore check in `e2e/hydration-restore.spec.ts`
(issue #40), and the reload persistence specs in `e2e/wii-menu.spec.ts`
(issue #10; documented in #41).

The ~400 ms boot timer and CSS opacity transition form the boot-visibility
contract: `e2e/boot-budget.spec.ts` (issue #43) pins that a clean load starts
hidden at `opacity-0` and flips the stage to `opacity-100` within 5000 ms on
the dev-server suite, acting as a gross-regression guard.

## Screenshots

### Channel open

<p align="center">
  <img src="docs/images/channel-modal.jpg" alt="Channel open dialog for Mii Channel" width="720" />
</p>

### Shop Channel

| Welcome | Category hub |
| :-----: | :----------: |
| <img src="docs/images/shop-welcome.jpg" alt="Shop welcome with Start Shopping" width="420" /> | <img src="docs/images/shop-hub.jpg" alt="Shop categories Virtual Console WiiWare Channels" width="420" /> |

| Popular Titles | Title detail |
| :------------: | :----------: |
| <img src="docs/images/shop-catalog.jpg" alt="Virtual Console popular titles list" width="420" /> | <img src="docs/images/shop-detail.jpg" alt="Title detail with Download and Gift" width="420" /> |

### Mobile

<p align="center">
  <img src="docs/images/home-menu-mobile.jpg" alt="Home Menu on a phone-sized viewport" width="280" />
</p>

## Stack

- React 19 + TypeScript  
- Vite + TanStack Start / Router  
- Tailwind CSS v4  

## Run locally

```bash
npm install
npm run dev
```

App serves on [http://localhost:8080](http://localhost:8080).

```bash
npm run build      # production build
npm run typecheck  # TypeScript
npm test           # vitest unit tests
```

CI (GitHub Actions) runs the same four checks — typecheck, lint, test, build — on every push to `main` and on all pull requests.

## Controls

| Input | Action |
| --- | --- |
| Arrow keys | Move channel focus |
| Enter / Space | Open focused channel |
| Esc | Back / close |
| `[` `]` or page arrows | Previous / next channel page |
| Pointer / touch | Hover, open tiles, Shop navigation |

### Shop flow

1. Open **Shop Channel** → **Start**  
2. **Start Shopping**  
3. Pick **Virtual Console**, **WiiWare**, or **Wii Channels**  
4. Browse **Popular Titles**, open a row, **Download** (demo Wii Points) or **Gift**  

## i18n

All Home Menu + Shop Channel UI copy flows through a tiny `t(key, vars?)` resolver instead of hardcoded English strings.

- **`t(key, vars?)`** resolves a dot-namespaced key (e.g. `shop.toast.downloaded`) against the active locale's message map and interpolates `{placeholder}` slots from `vars`. Unknown keys fall back to the key itself so a missing translation is visible, not silent.
- **The active locale lives in a zustand store** (`src/lib/i18n/`), so `t()` works inside components *and* outside React (event handlers, toasts).
- **English ships by default** (`en.ts`). Data arrays carry `*Key` fields (e.g. `nameKey: "channel.mii.name"`), not literal strings, so a channel's copy is swapped by changing one string.
- **E2E targets `data-testid`, never translated copy** — selectors like `[data-testid="shop-download-btn"]` and toast identity via `data-toast-key` keep the Playwright suite green under any locale.

### How to add a locale

A new language is a pure data drop-in — zero component changes:

1. **Create the map** — add `src/lib/i18n/de.ts` (or `fr.ts`, …) exporting a `MessageMap` with **every key** from `en.ts`, translated. Copy `en.ts` and replace the values.
2. **Register it** — in `src/lib/i18n/index.ts`, add the import, add the tag to the `Locale` union (`type Locale = "en" | "de"`), and add `de` to `REGISTRY`.
3. **Drift-guard enforces coverage** — `src/lib/i18n/drift.test.ts` scans the whole codebase for every referenced i18n key and asserts each one exists in the map. A missing/misspelled key fails the unit suite, so it can't ship silently.
4. **(Optional) switch at runtime** — `useI18n.getState().setLocale("de")` (or a future picker) re-renders the UI in the new language.

```ts
// 1. src/lib/i18n/de.ts
import type { MessageMap } from "./index";
export const de: MessageMap = {
  "shop.start": "Einkaufen starten",
  "shop.toast.downloaded": "Heruntergeladen · {title}",
  // …every key from en.ts
};

// 2. src/lib/i18n/index.ts
import { de } from "./de";
export type Locale = "en" | "de";
const REGISTRY: Record<Locale, MessageMap> = { en, de };
```

## Project layout

```text
src/
  components/wii/   # Home Menu, channels, Shop Channel
  lib/i18n/         # t() resolver, en map, zustand locale store, drift-guard
  routes/           # TanStack Start routes
  styles.css        # Design tokens + Wii / Shop chrome
```

## License

Demo / fan project for personal use. Nintendo trademarks and the original Wii design language belong to their owners.
