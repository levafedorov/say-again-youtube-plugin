---
baseline_commit: e9fbe98
---

# Story 1.6: Hover-to-Pause & Settings Panel

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want to toggle hover-to-pause on or off from a settings panel accessible in the sidebar,
so that I can control whether hovering over subtitles automatically pauses the video.

## Acceptance Criteria

1. **Given** the sidebar is open, **When** I open the settings panel, **Then** it is accessible without leaving YouTube and shows a hover-to-pause toggle (Reka UI Switch); the default value is OFF. (FR27, UX-DR7, SRS §4.6, DD-02)

2. **Given** hover-to-pause is OFF, **When** the cursor enters the subtitle area, **Then** the video continues playing without pausing. (FR4 negative, AC-62, SRS §4.2)

3. **Given** hover-to-pause is ON, **When** the cursor enters the subtitle area, **Then** the video pauses within 300 ms. (FR4, NFR2, AC-13)

4. **Given** hover-to-pause is ON and the video is paused by hover, **When** the cursor leaves the subtitle area, **Then** the video resumes from exactly the paused position. (FR5, AC-14)

5. **Given** I toggle hover-to-pause in settings, **When** the toggle changes state, **Then** the new behavior takes effect immediately without a page reload. (FR27, SRS §4.6, AC-62)

6. **Given** hover-to-pause is toggled, **Then** the setting is written to `chrome.storage.local` and restored correctly after page reloads and browser restarts. (FR27, NFR12, SRS §4.6, A-12)

## Tasks / Subtasks

- [x] **Task 1: Add `local:settings` storage layer (schema + repository)** (AC: 6) — DD §4.5, A-12, T-25
  - [x] Create `packages/extension/src/lib/storage/settings.ts` exporting the persisted settings shape, version, and default:
    ```ts
    export interface Settings {
      hover_to_pause: boolean
    }
    export const SETTINGS_SCHEMA_VERSION = 1
    export const SETTINGS_DEFAULT: Settings = { hover_to_pause: false }
    ```
    Default `hover_to_pause: false` — the Off default is mandated by SRS §4.6 / DD §4.8 and by AC 1.
  - [x] **Scope note — this is THE Settings store the DD §4.4 names, but Story 1.6 ships only `hover_to_pause`.** `native_language` is **Story 2.4 (Epic 2)** — do **not** add it here. When 2.4 lands it adds `native_language` to this same `Settings` shape and `local:settings` item, bumping `SETTINGS_SCHEMA_VERSION` to 2 with an ordered idempotent migration (fill `native_language: null` for v1 records). Keeping the shape minimal now avoids shipping a dead field; note this forward-compat plan in Dev Notes so the 2.4 author knows where it slots in.
  - [x] Create `packages/extension/src/lib/storage/settings-repository.ts` using **WXT's `storage.defineItem`** exactly like `ui-state-repository.ts` (a separate item `local:settings` — **do not** fold settings into `local:ui` or `local:cards`): `fallback: SETTINGS_DEFAULT`, `version: SETTINGS_SCHEMA_VERSION`, empty `migrations`. Export `getSettings(): Promise<Settings>` (→ `getValue()`) and `setSettings(s: Settings): Promise<void>` (→ `setValue(s)`). Keep this module the **only** `wxt/storage` importer for settings (DD §4.5 repository abstraction).

- [x] **Task 2: Settings Pinia store** (AC: 1, 5, 6) — DD §4.4, T-26
  - [x] Create `packages/extension/src/stores/settings.ts` — `defineStore('settings', ...)` holding a `hoverToPause` ref. Expose `hydrate()` (reads `repo.getSettings()` into the ref), and `setHoverToPause(value: boolean)` (set the ref, then persist the **full** `Settings` record via `repo.setSettings({ hover_to_pause: hoverToPause.value })`). Mirror the `ui` store's `persist()` discipline: persisting is **fire-and-forget** with a `.catch` that logs — the toggle flips instantly in memory (immediate effect, AC 5) and the write is non-secret local UI state (NFR6, T-26), so do not block the UI on it.
  - [x] Layering (DD §4.4/§4.5, T-26): the store calls the repository only; it never imports `wxt/storage`. Local settings read/write go **direct from the content-script store** (no background-worker broker) — consistent with T-26 (the broker requirement targets auth tokens, not non-secret local state). The background-worker startup migration of DD §4.5 is delegated to WXT `defineItem` lazy migration (T-25), same as cards/UI.
  - [x] **This is the Settings store, separate from the `ui` store.** The `ui` store (Story 1.5) is sidebar-open + current-video-only **panel chrome**; the `settings` store is user **preferences** (`hover_to_pause` now, `native_language` in 2.4) that for registered users sync to `/profile` in Epic 3 (Story 3.7). UI state is device-local and never synced; settings sync later — different lifecycles, so keep the items and stores separate (DD §6: only `native_language`/`hover_to_pause`/`subscription_status` are profile columns; `local:ui` is not).

- [x] **Task 3: Extend `VideoPlayerAdapter` with play/pause control** (AC: 2, 3, 4) — DD §4.2
  - [x] In `packages/extension/src/lib/adapters/video-player-adapter.ts` add three methods to the interface, following the existing typed-failure contract (commands return a boolean, queries tolerate an absent player):
    ```ts
    /** Pause playback. false = no <video> element (typed failure, §4.9). */
    pause(): boolean
    /** Resume playback. false = no <video> element. */
    play(): boolean
    /** True if the player is paused OR absent (absent ⇒ treat as "not playing", so hover takes no action). */
    isPaused(): boolean
    ```
  - [x] In `packages/extension/src/lib/adapters/youtube-player-adapter.ts` implement them against `document.querySelector('video')`, mirroring `seekTo`'s shape (try/catch, `null`-guard, return `false` when the element is absent):
    - `pause()`: if no `<video>` return `false`; else `v.pause()` and return `true`.
    - `play()`: if no `<video>` return `false`; else `void v.play().catch(() => {})` (autoplay policy may reject — the seek/play discipline already used in `seekTo`) and return `true`.
    - `isPaused()`: `const v = document.querySelector('video'); return v ? v.paused : true` (absent ⇒ `true`, so the hover composable never tries to pause/resume a player that isn't there).
  - [x] **Do not** add hover/subtitle-area DOM detection as new adapter methods — reuse the existing `adapter.isWithinSubtitle(node)` (already the seam the capture subsystem uses for "is this node in the caption area"). All caption-markup knowledge already lives behind the adapter (DD §4.2); the new methods only add **player command/query**, keeping the platform boundary intact.

- [x] **Task 4: `useHoverToPause` composable (platform-agnostic hover logic)** (AC: 2, 3, 4, 5) — DD §4.2, §4.9, NFR2
  - [x] Create `packages/extension/src/lib/capture/use-hover-to-pause.ts`, mirroring the structure of `use-subtitle-capture.ts` (a composable that wires document listeners in `onMounted` and tears them down in `onUnmounted`). Signature:
    ```ts
    export function useHoverToPause(
      adapter: VideoPlayerAdapter,
      enabled: () => boolean,   // reactive getter, e.g. () => settingsStore.hoverToPause
    ): void
    ```
    Pass `enabled` as a getter (not a plain boolean) so the composable reads the **current** setting at event time — that is what makes a toggle take effect immediately without a re-mount (AC 5).
  - [x] **Hover detection via event delegation** (robust to YouTube recreating the caption container per line — do **not** attach `mouseenter`/`mouseleave` directly to a captured container element):
    - Listen on `document` for `mouseover` and `mouseout`. Track a module-local `insideSubtitle` boolean and a `pausedByHover` boolean.
    - **Enter** (`mouseover`): `if (adapter.isWithinSubtitle(e.target) && !insideSubtitle)` → entering. Set `insideSubtitle = true`. Then **only if** `enabled()` **and** `!adapter.isPaused()` (i.e. it's currently playing — never resume a video the user paused themselves): `adapter.pause()` and `pausedByHover = true`.
    - **Leave** (`mouseout`): `if (insideSubtitle && adapter.isWithinSubtitle(e.target) && !adapter.isWithinSubtitle(e.relatedTarget as Node | null))` → leaving the area (the standard delegation check: the pointer left the subtitle subtree, not just moved between child segments). Set `insideSubtitle = false`. Then `if (pausedByHover) { adapter.play(); pausedByHover = false }`.
  - [x] **300 ms budget (NFR2, AC 3):** the pause is a **synchronous** `adapter.pause()` in the `mouseover` handler — no `setTimeout`, no debounce — so it lands in single-digit milliseconds, well inside 300 ms. (No Performance-API instrumentation needed; immediacy is met by construction, same reasoning as Story 1.3's replay budget.)
  - [x] **`pausedByHover` is the resume guard (AC 4):** resume on leave **only** if *we* paused on enter. This prevents resuming a video the user had paused before hovering, and prevents resuming when hover was OFF on enter. Resume seeks nothing — `adapter.play()` resumes from the current position (the video was paused in place), satisfying "resumes from exactly the paused position."
  - [x] **Immediate-effect edge — toggling OFF while paused-by-hover:** if `enabled()` flips to `false` while the cursor is still inside the subtitle area and `pausedByHover` is `true`, the video would otherwise stay paused until the cursor leaves. Add a `watch(enabled-as-ref / settingsStore.hoverToPause)` **inside `App.vue`** (where the store is in scope), or expose a tiny `syncEnabled()` from the composable, that calls `adapter.play()` + clears `pausedByHover` when the setting goes ON→OFF and `pausedByHover` is set. Keep it minimal; this is the only "immediate effect" case that isn't already handled by reading `enabled()` at the next pointer event. *(If you prefer to keep the composable free of Vue `watch`, accept the reactive `enabled` as a `Ref<boolean>` or `MaybeRefOrGetter` and `watch` it internally — either is fine; document the choice.)*
  - [x] **Graceful degradation (§4.9):** if `adapter.pause()`/`play()` returns `false` (no player), do nothing and do not throw — `pausedByHover` simply stays `false`, so no resume is attempted. The composable must never crash capture or the sidebar. It is always called (Vue hook rules), and is naturally inert when no caption area exists (`isWithinSubtitle` returns `false` for every node).

- [x] **Task 5: Settings panel UI in `Sidebar.vue` with the Reka UI Switch** (AC: 1, 5) — DD-02, DD-03, DD-07, UX-DR7
  - [x] In `packages/extension/src/components/Sidebar.vue`, add a **settings gear button** (a `⚙` glyph — stay with glyphs per DD-08/A-10; do **not** introduce `lucide-vue-next`) to the sidebar **header**, visible only when `uiStore.sidebarOpen`. Clicking it toggles a local `showSettings` ref (a plain `ref(false)` in `<script setup>` — **ephemeral panel-view state**, not persisted: no AC requires remembering whether the settings view was open, so do not add it to `local:ui`).
  - [x] When `showSettings` is `true`, render the **settings panel** in the sidebar body **instead of** the card list/filter (a simple in-place view swap with a "‹ Back"/close affordance to return to the list). Accessible "without leaving YouTube" (AC 1) — it lives inside the existing fixed-position shadow-host panel; **no teleport / no portal** (DD-03, A-03).
  - [x] The panel contains a labeled **hover-to-pause** control built with **Reka UI** (this is the project's **first** Reka primitive — DD-02):
    ```vue
    <script setup>
    import { SwitchRoot, SwitchThumb } from 'reka-ui'
    import { useSettingsStore } from '../stores/settings'
    const settingsStore = useSettingsStore()
    </script>
    <!-- controlled — store is source of truth, persisted on change (mirrors the
         existing currentVideoOnly checkbox @change → uiStore.setCurrentVideoOnly) -->
    <SwitchRoot
      :model-value="settingsStore.hoverToPause"
      @update:model-value="settingsStore.setHoverToPause"
      :class="$style.switchRoot"
    >
      <SwitchThumb :class="$style.switchThumb" />
    </SwitchRoot>
    ```
    Use the **controlled** form (`:model-value` + `@update:model-value`) rather than `v-model`, because the store (not local component state) is the source of truth and each change must persist immediately — this matches the Story 1.5 `currentVideoOnly` `@change` wiring. The Switch is fed the store ref and writes back through `setHoverToPause`, so toggling takes effect immediately (AC 5) and persists (AC 6, via Task 2).
  - [x] **Reka + shadow-DOM check (DD §9 / first-Reka risk):** verify the Switch renders and toggles correctly **inside the shadow root** with no portal. `Switch` is a single button with no overlay, so it does not portal — no `<Teleport>` concern (unlike the future modal/select primitives). Confirm in Task 7 manual verification. If it misbehaves in the shadow root, that is a finding worth recording (DD §9) — but it is expected to work.
  - [x] **Styling (DD-07):** `<style module>`, injected into the shadow root, matching the existing dark `Sidebar.vue` conventions. Style the Switch from scratch (Reka is unstyled) using its `[data-state='checked' | 'unchecked']` data-attributes on `SwitchRoot`/`SwitchThumb` for the on/off visuals (no utility framework, no global styles). Keep the gear button styled like the existing header `.toggle`.

- [x] **Task 6: Wire settings hydrate + `useHoverToPause` into `App.vue`** (AC: 2, 3, 4, 5, 6)
  - [x] In `packages/extension/src/entrypoints/content/App.vue`: import `useSettingsStore`, instantiate `const settingsStore = useSettingsStore()`, and call `settingsStore.hydrate()` in the existing `onMounted` (alongside `phrasesStore.hydrate()` / `uiStore.hydrate()`, with the same `.catch(console.error)` discipline). This restores the persisted `hover_to_pause` on page load and on every `/watch` SPA re-mount (AC 6).
  - [x] Call `useHoverToPause(adapter, () => settingsStore.hoverToPause)` in `<script setup>` (alongside the existing `useSubtitleCapture(adapter, timingSource)` call). The composable reads the getter at each pointer event, so the live setting always wins (AC 5). Reuse the single `adapter` instance owned by `App.vue` — do **not** construct another (Story 1.5 discipline).
  - [x] Add the ON→OFF immediate-resume handling from Task 4 here if you chose the `App.vue`-side `watch` (watch `() => settingsStore.hoverToPause`). Keep `App.vue`'s existing phrase-card capture, dismiss, Save/Replay, and interim-banner logic untouched — this story only **adds** hover-to-pause wiring and the settings-store hydrate.

- [ ] **Task 7: Manual verification on YouTube** (AC: 1–6) — DD-11 *(YouTube-DOM-dependent; manual only, performed by Lev)*
  - [ ] Build (`pnpm --filter extension build`), load unpacked in Chrome; on a `/watch` video with captions ON, open the sidebar (▶) and click the new ⚙ → the **settings panel** opens in place showing a hover-to-pause **Switch**, default **OFF** (AC 1). Confirm via DevTools → Application → Extension storage that `local:settings` holds `{ hover_to_pause: false }`.
  - [ ] Hover OFF (AC 2): with the toggle OFF, move the cursor over the subtitle text → the video **keeps playing** (no pause).
  - [ ] Hover ON (AC 3): flip the Switch ON, move the cursor over the subtitle area → the video **pauses essentially instantly** (well within 300 ms).
  - [ ] Resume on leave (AC 4): with hover-paused, move the cursor **off** the subtitle area → the video **resumes from the same spot**. Then manually pause the video yourself, hover the subtitle, and move away → it must **stay paused** (the `pausedByHover` guard: we only resume what hover paused).
  - [ ] Immediate effect (AC 5): toggle the Switch ON/OFF and observe behavior changes on the very next hover with **no page reload**. While hover-paused, toggle OFF → the video resumes immediately (the ON→OFF edge).
  - [ ] Persistence (AC 6): set hover-to-pause ON, reload the page → the Switch is restored ON and pausing still works; SPA-navigate to another `/watch` video → still ON. Confirm `local:settings` reflects the last value after a browser restart.
  - [ ] Regression spot-check: subtitle text selection + phrase card (1.2), replay (1.3), save (1.4), and the sidebar list/filter/delete (1.5) still work with hover-to-pause both ON and OFF — the new capture-phase player control must not interfere with text selection (selecting subtitle text with hover-to-pause ON should still pause once and let you select).

## Dev Notes

### What this story IS and IS NOT

**IS:** the **hover-to-pause** preference end-to-end — a new `local:settings` WXT item + `settings-repository.ts` + `settings` Pinia store (the DD §4.4 Settings store, scoped to `hover_to_pause` this story), new `pause()`/`play()`/`isPaused()` on the `VideoPlayerAdapter`, a platform-agnostic `useHoverToPause` composable (pause on subtitle-area enter, resume on leave, guarded by `pausedByHover`), and a **settings panel** opened from the sidebar header (⚙) containing the project's **first Reka UI `Switch`**, wired controlled to the settings store and persisted on change.

**IS NOT (deferred — do not implement):**
- **Native language setting + searchable language picker + first-run prompt** — **Story 2.4 (Epic 2)**. This story's settings store/item holds **only** `hover_to_pause`; `native_language` is added to the same shape in 2.4 (version bump + migration). Do not add the field, the picker, or the `shared/` language list now.
- **Cloud settings sync (`GET`/`PATCH /profile`), online-only/read-only-offline behavior for registered users** — **Story 3.7 (Epic 3)**. This story is local-only (`chrome.storage.local`); no backend, no `shared/` change, no online/offline gating. (T-15 describes the eventual profile last-write-wins sync — not in scope here.)
- **Translation, pending indicators, counter/limit, account UI** — Epics 2/3/4 and Story 1.7. Untouched.
- **Other settings primitives** (language selector, first-run modal, delete confirmation from DD-02) — not this story. Only the `Switch` is built now.

### Current state of the files you will touch — READ THESE FIRST

`packages/extension/src/lib/adapters/video-player-adapter.ts` + `youtube-player-adapter.ts` (Stories 1.2/1.3/1.5):
- The interface already has `getCurrentTime`, `seekTo (boolean typed-failure)`, `getCurrentVideoInfo`, `navigateTo`, and the caption-DOM seam (`getPlayerRoot`, `isWithinSubtitle`, `getCaptionSegment`, `isCaptionSegment`, `findCaptionSegments`, `getSubtitleSelectableCss`). You **add** `pause()`/`play()`/`isPaused()` to **both** the interface and the YouTube impl. `seekTo` is your shape template: `const v = document.querySelector('video') as HTMLVideoElement | null; if (!v) return false;` then act, `try/catch`. `isWithinSubtitle(node)` is what you reuse for hover-area detection — **no new caption methods needed.**

`packages/extension/src/lib/capture/use-subtitle-capture.ts` (Story 1.2):
- The structural template for `useHoverToPause`: a composable taking the `adapter`, registering capture/document listeners in `onMounted`, removing them in `onUnmounted`, and using `adapter.isWithinSubtitle(...)` to gate on the caption area. Note it attaches `mousedown`/`mouseup`/`mousemove`/`dragstart` in the **capture phase**; your hover listeners are plain bubbling `mouseover`/`mouseout` on `document` (delegation), which won't conflict with the capture-phase selection handlers. Both composables are called unconditionally from `App.vue` and are inert when no caption area exists.

`packages/extension/src/entrypoints/content/App.vue` (Stories 1.2–1.5):
- Owns the single `adapter = new YouTubePlayerAdapter()`, calls `usePhrasesStore()`/`useUiStore()` and hydrates both in `onMounted`, and calls `useSubtitleCapture(adapter, timingSource)`. You add `useSettingsStore()` + `settingsStore.hydrate()` and `useHoverToPause(adapter, () => settingsStore.hoverToPause)` here. **Do not** relocate or alter the existing phrase-card interim banners or capture wiring. The overlay wrapper / shadow-host conventions are unchanged.

`packages/extension/src/components/Sidebar.vue` (Story 1.5):
- The fixed-position shadow-host panel with a header (`.brand` + `.toggle` glyph button) and a body (filter checkbox + messages + list/empty). You add a `⚙` button to the header (sidebar-open only) and a `showSettings` view swap in the body. The existing `currentVideoOnly` checkbox (`@change` → `uiStore.setCurrentVideoOnly`) is the **exact precedent** for wiring the controlled Reka `Switch` to `settingsStore.setHoverToPause`. CSS Modules (`<style module>`) dark conventions to match.

`packages/extension/src/stores/ui.ts` + `lib/storage/ui-state.ts` + `ui-state-repository.ts` (Story 1.5):
- The **layering template** to copy for settings: `ui-state.ts` (type/version/default) → `ui-state-repository.ts` (WXT `defineItem('local:ui', { fallback, version, migrations: {} })`, `getState`/`setState`) → `ui.ts` (Pinia store: `hydrate` + mutators with fire-and-forget `persist()` and a logging `.catch`). Reproduce this 1:1 as `settings.ts` / `settings-repository.ts` / `stores/settings.ts` against `local:settings`.

`packages/extension/src/stores/ui.test.ts` (Story 1.5):
- The unit-test template for `settings.test.ts`: `vi.mock` the repository, `setActivePinia(createPinia())`, assert `hydrate()` reads the ref from `repo.getSettings`, and `setHoverToPause(true)` sets the ref and persists the full `{ hover_to_pause }` payload via `repo.setSettings`.

### Hover-to-pause design — the load-bearing decisions

- **Event delegation, not container listeners (robustness):** YouTube recreates the caption window/line elements as captions roll, so binding `mouseenter`/`mouseleave` to a captured container element would silently break when the element is replaced. Use document-level `mouseover`/`mouseout` + `adapter.isWithinSubtitle(target)` with an `insideSubtitle` flag and a `relatedTarget` check on leave — the standard delegated hover pattern, immune to caption-DOM churn. This is consistent with how `use-subtitle-capture` already reaches the caption area only through the adapter.
- **`pausedByHover` guard (AC 4 correctness):** only resume on leave if hover is what paused it. Captured at **enter** time: pause+set the flag only when `enabled() && !adapter.isPaused()`. So (a) a user-paused video is never auto-resumed, and (b) entering while OFF sets no flag, so a later toggle-ON-then-leave won't spuriously resume.
- **Immediate effect (AC 5) is free at pointer events, explicit only for the ON→OFF-while-paused edge:** because `enabled()` is read at every `mouseover`/`mouseout`, flipping the toggle changes the next hover's behavior with no re-mount. The **one** case the pointer events don't cover is flipping OFF *while currently hover-paused and still inside the area* — handle that with a `watch` on `settingsStore.hoverToPause` (in `App.vue` or inside the composable) that resumes + clears `pausedByHover` on ON→OFF. Everything else needs no watcher.
- **300 ms (NFR2) is met by construction:** synchronous `adapter.pause()` in the handler. No timer, so no risk of missing the budget; do not add a debounce (it would add latency and risk blowing 300 ms on slow frames).
- **Typed-failure / graceful degradation (§4.9):** `pause`/`play` return `false` when the `<video>` is absent and `isPaused()` returns `true` (≈ "not playing") for an absent player, so the composable no-ops safely on a YouTube layout change — never throwing, never blocking capture or the sidebar (NFR9, NFR11).

### Storage & state design (AC 6) — DD §4.4/§4.5, A-12, T-25, T-26

- **Three `local:*` items now:** `local:cards` (1.4), `local:ui` (1.5), and the new `local:settings` (this story) — separate items with separate lifecycles. `local:settings` is the only one that later (3.7) syncs to the cloud `profiles` row; `local:ui` never syncs (it's not a profile column — DD §6); `local:cards` maps 1:1 to `POST /cards` (Epic 3). Keep them separate so the Epic 3 sync work stays clean.
- **Schema versioning** reuses the WXT lazy-migration approach (T-25): `defineItem({ version: 1, migrations: {} })` migrates on first `getValue()`, before the store reads — same migrate-before-read guarantee as cards/UI (A-12, DD §4.5). Version bumps when 2.4 adds `native_language`.
- **Repository → store → UI layering** (DD §4.4/§4.5) holds exactly as for cards/UI: only `settings-repository.ts` imports `wxt/storage`; the `settings` store calls it; `Sidebar.vue` calls the store. Local reads/writes go **direct from the content-script store** (no background-worker broker) — T-26 (the broker is for auth tokens, not non-secret local state).

### Reka UI — first primitive, shadow-DOM note (DD-02, DD-03, DD §9)

- `reka-ui@^2.0.0` is already a dependency (unused until now). Import per-component (`import { SwitchRoot, SwitchThumb } from 'reka-ui'`) — tree-shakeable, no barrel concerns (DD-02). The `Switch` is a single button: **it does not portal**, so the no-`Teleport`/no-portal rule (DD-03, A-03, T-9) is satisfied with zero configuration here. The portal concern only bites the later modal/select primitives (first-run prompt, delete confirmation, language selector) — out of scope this story.
- **Controlled binding** (`:model-value` + `@update:model-value="settingsStore.setHoverToPause"`), not `v-model`: the settings store is the source of truth and each change must persist immediately — identical intent to the Story 1.5 `currentVideoOnly` checkbox. Reka exposes `[data-state="checked"|"unchecked"]` on `SwitchRoot`/`SwitchThumb` — style the on/off visuals from those in CSS Modules (Reka ships unstyled, DD-07). *(Verified against Reka UI v2 docs: `SwitchRoot`/`SwitchThumb`, `model-value`/`update:model-value`, `data-state` attributes — 2026-06.)*
- This story is a good place to validate Reka behaves correctly inside the shadow root (DD §9 lists "Reka UI shadow-DOM behavior" as a risk to confirm early). Expected to work for `Switch`; confirm in Task 7.

### Plain-text / XSS, styling, glyphs (carried-forward invariants)

- No user-generated content is rendered in this story's UI (the settings panel is all static labels) — the NFR15 plain-text invariant isn't exercised here, but keep using `{{ }}` for any text and never `v-html`.
- Glyphs over icon deps (DD-08/A-10): use a `⚙` glyph for the settings button; do **not** pull in `lucide-vue-next` (still installed, still unused).
- CSS Modules in the shadow root (DD-07); match `Sidebar.vue`'s dark conventions. No global styles, no utility framework.

### File structure for this story

```
packages/extension/src/
├── lib/storage/
│   ├── settings.ts                    (NEW — Settings type, version, default { hover_to_pause: false })
│   └── settings-repository.ts         (NEW — WXT storage.defineItem 'local:settings'; getSettings/setSettings)
├── stores/
│   ├── settings.ts                    (NEW — Pinia settings store: hydrate, setHoverToPause)
│   └── settings.test.ts               (NEW — settings store tests, repo mocked)
├── lib/capture/
│   └── use-hover-to-pause.ts          (NEW — pause on subtitle-area enter, resume on leave; pausedByHover guard)
├── lib/adapters/
│   ├── video-player-adapter.ts        (UPDATE — add pause()/play()/isPaused() to the interface)
│   └── youtube-player-adapter.ts      (UPDATE — implement pause()/play()/isPaused())
├── components/
│   └── Sidebar.vue                    (UPDATE — ⚙ header button + settings view with Reka Switch)
└── entrypoints/content/
    └── App.vue                        (UPDATE — hydrate settings store, call useHoverToPause)
```
No backend or `shared/` changes. No new runtime dependencies (`reka-ui` is already a dep and is **first used** here). WXT `storage` + Pinia already present.

### Project Structure Notes

- Additive within the Story 1.2–1.5 layout. The new `local:settings` item parallels `local:ui`/`local:cards`; the new `settings` store parallels `ui`/`phrases` — same repository→store→UI layering, same no-semicolon / no-`any` TS style as the existing `lib/`, `stores/`, and `entrypoints/` files. Platform boundary holds: the settings store, repository, and `useHoverToPause` are platform-agnostic; only the adapter (extended with `pause`/`play`/`isPaused`) and `isWithinSubtitle` touch YouTube.
- `useHoverToPause` is co-located with `use-subtitle-capture` under `lib/capture/` (both are subtitle-area interaction composables driven by the adapter). A separate `lib/player/` folder is an acceptable alternative but unnecessary — keep file count low.

### Testing standards (DD-11)

- Vitest only; `environment: 'node'`, `include: ['src/**/*.test.ts']` (the new `settings.test.ts` is auto-picked). **Unit-test the pure/store logic only:** the `settings` store `hydrate`/`setHoverToPause` (repository mocked with `vi.mock`, fresh Pinia) — mirroring `ui.test.ts`.
- **Not** unit-tested (manual via Task 7, per DD-11): `settings-repository.ts` (thin `wxt/storage` pass-through — keep it thin so there's no logic to test), the adapter `pause`/`play`/`isPaused` (DOM-coupled), and `Sidebar.vue`/`App.vue` (Vue components are **skip** per DD-11).
- **Update (mvp-code-qa, considerations T-28):** `use-hover-to-pause.ts` **is** now unit-tested (`use-hover-to-pause.test.ts`), as is its Story 1.2 sibling `use-subtitle-capture.ts` (`use-subtitle-capture.test.ts`). Both reach the page only through the `VideoPlayerAdapter` seam plus `window`/`document` listener registration, so a `src/test-utils/mount-composable.ts` harness (no-op renderer + stubbed `window`/`document` + mocked adapter) exercises their guard/delegation/timing logic **without** simulating YouTube's live DOM — a deliberate, documented relaxation of the original "manual-only" stance (DD-11 Refinement). The Task 7 live check still owns real event-dispatch / `relatedTarget` / `Selection` geometry.
- Run `pnpm --filter extension typecheck` and `pnpm --filter extension test` before marking done — both gate CI. Existing tests (22/22 across 4 files at baseline) plus the new settings-store cases must pass; `pnpm --filter extension build` must emit `chrome-mv3` with the settings-panel styles in `content.css`.

### Previous story intelligence (Stories 1.1–1.5)

- **Layering precedent (1.4/1.5):** copy the `local:ui` trio (`ui-state.ts` / `ui-state-repository.ts` / `stores/ui.ts`) verbatim in shape for `local:settings`. Only the repository imports `wxt/storage`; the store persists fire-and-forget with a logging `.catch`; `App.vue` hydrates in `onMounted` (re-runs per `/watch` re-mount → restores on SPA nav too).
- **Adapter is owned by `App.vue`** — extend the single instance; never construct a second `YouTubePlayerAdapter`. The typed-failure boolean contract (`seekTo` → `false` on absent player) is the pattern for the new `pause`/`play`.
- **Composable discipline (1.2):** `useHoverToPause` mirrors `useSubtitleCapture` — always called, document listeners added/removed in `onMounted`/`onUnmounted`, gated through `adapter.isWithinSubtitle`, inert when no caption area. No SPA listener needed (per-`/watch` re-mount handles navigation, Story 1.1).
- **Glyphs over icons (1.3, DD-08/A-10):** `⚙`/`◀`/`▶` Unicode; do not introduce `lucide-vue-next` even though installed.
- **Shadow host tag is `say-again-ui`** (used in `App.vue`'s outside-click `composedPath` check) — settings-panel clicks are inside the host, so they won't trip the phrase-card outside-click dismiss. Don't rename the host.
- **WXT storage** (`^0.19.0`): `defineItem` requires `fallback` when versioned — use `fallback: SETTINGS_DEFAULT`.
- **Firefox `world:MAIN` caveat (deferred-work.md)** is unrelated to this story — hover-to-pause uses no main-world script. No action here.

### References

- Story ACs & user story [Source: _bmad-output/planning-artifacts/epics.md#Story 1.6]
- Hover-to-pause: pause on enter / resume on leave, 300 ms [Source: epics.md#FR4, #FR5, #NFR2]; [Source: docs/mvp/srs.md#4.2, #5 Performance, #AC-13, #AC-14, #AC-62]
- Settings panel from sidebar, immediate effect, persistence, default Off [Source: epics.md#FR27, #UX-DR7]; [Source: docs/mvp/srs.md#4.6 (settings table: Hover-to-pause / Off)]
- Settings store (native language + hover-to-pause), repository abstraction, schema versioning [Source: docs/mvp/dd.md#4.4, #4.5]; [Source: epics.md#A-12]
- VideoPlayerAdapter interface + typed-failure contract (basis for `pause`/`play`/`isPaused`) [Source: docs/mvp/dd.md#4.2]; [Source: packages/extension/src/lib/adapters/video-player-adapter.ts, .../youtube-player-adapter.ts]
- Reka UI for primitives (Switch), behavior/accessibility only [Source: docs/mvp/dd.md#DD-02]; inline overlays, no teleport/portal [Source: docs/mvp/dd.md#DD-03], [Source: epics.md#A-03], [Source: docs/mvp/considerations.md#T-9]
- CSS Modules in the shadow root [Source: docs/mvp/dd.md#DD-07]; glyphs over icon deps [Source: docs/mvp/dd.md#DD-08], [Source: epics.md#A-10]
- Non-blocking / never freeze UI / graceful degradation [Source: epics.md#NFR6, #NFR9, #NFR11]; [Source: docs/mvp/dd.md#4.9]
- Local-direct store access (no broker for non-secret local state); WXT lazy migration vs DD startup pass [Source: docs/mvp/considerations.md#T-25, #T-26]
- Settings are device-local this story; cloud profile sync is later (online-only / read-only-offline) [Source: docs/mvp/dd.md#4.7, #6]; [Source: docs/mvp/considerations.md#T-15]
- Native language + first-run prompt are Story 2.4 (deferred) [Source: epics.md#Story 2.4, #FR28]
- Testing strategy (stores/pure logic unit-tested; DOM/components manual/skip) [Source: docs/mvp/dd.md#DD-11]
- Existing code at baseline [Source: packages/extension/src/entrypoints/content/App.vue, .../components/Sidebar.vue, .../stores/ui.ts, .../lib/storage/ui-state.ts, .../lib/storage/ui-state-repository.ts, .../lib/capture/use-subtitle-capture.ts, .../lib/adapters/video-player-adapter.ts, .../lib/adapters/youtube-player-adapter.ts]

## Dev Agent Record

### Agent Model Used

claude-opus-4-8 (BMAD create-story workflow); claude-opus-4-8 (BMAD dev-story workflow)

### Debug Log References

- `pnpm --filter extension typecheck` — clean.
- `pnpm --filter extension test` — 25/25 passing across 5 files (22 baseline + 3 new `settings.test.ts` cases).
- `pnpm --filter extension build` — emits `chrome-mv3`; `content.css` (3.68 kB) contains the settings-panel + Switch styles (`switchRoot`/`switchThumb` with `[data-state=checked]` rules verified in the bundle).
- **mvp-code-qa follow-up:** added `use-hover-to-pause.test.ts` (6 cases) + `use-subtitle-capture.test.ts` (9 cases) on the shared `mount-composable.ts` harness (considerations T-28). `pnpm --filter extension test` — **45/45 passing across 7 files**; `tsc --noEmit` clean.

### Completion Notes List

- **Tasks 1–6 complete; Task 7 (manual YouTube verification) is pending Lev** — it is YouTube-DOM-dependent and explicitly "performed by Lev". The story is held at `in-progress` until Lev runs the Task 7 checklist; it moves to `review` only after he confirms (mirroring the Story 1.5 precedent where Task 7 was checked after Lev verified it).
- **Storage layer (Task 1):** new `local:settings` WXT item via `settings-repository.ts` (the only `wxt/storage` importer for settings), shape `{ hover_to_pause: boolean }`, version 1, `SETTINGS_DEFAULT.hover_to_pause = false` (Off default, AC 1). Scoped to `hover_to_pause` only — `native_language` is forward-compat for Story 2.4 (version bump + migration to fill `native_language: null`), documented in `settings.ts`. Kept separate from `local:ui`/`local:cards` (distinct lifecycles; only settings later syncs to the cloud `profiles` row in 3.7).
- **Settings store (Task 2):** `stores/settings.ts` mirrors the `ui` store 1:1 — `hydrate()` reads the ref from the repo; `setHoverToPause()` sets the ref then fire-and-forget persists the full `{ hover_to_pause }` record with a logging `.catch` (toggle flips instantly, AC 5; write is non-secret local state, no UI blocking). Store calls the repository only; reads/writes go direct from the content-script store (no background broker — T-26).
- **Adapter (Task 3):** added `pause()`/`play()`/`isPaused()` to the `VideoPlayerAdapter` interface and the YouTube impl, following `seekTo`'s typed-failure shape — commands return `false` when no `<video>`; `isPaused()` returns `true` for an absent player (≈ "not playing"). Reused the existing `isWithinSubtitle` seam for hover-area detection — no new caption methods.
- **`useHoverToPause` composable (Task 4):** document-level `mouseover`/`mouseout` event delegation (robust to YouTube recreating caption line elements), gated through `adapter.isWithinSubtitle` with an `insideSubtitle` flag and a `relatedTarget` leave-check. Pauses synchronously on enter only when `enabled() && !adapter.isPaused()`, setting `pausedByHover` (the AC-4 resume guard — never resumes a user-paused video). No timer/debounce, so the 300 ms budget (NFR2/AC 3) is met by construction. `enabled` is a getter, re-read at each pointer event → immediate effect (AC 5).
- **Design choice for the ON→OFF-while-paused edge (AC 5):** handled with a `watch(enabled)` **inside the composable** (resumes + clears `pausedByHover` on ON→OFF), keeping `App.vue` free of this concern — the spec allowed either the App.vue-side `watch` or a composable-internal one. Hence the Task 6 "App.vue-side watch" subtask is satisfied by the composable instead.
- **Settings panel UI (Task 5):** a `⚙` glyph button (sidebar-open only) in the `Sidebar.vue` header toggles an ephemeral `showSettings` ref (a plain `ref(false)`, not persisted — no AC requires remembering the view). When on, the body swaps in-place (with a `‹` back affordance) to the settings panel — no teleport/portal (DD-03), inside the existing fixed-position shadow host. The hover-to-pause control is the project's **first Reka UI primitive** (`SwitchRoot`/`SwitchThumb`), wired **controlled** (`:model-value` + `@update:model-value="settingsStore.setHoverToPause"`) so the store stays the source of truth and each change persists immediately — matching the Story 1.5 `currentVideoOnly` precedent. Switch styled from scratch in CSS Modules via the `[data-state=checked]` data-attributes (Reka ships unstyled). `Switch` is a single button → does not portal, so no `<Teleport>` concern (shadow-DOM behavior to confirm in Task 7, expected to work).
- **Wiring (Task 6):** `App.vue` now instantiates `useSettingsStore()`, hydrates it in the existing `onMounted` (alongside phrases/ui, same `.catch` discipline — restores on page load and per-`/watch` re-mount, AC 6), and calls `useHoverToPause(adapter, () => settingsStore.hoverToPause)` reusing the single adapter. Existing phrase-card capture/dismiss/Save/Replay/banner logic untouched.
- **Testing (DD-11):** only the store logic is unit-tested (`settings.test.ts`, repo mocked, fresh Pinia — `hydrate` reads the ref, `setHoverToPause` sets + persists the full payload). The repository (thin pass-through), adapter methods (DOM-coupled), `use-hover-to-pause.ts` (DOM/event-coupled, like `use-subtitle-capture.ts`), and the Vue components are manual/skip per DD-11 → covered by Task 7. **(Superseded for the composables on mvp-code-qa — see §Testing standards Update and considerations T-28: `use-hover-to-pause.ts` and `use-subtitle-capture.ts` are now unit-tested via the adapter-seam harness; the adapter impls and Vue components remain manual/skip.)**

### File List

**New:**
- `packages/extension/src/lib/storage/settings.ts`
- `packages/extension/src/lib/storage/settings-repository.ts`
- `packages/extension/src/stores/settings.ts`
- `packages/extension/src/stores/settings.test.ts`
- `packages/extension/src/lib/capture/use-hover-to-pause.ts`

**New (mvp-code-qa follow-up — composable unit tests, considerations T-28):**
- `packages/extension/src/test-utils/mount-composable.ts` (shared no-op-renderer mount harness)
- `packages/extension/src/lib/capture/use-hover-to-pause.test.ts`
- `packages/extension/src/lib/capture/use-subtitle-capture.test.ts` (covers the Story 1.2 composable)

**Modified:**
- `packages/extension/src/lib/adapters/video-player-adapter.ts` (added `pause()`/`play()`/`isPaused()` to the interface)
- `packages/extension/src/lib/adapters/youtube-player-adapter.ts` (implemented `pause()`/`play()`/`isPaused()`)
- `packages/extension/src/components/Sidebar.vue` (⚙ header button + settings view swap with the Reka Switch + styles)
- `packages/extension/src/entrypoints/content/App.vue` (hydrate settings store, call `useHoverToPause`)

## Change Log

| Date       | Description                                                                                     |
| ---------- | ----------------------------------------------------------------------------------------------- |
| 2026-06-20 | Implemented hover-to-pause + settings panel (Tasks 1–6): `local:settings` storage/repository/store, `pause`/`play`/`isPaused` adapter methods, `useHoverToPause` composable, settings panel with the first Reka UI Switch, App.vue wiring. 25/25 tests pass, typecheck + build clean. Task 7 (manual YouTube verification) pending Lev. |
| 2026-06-21 | mvp-code-qa: code review + composable unit tests. Added `use-hover-to-pause.test.ts` (6) and `use-subtitle-capture.test.ts` (9) on a shared `mount-composable.ts` harness — a documented relaxation of DD-11's manual-only stance for adapter-seam composables (considerations T-28; DD-11 Refinement). Also reused `FREE_CARD_LIMIT` in the Sidebar counter text. 45/45 tests pass, `tsc --noEmit` clean. |
