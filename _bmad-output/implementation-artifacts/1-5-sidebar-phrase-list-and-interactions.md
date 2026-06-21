---
baseline_commit: b531f9b
---

# Story 1.5: Sidebar — Phrase List & Interactions

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want to open a sidebar panel while watching YouTube to see my saved phrases in reverse-chronological order, replay any of them, delete ones I no longer want, and filter to the current video,
so that I can manage my collection without leaving YouTube.

## Acceptance Criteria

1. **Given** the extension is loaded on a YouTube watch page, **When** I click the "▶" toggle button in the "SayAgain" header, **Then** the sidebar panel opens or closes; the open/closed state is persisted in `chrome.storage.local` and restored on the next page load or SPA navigation. (FR12, UX-DR2, UX-DR11)

2. **Given** no phrases are saved, **When** the sidebar is open, **Then** it shows the empty state message: "Select a subtitle phrase to save it here." (UX-DR2)

3. **Given** phrases are saved, **When** the sidebar is open, **Then** cards appear in reverse-chronological order (most recent first); each card shows: phrase text (bold, plain text), source video title (truncated, secondary style), a "▶ Play" button, and a "×" delete button. (FR8, UX-DR2, NFR15)

4. **Given** the sidebar is open, **When** I press "▶ Play" on a card captured from the current video, **Then** the video seeks to the phrase timestamp (within ±1 second) and resumes playback within 1 second. (FR6, NFR3)

5. **Given** the sidebar is open, **When** I press "▶ Play" on a card from a different video, **Then** the UI gives a brief indication that the page will reload, then navigates to that video at the correct timestamp via `window.location.href` (full page reload). (FR6, UX-DR12, T-10)

6. **Given** the sidebar is open, **When** I press "×" on a card, **Then** the card is permanently deleted from `chrome.storage.local` and immediately removed from the list. (FR9)

7. **Given** the "Current video only" toggle is ON, **When** the sidebar is open, **Then** only cards captured from the currently playing video are shown. (FR12)

8. **Given** "Current video only" is ON and the user navigates to a different YouTube video via SPA navigation, **When** the URL changes, **Then** the sidebar list automatically updates to show only cards for the new video, without a page reload. (FR12)

## Tasks / Subtasks

- [x] **Task 1: Add a `remove` to the cards repository** (AC: 6) — DD §4.5
  - [x] In `packages/extension/src/lib/storage/cards-repository.ts`, add `export async function remove(id: string): Promise<void>` using the same read-modify-write pattern as `add`: `const cards = await cardsItem.getValue(); await cardsItem.setValue(cards.filter((c) => c.id !== id))`. Deleting an id that is absent is a no-op (filter leaves the array unchanged) — idempotent, mirroring the DD §4.7 "delete already-absent = success" intent (relevant later for the Epic 3 outbox; harmless here).
  - [x] Keep this module the **only** importer of `wxt/storage` for cards (DD §4.5). No new branching logic — it stays a thin pass-through, manual-tested via Task 7 (the store logic above it is what gets unit-tested).

- [x] **Task 2: Extend the Phrases store — `remove`, reverse-chronological getter, current-video filter** (AC: 3, 6, 7) — DD §4.4
  - [x] In `packages/extension/src/stores/phrases.ts` add `async function remove(id: string)`: `await repo.remove(id)` then `cards.value = cards.value.filter((c) => c.id !== id)` — await the repository write before mutating in-memory state so the UI never shows a delete that didn't persist (mirrors the `save` write-then-reflect discipline).
  - [x] Add a **computed** `byNewest` that returns `cards` sorted reverse-chronologically by `created_at` (ISO 8601 strings sort lexicographically, so `b.created_at.localeCompare(a.created_at)` is correct and needs no `Date` parsing). Cards are already prepended newest-first by `repo.add`, but this getter is the **defensive source of truth** for display order (AC 3) so the list is correct regardless of stored order or a future hydrate that returns a different order.
  - [x] Add a **getter factory** `cardsForVideo(videoId: string)` (a computed-returning function, or a plain function over `cards.value`) that returns `byNewest` filtered to `c.video_id === videoId`. This is the current-video filter (AC 7); keep it a pure selection over the store so it is unit-testable (the current video id is supplied by the caller — the store stays platform-agnostic and never reads the DOM).
  - [x] Return `{ cards, byNewest, cardsForVideo, hydrate, save, remove }`. Do **not** add the 100-card limit or remaining-count here — that is **Story 1.7**.

- [x] **Task 3: UI-state repository + UI store (sidebar open + current-video-only, persisted)** (AC: 1, 7, 8) — DD §4.4, §4.5, A-12
  - [x] Create `packages/extension/src/lib/storage/ui-state.ts` exporting the persisted UI-state shape and version:
    ```ts
    export interface UiState {
      sidebar_open: boolean
      current_video_only: boolean
    }
    export const UI_STATE_SCHEMA_VERSION = 1
    export const UI_STATE_DEFAULT: UiState = { sidebar_open: false, current_video_only: false }
    ```
    Default `sidebar_open: false` (the panel starts collapsed — the toggle handle is still visible so it can be opened) and `current_video_only: false` (show all videos by default, per UX-DR2's "all videos" framing).
  - [x] Create `packages/extension/src/lib/storage/ui-state-repository.ts` using **WXT's `storage.defineItem`** exactly like `cards-repository.ts` (a separate item `local:ui` — **do not** fold UI state into `local:cards`): `fallback: UI_STATE_DEFAULT`, `version: UI_STATE_SCHEMA_VERSION`, empty `migrations`. Export `getState(): Promise<UiState>` (→ `getValue()`) and `setState(state: UiState): Promise<void>` (→ `setValue(state)`). Keep it the only `wxt/storage` importer for UI state.
  - [x] Create `packages/extension/src/stores/ui.ts` — a Pinia store (`defineStore('ui', ...)`) holding `sidebarOpen` and `currentVideoOnly` refs. Expose `hydrate()` (reads `repo.getState()` into both refs), `toggleSidebar()` (flip `sidebarOpen`, then persist), and `setCurrentVideoOnly(value: boolean)` (set the ref, then persist). Each mutator persists the **full** `UiState` via `repo.setState({ sidebar_open: sidebarOpen.value, current_video_only: currentVideoOnly.value })` (last-write-wins of one small record — the same shape as DD §4.7's profile sync, scaled down to local). Persisting is fire-and-forget for UI snappiness (no `await` needed before the toggle visually flips — this is non-secret UI chrome, NFR6); do not block the toggle on the write.
  - [x] **This is NOT the Settings store** (`native_language` / `hover_to_pause` — Story 1.6 / Epic 2). UI panel state is its own concern; keep it separate so 1.6's settings work doesn't collide.

- [x] **Task 4: Build `Sidebar.vue`** (AC: 1, 2, 3, 4, 5, 6, 7) — DD §4.8, UX-DR2, UX-DR11, UX-DR12, DD-03, DD-07
  - [x] Create `packages/extension/src/components/Sidebar.vue`. Props: `defineProps<{ adapter: VideoPlayerAdapter }>()` (the single `YouTubePlayerAdapter` instance is owned by `App.vue` and passed down — do **not** construct a second adapter). Use `usePhrasesStore()` and `useUiStore()` directly inside `<script setup>` (Pinia stores are global to the per-mount instance; both resolve against the Pinia created in `content/index.ts`).
  - [x] **Positioning (DD-03 — no teleport):** render the panel **inline inside the shadow host** using `position: fixed` anchored to the right edge of the viewport (e.g. `top`/`right`/`bottom` with a fixed `width`). Do **not** insert into YouTube's `#secondary` column and do **not** use `<Teleport>` or any Reka UI portal. The panel root needs `pointer-events: auto` (the `App.vue` overlay wrapper is `pointer-events: none` so clicks pass through everywhere else — children opt back in, exactly like `PhraseCard`). Give it a sensible `z-index` within the host. The overlay (not DOM-docked) approach is the intended design under DD-03 — not a compromise (see Dev Notes).
  - [x] **Header + toggle (AC 1, UX-DR2/UX-DR11):** always render a compact header showing the "SayAgain" label and a "▶" toggle button (a Unicode glyph — **stay with glyphs, no icon dependency**, per the 1.2/1.3 precedent and DD-08/A-10; `lucide-vue-next` is available but unused so far — don't introduce it here). Clicking the toggle calls `uiStore.toggleSidebar()`. When `sidebarOpen` is **false**, render only the collapsed header/handle (so the panel can be reopened); when **true**, render the full body (filter toggle + list / empty state). The "▶" affordance must remain visible in **both** states.
  - [x] **Empty state (AC 2):** when the visible list is empty, show exactly `Select a subtitle phrase to save it here.` Render it as static text.
  - [x] **Card list (AC 3):** `v-for` over the visible list (see filter below) keyed by `card.id`. Each row: `phrase_text` (bold, prominent) via `{{ }}` interpolation; `video_title` (secondary/gray, single-line truncated via CSS `text-overflow: ellipsis`) via `{{ }}`; a full-width "▶ Play" button; and a "×" delete button. **Never** use `v-html` for `phrase_text` or `video_title` (NFR15 — XSS into the YouTube page). Keep card markup inline in this `v-for` (a separate `SidebarCard.vue` child is an acceptable refactor but not required — fewer files is fine here).
  - [x] **Current-video filter (AC 7):** compute the current video id once from `props.adapter.getCurrentVideoInfo().videoId` (the app re-mounts per `/watch` SPA navigation, so this re-reads the new video on each navigation — see Dev Notes "How AC 8 is satisfied"). The visible list = `uiStore.currentVideoOnly ? phrasesStore.cardsForVideo(currentVideoId) : phrasesStore.byNewest`.
  - [x] **"Current video only" toggle:** a simple, accessible control (a labeled native `<input type="checkbox">` or an ARIA `role="switch"` button styled with CSS Modules) bound to `uiStore.currentVideoOnly` via `uiStore.setCurrentVideoOnly(...)`. **Do not** introduce the Reka UI `Switch` here — the first Reka Switch is the hover-to-pause control in **Story 1.6**; keeping this a plain control avoids pre-empting that styling decision. (If you prefer to validate Reka's shadow-DOM behavior early per DD §9, a portal-less Reka `Switch` is allowed — but it is optional and must render inline, no teleport.)
  - [x] **Play handler (AC 4, 5):** compute `isCurrentVideo = props.adapter.getCurrentVideoInfo().videoId === card.video_id`.
    - *Same video (AC 4):* call `props.adapter.seekTo(card.timestamp_seconds)`. On `false` (player absent), show a brief non-blocking error message **in the sidebar** (the sidebar is the permanent home for these per DD §4.9) — a `ref` + ~3 s auto-hide timer, mirroring `App.vue`'s `replayError` discipline (clear on unmount). Do **not** reload for a same-video card.
    - *Different video (AC 5):* set a brief `navigatingAway` hint ref (copy like "Loading the saved video…"), then call `props.adapter.navigateTo(card.video_url, card.timestamp_seconds)` on the next frame (`requestAnimationFrame` or a ~200 ms `setTimeout`) so the hint paints before the reload. `navigateTo` already branches same-vs-cross internally and does `window.location.href` with the `t=` param for a different id (Story 1.2 left it implemented; this story is what finally **uses** it — remove its stale `// Cross-video navigation wired in Story 1.5` comment, it's wired now). The hint is necessarily brief because the reload discards the page (UX-DR12, T-10) — that's expected.
  - [x] **Delete handler (AC 6):** call `await phrasesStore.remove(card.id)`; the reactive list updates automatically when the in-memory array changes. No confirmation dialog — AC 6 specifies immediate permanent deletion (the DD-02 "delete confirmation" primitive is a general note, not a 1.5 requirement; do not add one here). On a write rejection (`try/catch`), show the same kind of brief non-blocking sidebar error and leave the card in place.
  - [x] **Styling:** CSS Modules (`<style module>`), injected into the shadow root (DD-07) — match the existing `PhraseCard.vue` / `App.vue` style conventions (dark panel, system font stack). No utility framework, no global styles.

- [x] **Task 5: Wire `Sidebar` + UI-store hydrate into `App.vue`** (AC: 1, 4, 5, 6, 7, 8)
  - [x] In `packages/extension/src/entrypoints/content/App.vue`, import `Sidebar` and `useUiStore`; instantiate `const uiStore = useUiStore()`; call `uiStore.hydrate()` in the existing `onMounted` (alongside `phrasesStore.hydrate()`). Render `<Sidebar :adapter="adapter" />` inside the overlay wrapper, as a sibling of the existing `PhraseCard` block (the wrapper already provides the full-viewport `position: fixed; inset: 0; pointer-events: none` host).
  - [x] To avoid a brief "closed→open" flash before `uiStore.hydrate()` resolves, the sidebar defaults `sidebarOpen: false` and only opens once hydrate restores a persisted `true` — starting closed means no flash either way (the panel simply appears open after hydrate if it was open before). No extra gating needed given the closed default; note this in Dev Notes.
  - [x] **Do not relocate the existing phrase-card interim banners** (`degraded` "Subtitles not detected", `replayError`, `saved`/`saveError`) into the sidebar this story. They must work when the **sidebar is closed** (the phrase card is independent of sidebar state), so they stay inline on the overlay. **Update their code comments** from "final home is the sidebar (Story 1.5, DD §4.9)" to note the deliberate decision that phrase-card feedback stays inline (works with the sidebar collapsed), while the **sidebar now carries its own** non-blocking messages for sidebar-originated actions (replay/delete). Record this decision (Dev Notes "Scope: which messages move").
  - [x] Do **not** add an SPA-navigation listener in `App.vue` or the stores — the per-`/watch` re-mount from Story 1.1 (`content/index.ts`) already re-runs `onMounted` (re-hydrate + re-read current video) on each navigation. That re-mount is exactly what makes AC 8 work (see Dev Notes).

- [x] **Task 6: Unit tests (Vitest)** (AC: 3, 6, 7) — DD-11 (~70% for stores + pure logic)
  - [x] Extend `packages/extension/src/stores/phrases.test.ts` (repo mocked via `vi.mock`, `setActivePinia(createPinia())`):
    - `remove(id)` calls `repo.remove` and drops the card from in-memory `cards`; removing an absent id leaves `cards` unchanged.
    - `byNewest` returns cards sorted by `created_at` descending regardless of insertion order (seed out-of-order `created_at` values and assert the order).
    - `cardsForVideo(videoId)` returns only cards whose `video_id` matches, still in `byNewest` order.
    Use a small `StoredCard` factory in the test for fixtures (vary `id`, `video_id`, `created_at`).
  - [x] Create `packages/extension/src/stores/ui.test.ts` (repo mocked, fresh Pinia): `hydrate()` populates `sidebarOpen`/`currentVideoOnly` from `repo.getState`; `toggleSidebar()` flips `sidebarOpen` and calls `repo.setState` with the full current `UiState`; `setCurrentVideoOnly(true)` sets the ref and persists. Assert the persisted payload shape (`{ sidebar_open, current_video_only }`).
  - [x] The storage-coupled repositories (`cards-repository.ts` `remove`, `ui-state-repository.ts`) and `Sidebar.vue` (DOM/Vue-coupled, and components are **skip** per DD-11) are **not** unit-tested — they are exercised by Task 7 manual verification. Keep the repositories thin pass-throughs so there is no logic to test there.
  - [x] `pnpm --filter extension test` and `pnpm --filter extension typecheck` must both pass (existing 15 tests + the new store tests). Both gate CI. (Verified: 22/22 tests pass across 4 files; typecheck clean; build emits `chrome-mv3` with sidebar styles in `content.css`.)

- [x] **Task 7: Manual verification on YouTube** (AC: 1–8) — DD-11 *(performed by user Lev on 2026-06-20; all checks passed.)*
  - [x] Build (`pnpm --filter extension build`), load unpacked in Chrome; on a `/watch` video with captions ON, save 2–3 phrases (Story 1.4). Open the sidebar via the "▶" toggle → cards appear **newest-first**, each showing phrase (bold), truncated video title, full-width "▶ Play", and "×" (AC 3). Toggle closed → only the collapsed handle remains; reload the page → the sidebar is restored to its last open/closed state (AC 1). Confirm via DevTools → Application → Extension storage that `local:ui` holds `{ sidebar_open, current_video_only }`.
  - [x] Empty state (AC 2): on a fresh profile / after deleting all cards, the open sidebar shows exactly "Select a subtitle phrase to save it here."
  - [x] Same-video Play (AC 4): press "▶ Play" on a card from the current video → seeks to ~the phrase moment (±1 s) and resumes, effectively instant (within NFR3's 1 s). Force the failure branch (e.g. temporarily make `seekTo` return `false`) → a brief non-blocking error appears **in the sidebar**, no console throw.
  - [x] Cross-video Play (AC 5): press "▶ Play" on a card saved from a **different** video → a brief "loading" hint shows, then the page reloads to that video at the saved timestamp (note: a pre-roll ad may appear — T-10, expected).
  - [x] Delete (AC 6): press "×" → the card disappears immediately and is gone from `local:cards` in storage; it stays gone after reload.
  - [x] Current-video filter (AC 7, 8): turn "Current video only" ON → only the current video's cards show. SPA-navigate (click a recommended video, no manual reload) to another `/watch` video that also has saved cards → the list **auto-updates** to the new video's cards with the toggle still ON, no page reload (AC 8). Reload the page → the toggle state is restored (it was persisted).
  - [x] XSS spot-check (NFR15): a card whose phrase/title contains `<`, `&`, or quotes renders as literal text in the sidebar — no markup is interpreted.

## Dev Notes

### What this story IS and IS NOT

**IS:** the saved-phrase **sidebar** on the YouTube watch page — a collapsible panel (open/closed state persisted in `chrome.storage.local`), the reverse-chronological card list with per-card **Replay** (same-video seek **and** cross-video reload) and permanent **Delete**, the **"Current video only"** filter that auto-updates on SPA navigation, and the empty state. It adds a `remove` to the cards repository + Phrases store, a sorted/filtered display getter, and a small persisted **UI store** (sidebar open + filter). The sidebar is also where sidebar-originated non-blocking messages live (DD §4.9).

**IS NOT (deferred — do not implement):**
- **Remaining-card counter + 100-card limit pre-check + limit-reached notice** — **Story 1.7**. No count display, no save gate here.
- **Hover-to-pause + the Settings panel (native language, Reka Switch)** — **Story 1.6 / Epic 2** (a separate `local:settings` item and the Settings store). This story's UI store is panel state only.
- **Translation rendering / pending indicator on sidebar cards** — **Epic 2**. Cards store `translation: null`, `translation_status: 'pending'` (Story 1.4); the sidebar shows phrase + title only this story — do **not** render translation or a pending badge yet.
- **"Create account / Sign in" nudge, Upgrade button** — **Epic 3 / 4** (DD-09). Not in the sidebar this story.
- **Cloud sync / outbox / `DELETE /cards/:id`** — **Epic 3**. Delete is local-only (`chrome.storage.local`); no backend, no `shared/` change, no network.
- **Delete confirmation dialog** — AC 6 is immediate permanent deletion. The DD-02 "delete confirmation" primitive is a general capability note, not a 1.5 requirement — do not add a dialog.
- **Relocating the phrase-card's interim banners** (`degraded` / `replayError` / `saved`) into the sidebar — deliberately kept inline (they must work with the sidebar closed). See "Scope: which messages move".

### Current state of the files you will touch — READ THESE FIRST

`packages/extension/src/lib/storage/cards-repository.ts` (Story 1.4):
- WXT `storage.defineItem<StoredCard[]>('local:cards', { fallback: [], version: CARDS_SCHEMA_VERSION, migrations: {} })`; exports `getAll()` and `add(card)` (prepend newest-first). You add `remove(id)` with the same read-modify-write shape. The module is the **only** `wxt/storage` importer for cards — keep it so.

`packages/extension/src/stores/phrases.ts` (Story 1.4):
- `defineStore('phrases', ...)` with `cards = ref<StoredCard[]>([])`, `hydrate()` (`cards.value = await repo.getAll()`), `save(phrase, info)` (build → `await repo.add` → prepend). You add `remove`, the `byNewest` computed, and `cardsForVideo(videoId)`. Keep all storage access going through `repo` (DD §4.4/§4.5) — the store never imports `wxt/storage`.

`packages/extension/src/entrypoints/content/App.vue` (Stories 1.2–1.4):
- Owns the single `adapter = new YouTubePlayerAdapter()` and `phrasesStore = usePhrasesStore()`; `onMounted` already calls `phrasesStore.hydrate()` and wires Esc/outside-click dismiss. The overlay wrapper is `position: fixed; inset: 0; pointer-events: none; z-index: 0` — your `<Sidebar>` renders inside it and opts back into `pointer-events: auto`, exactly like `PhraseCard` (which is `pointer-events: auto`, `z-index: 1`). The `onSave`/`onPlay` re-entry guards and the interim `saved`/`saveError`/`replayError` refs (with 3 s auto-hide, cleared on unmount and on new selection via `watch(selectedPhrase)`) are the **pattern to mirror** for the sidebar's own error/hint refs. Pass the existing `adapter` to `<Sidebar :adapter="adapter" />` — do not construct another.

`packages/extension/src/lib/adapters/youtube-player-adapter.ts` (Stories 1.2/1.3):
- `seekTo(timestamp): boolean` — `true` = seeked, `false` = no `<video>` element (DD §4.2 typed-failure contract). Use it for same-video sidebar Play and branch on the boolean for the error message.
- `navigateTo(url, timestamp): void` — **already implemented**: same `v` id → `this.seekTo(timestamp)`; different id → `window.location.href` of the dest URL with `t=floor(timestamp)`. Use it for cross-video Play. Its `// Cross-video navigation wired in Story 1.5` comment is now fulfilled — remove/trim it.
- `getCurrentVideoInfo(): VideoInfo` — `{ platform, videoId, videoTitle, videoUrl }`, reads `location` at call time. Use `.videoId` for the current-video filter and the same-vs-cross-video Play decision.

`packages/extension/src/entrypoints/content/index.ts` (Story 1.1):
- Creates the Pinia instance per mount and **re-mounts the whole Vue app on every `/watch` SPA navigation** (`wxt:locationchange` → `removeUi()` + `mountUi()`). This re-mount is the mechanism behind AC 8 (below). `usePhrasesStore()` / `useUiStore()` resolve against the per-mount Pinia — do not create another Pinia.

`packages/extension/src/components/PhraseCard.vue` (Story 1.2):
- The styling/`$emit` precedent for the new sidebar markup (CSS Modules in the shadow root, glyph buttons `▶`/`×`, `{{ }}` interpolation for user text). **No change needed** to this component this story.

### How AC 8 is satisfied (current-video filter + SPA navigation) — the key design point

The Vue app **re-mounts per `/watch` SPA navigation** (Story 1.1's `index.ts`). That single fact makes AC 8 fall out for free, **without any SPA listener in this story**:
1. On navigation, `removeUi()` + `mountUi()` rebuild the app; `App.vue`'s `onMounted` runs again → `uiStore.hydrate()` restores the **persisted** `current_video_only` (so an ON filter survives the re-mount), and `Sidebar` re-reads `adapter.getCurrentVideoInfo().videoId` → the **new** video id.
2. The visible list = `currentVideoOnly ? cardsForVideo(newVideoId) : byNewest`, so with the filter ON the list now shows the new video's cards.
3. This is a Vue re-mount, **not a page reload** — satisfying AC 8's "without a page reload".

This is *why* `current_video_only` is **persisted** (Task 3), not just held in memory: an in-memory-only toggle would reset to OFF on the re-mount, and AC 8's "filter still ON after navigating" could not be observed. Persisting the sidebar-open state (AC 1) and the filter together in one `local:ui` record is the minimal way to make both ACs hold across the existing re-mount architecture. Do not try to keep the app mounted across navigation or add a reactive URL watcher — that fights the established Story 1.1 lifecycle.

### Replay from the sidebar (AC 4, 5) — reuse the adapter, branch on current-vs-cross

- **Same video** → `adapter.seekTo(card.timestamp_seconds)` directly (not `navigateTo`), so you get the `boolean` back and can surface a non-blocking sidebar error on `false` (DD §4.2/§4.9). This is the identical mechanism as the phrase-card Replay (Story 1.3); AC 4's ±1 s / ≤1 s budget is met by construction (a direct `.currentTime` write + `play()` — see Story 1.3 Dev Notes; no Performance-API instrumentation needed).
- **Cross video** → show the brief reload hint, then `adapter.navigateTo(card.video_url, card.timestamp_seconds)`. `navigateTo` already does the `window.location.href` full reload with the `t=` timestamp param (T-10: a content script cannot do smooth SPA cross-video navigation — the `isTrusted` gate; full reload is the accepted MVP behavior, and a pre-roll ad may appear). The card's `video_url` was stored at save time (Story 1.4, `getCurrentVideoInfo().videoUrl` = `https://www.youtube.com/watch?v=<id>`), so it's a clean reload target.
- The current-vs-cross decision is `adapter.getCurrentVideoInfo().videoId === card.video_id`. (We make this decision in the component to drive the hint; `navigateTo` independently makes the same same-id check internally — calling it only for the cross-video case avoids relying on its silent same-id seek and keeps the same-video error path explicit.)

### Storage & state design (AC 1, 6, 7) — DD §4.4, §4.5, A-12

- **Two separate WXT items:** `local:cards` (Story 1.4) and a **new** `local:ui`. Keep them separate — different lifecycles and shapes; folding UI chrome into the cards array would couple them and complicate the Epic 3 cloud card upload (which maps `local:cards` 1:1 to `POST /cards`). UI panel state is **device-local and never synced** (it's not in the `profiles` table — DD §6; only `native_language`/`hover_to_pause`/subscription sync). Note this so a reviewer doesn't expect UI state in the cloud.
- **Schema versioning** reuses the Story 1.4 / T-25 approach: `defineItem({ version, migrations })` runs migrations lazily on first `getValue()`, i.e. before the UI store reads — same migrate-before-read guarantee as cards (A-12, DD §4.5). `version: 1` baseline, empty `migrations`.
- **Repository → store → UI layering** (DD §4.4/§4.5) holds for UI state exactly as for cards: only `ui-state-repository.ts` imports `wxt/storage`; the `ui` store calls it; `Sidebar.vue` calls the store. Local UI reads/writes go **direct from the content-script store** (no background-worker broker) — consistent with T-26 (the broker requirement targets auth tokens, not non-secret local state).
- **Display order** is owned by the `byNewest` computed (sort by `created_at` desc), not by storage insertion order — robust against any future change to how `repo.getAll()` returns data (AC 3).

### Sidebar positioning — overlay inside the shadow host, not DOM-docked (DD-03)

- DD §4.8 / UX-DR2 describe the panel as "docked in the YouTube right column above recommendations." Under the **no-teleport / no-portal** rule (DD-03, A-03, T-9), the extension cannot insert content into YouTube's actual `#secondary` DOM and keep scoped styles — so the sidebar renders **inside our full-viewport shadow host** as a `position: fixed` panel anchored to the right edge. This is **the intended design, not a trade-off**: DOM-integrating into YouTube's layout is neither wanted nor in `docs/target/`. The panel **overlays** the right column (covers it; does not reflow YouTube's layout). The one wording nuance: "docked … above recommendations" reads as if the panel sits within the layout — the implementation overlays instead; if that bothers anyone, fix the §4.8 wording rather than the code.
- Keep the panel `pointer-events: auto` over a `pointer-events: none` overlay so it never swallows clicks meant for the player elsewhere on the page (same discipline as `PhraseCard`). Mind the host `z-index` (9997) and keep the panel above the page but coherent with the phrase card.

### Scope: which non-blocking messages move to the sidebar (DD §4.9)

DD §4.9 makes the sidebar the home for non-blocking messages, and Stories 1.2–1.4 left their interim banners ("Subtitles not detected", replay error, "Saved"/save error) inline with a comment that their "final home is the sidebar (Story 1.5)." **Decision for 1.5:** the sidebar gets its **own** message region for **sidebar-originated** actions (a failed sidebar Replay, the cross-video reload hint, a failed Delete). The **phrase-card overlay banners stay inline** — the phrase card is used independently of the sidebar (often with it collapsed), so its Save/Replay feedback must not depend on the sidebar being open. Relocating them would create a "sidebar closed → no feedback" gap and risk regressing 1.3/1.4. Update the stale "final home is the sidebar (Story 1.5)" comments in `App.vue` to state this deliberate split rather than implying a move. (Full consolidation, if ever wanted, is a later polish item — not required by any 1.5 AC.)

### Plain-text rendering — XSS (AC 3, NFR15)

- Render `phrase_text` and `video_title` with `{{ }}` interpolation only (Vue escapes to `textContent`). **Never** `v-html` for user content — the invariant from Story 1.4 carries forward. The stored strings are raw (Story 1.4 stores verbatim for the Epic 3 exact-`phrase_text` dedup key); escaping happens at render, not in storage.

### File structure for this story

```
packages/extension/src/
├── lib/storage/
│   ├── cards-repository.ts            (UPDATE — add remove(id))
│   ├── ui-state.ts                    (NEW — UiState type, version, default)
│   └── ui-state-repository.ts         (NEW — WXT storage.defineItem 'local:ui'; getState/setState)
├── stores/
│   ├── phrases.ts                     (UPDATE — remove, byNewest computed, cardsForVideo)
│   ├── phrases.test.ts                (UPDATE — remove / byNewest / cardsForVideo tests)
│   ├── ui.ts                          (NEW — Pinia UI store: hydrate, toggleSidebar, setCurrentVideoOnly)
│   └── ui.test.ts                     (NEW — UI store tests, repo mocked)
├── components/
│   └── Sidebar.vue                    (NEW — panel: header/toggle, list, empty state, filter, play/delete, errors)
├── lib/adapters/
│   └── youtube-player-adapter.ts      (UPDATE — trim the stale navigateTo "wired in 1.5" comment; no logic change)
└── entrypoints/content/
    └── App.vue                        (UPDATE — render <Sidebar>, hydrate ui store, soften interim-banner comments)
```
No backend or `shared/` changes. No new runtime dependencies (`reka-ui` and `lucide-vue-next` are already deps but are **not** used this story — glyphs + native/CSS controls only). WXT's `storage` and Pinia are already present.

### Project Structure Notes

- Additive within the Story 1.2–1.4 layout. The new `local:ui` item parallels `local:cards`; the new `ui` store parallels the `phrases` store — same repository→store→UI layering, same no-semicolon / no-`any` TS style as the existing `lib/` and `stores/` files. The platform boundary holds: the sidebar, stores, and repositories are platform-agnostic; only the adapter (passed in) touches YouTube.
- `Sidebar.vue` is the first multi-section component; keep it readable (CSS Modules, small handlers). A `SidebarCard.vue` extraction is acceptable but optional.

### Testing standards (DD-11)

- Vitest only; `environment: 'node'`, `include: ['src/**/*.test.ts']` (new `*.test.ts` auto-picked). Unit-test the **pure/store logic**: Phrases `remove` / `byNewest` / `cardsForVideo`, and the UI store `hydrate`/`toggleSidebar`/`setCurrentVideoOnly` (repositories mocked with `vi.mock`). The storage-coupled repositories and `Sidebar.vue` (DOM/Vue-coupled; components are **skip** per DD-11) are **manual-tested** (Task 7) — keep the repositories thin so there's no logic to unit-test there. Run `pnpm --filter extension typecheck` and `pnpm --filter extension test` before marking done; both gate CI.

### Previous story intelligence (Stories 1.1–1.4)

- **Re-entry / await discipline (1.4):** `App.vue`'s `onSave` awaits the repository write before reflecting state and guards against double-clicks. Apply the same await-then-reflect order to `remove` (await `repo.remove` before mutating `cards`), and don't worry about a Delete re-entry guard (delete is idempotent — Task 1).
- **Interim-message pattern (1.2/1.3):** a `ref` + ~3 s auto-hide timer cleared on unmount. Reuse this exact discipline for the sidebar's replay-error and cross-video hint refs.
- **Adapter is owned by `App.vue`** — pass it into `Sidebar`; never construct a second `YouTubePlayerAdapter` (the prototype's removed `src/store/phrases.ts` is dead — do not revive it).
- **Per-`/watch` re-mount** (1.1) is the lifecycle you rely on for AC 8 — no SPA listener in stores/components.
- **Glyphs over icons** (1.3 note, DD-08/A-10): use `▶`/`×` Unicode, don't pull in `lucide-vue-next` even though it's installed.
- **Shadow host tag is `say-again-ui`** (used in `App.vue`'s outside-click `composedPath` check) — don't rename it; ensure sidebar clicks (inside the host) don't trip the existing phrase-card outside-click dismiss (they won't — the host is in their `composedPath`).
- **WXT storage** (`^0.19.0`): `defineItem` requires `fallback`/`defaultValue` when versioned — use `fallback: UI_STATE_DEFAULT`.

### References

- Story ACs & user story [Source: _bmad-output/planning-artifacts/epics.md#Story 1.5]
- Sidebar phrase list, reverse-chronological order, delete, current-video filter [Source: epics.md#FR8, #FR9, #FR12]; replay seek + cross-video reload [Source: epics.md#FR6]
- Same-video replay ≤ 1 s [Source: epics.md#NFR3]; non-blocking, never freezes UI [Source: epics.md#NFR6, #NFR9]; subtitles-not-detected in sidebar [Source: epics.md#NFR10]
- Sidebar UX (header + ▶ toggle, card layout, empty state, current-video toggle, collapse/expand persistence, cross-video hint) [Source: epics.md#UX-DR2, #UX-DR11, #UX-DR12]
- Pinia stores read/write through the repository [Source: docs/mvp/dd.md#4.4]
- Storage repository abstraction + schema versioning [Source: docs/mvp/dd.md#4.5], [Source: epics.md#A-12]
- VideoPlayerAdapter `seekTo`/`navigateTo`/`getCurrentVideoInfo`, typed-failure contract [Source: docs/mvp/dd.md#4.2], [Source: packages/extension/src/lib/adapters/youtube-player-adapter.ts]
- Replay flow: same-video seek vs cross-video full reload [Source: docs/mvp/dd.md#7], [Source: docs/mvp/considerations.md#T-10], [Source: docs/temp/cross-video-navigation.md], [Source: docs/temp/replay-ad-interruption.md]
- Error handling / non-blocking surfacing in the sidebar / contained blast radius [Source: docs/mvp/dd.md#4.9]
- Inline overlays, no teleport/portal (sidebar positioning) [Source: docs/mvp/dd.md#4.3 (DD-03)], [Source: epics.md#A-03], [Source: docs/mvp/considerations.md#T-9]
- CSS Modules in the shadow root [Source: docs/mvp/dd.md#DD-07]; glyphs over icon deps [Source: docs/mvp/dd.md#DD-08], [Source: epics.md#A-10]
- Plain-text rendering / no HTML injection [Source: epics.md#NFR15], [Source: docs/mvp/dd.md#8]
- UI state is device-local, not in the synced profile [Source: docs/mvp/dd.md#6, #4.7]
- Schema-versioning / local-access trade-offs carried forward [Source: docs/mvp/considerations.md#T-25, #T-26]
- Testing strategy (stores + pure logic unit-tested; DOM/components manual/skip) [Source: docs/mvp/dd.md#DD-11]
- Existing code at baseline [Source: packages/extension/src/entrypoints/content/App.vue, .../content/index.ts, .../components/PhraseCard.vue, .../stores/phrases.ts, .../lib/storage/cards-repository.ts, .../lib/storage/card.ts, .../lib/adapters/youtube-player-adapter.ts]

## Dev Agent Record

### Agent Model Used

claude-opus-4-8 (BMAD dev-story workflow)

### Debug Log References

- `pnpm --filter extension test` → 22/22 pass across 4 files (card.test.ts 5, timedtext.test.ts 7, ui.test.ts 3, phrases.test.ts 7 — +4 new phrases cases, +3 new ui cases).
- `pnpm --filter extension typecheck` → clean (`wxt prepare` + `tsc --noEmit`).
- `pnpm --filter extension build` → built `chrome-mv3`; `content.css` (2.94 kB) carries the sidebar styles; total 191.32 kB.

### Completion Notes List

- **AC 1 (toggle + persist + restore):** `local:ui` WXT item (`{ sidebar_open, current_video_only }`) behind `ui-state-repository.ts`; `ui` Pinia store hydrates on mount and persists (fire-and-forget) on every toggle. `App.vue` calls `uiStore.hydrate()` in `onMounted`, which re-runs per `/watch` re-mount — so state restores on page load **and** SPA navigation.
- **AC 2 (empty state):** exact copy "Select a subtitle phrase to save it here." shown when the visible list is empty.
- **AC 3 (reverse-chrono + fields):** `phrasesStore.byNewest` computed sorts by `created_at` desc (lexicographic ISO compare — unit-pinned). Card markup renders `phrase_text` (bold) + truncated `video_title` (CSS ellipsis) via `{{ }}` interpolation (NFR15), with full-width "▶ Play" and "×".
- **AC 4 (same-video replay):** `adapter.seekTo(timestamp_seconds)`; on `false`, a brief non-blocking error in the sidebar (3 s auto-hide, cleared on unmount). No reload.
- **AC 5 (cross-video replay):** brief "Loading the saved video…" hint, then `adapter.navigateTo(video_url, timestamp_seconds)` after a 150 ms paint delay (full reload via `window.location.href` + `t=`, T-10).
- **AC 6 (delete):** `phrasesStore.remove(id)` awaits `repo.remove` (read-modify-write filter, idempotent) before dropping the card from the reactive list — immediate, permanent, no confirmation dialog (per AC).
- **AC 7 (current-video filter):** `phrasesStore.cardsForVideo(currentVideoId)`; current id read from `adapter.getCurrentVideoInfo().videoId` at setup. Native checkbox bound through `uiStore.setCurrentVideoOnly`.
- **AC 8 (auto-update on SPA nav):** achieved by the existing per-`/watch` Vue re-mount (Story 1.1) + the **persisted** filter surviving the re-mount + the new video id re-read at setup — no SPA listener added. The persistence of `current_video_only` is what makes this observable.
- **Sidebar positioning:** fixed-position overlay inside the shadow host (no teleport, DD-03), not DOM-docked — this is the intended design under DD-03, not a trade-off (no `considerations.md` entry: DOM-integrating into YouTube's layout was never a target).
- **Scope — messages:** phrase-card interim banners (`degraded`/`replayError`/`saved`/`saveError`) deliberately kept inline in `App.vue` (must work with the panel collapsed); comments updated. The sidebar carries its own non-blocking messages for sidebar-originated replay/delete.
- **Layering held:** UI → store → repository; only `cards-repository.ts` / `ui-state-repository.ts` import `wxt/storage`. Repositories are thin pass-throughs (manual-tested, DD-11); store logic is unit-tested with the repos mocked.
- **Task 7 (live-YouTube manual verification) is pending Lev** — it requires loading the unpacked build in Chrome on a real `/watch` page, which the agent cannot drive. All programmatically verifiable gates (typecheck, tests, build) pass.

### File List

- `packages/extension/src/lib/storage/cards-repository.ts` (UPDATE — added `remove(id)`)
- `packages/extension/src/stores/phrases.ts` (UPDATE — added `remove`, `byNewest` computed, `cardsForVideo`)
- `packages/extension/src/stores/phrases.test.ts` (UPDATE — +4 cases: remove ×2, byNewest, cardsForVideo; `makeCard` overrides param)
- `packages/extension/src/lib/storage/ui-state.ts` (NEW — `UiState` type, version, default)
- `packages/extension/src/lib/storage/ui-state-repository.ts` (NEW — WXT `storage.defineItem` `local:ui`; `getState`/`setState`)
- `packages/extension/src/stores/ui.ts` (NEW — Pinia UI store: `hydrate`, `toggleSidebar`, `setCurrentVideoOnly`)
- `packages/extension/src/stores/ui.test.ts` (NEW — UI store tests, repo mocked)
- `packages/extension/src/components/Sidebar.vue` (NEW — panel: header/toggle, list, empty state, filter, play/delete, interim messages)
- `packages/extension/src/entrypoints/content/App.vue` (UPDATE — render `<Sidebar :adapter>`, hydrate ui store, soften interim-banner comments)
- `packages/extension/src/lib/adapters/youtube-player-adapter.ts` (UPDATE — trimmed stale `navigateTo` comment; no logic change)

## Change Log

- 2026-06-20: Task 7 manual verification passed (user Lev, all checks). Story → **review**. Also: the sidebar-positioning trade-off (briefly recorded as T-27) was removed after review — the fixed-position shadow-host overlay is the intended design under DD-03, not a compromise (DOM-integrating into YouTube's layout was never a target), so `considerations.md` nets to no change for 1.5.
- 2026-06-19: Story 1.5 implemented (Tasks 1–6; Task 7 live-YouTube verification pending Lev). Added `remove` to the cards repository + Phrases store; `byNewest` (reverse-chrono) computed and `cardsForVideo` filter on the store; new `local:ui` WXT item + `ui-state-repository.ts` + `ui` Pinia store (sidebar open + current-video-only, persisted, mirroring the Story 1.4 cards layering and T-25 versioning); new `Sidebar.vue` (collapsible panel, empty state, reverse-chrono list, same-video `seekTo` replay + cross-video `navigateTo` reload with a brief hint, permanent local delete, current-video filter, own non-blocking messages); wired into `App.vue` (render + `uiStore.hydrate()`); trimmed the stale `navigateTo` comment. AC 8 (filter auto-updates on SPA nav) falls out of the existing per-`/watch` re-mount + the persisted filter — no SPA listener. Sidebar is a fixed-position shadow-host overlay, not DOM-docked (no teleport, DD-03) — intended design, not a trade-off (DOM-integrating into YouTube's layout was never a target, so no `considerations.md` entry). Phrase-card interim banners kept inline (work with the panel collapsed); sidebar owns its own messages. 7 new store unit tests (repos mocked) — 22/22 pass; typecheck clean; `chrome-mv3` build succeeds with sidebar styles in `content.css`. Counter/limit (1.7), settings/hover-to-pause (1.6), translation (Epic 2), and cloud sync / `DELETE /cards` (Epic 3) remain deferred.
- 2026-06-19: Story 1.5 drafted (ready-for-dev). Saved-phrase sidebar on the YouTube watch page: collapsible panel with persisted open/closed state and persisted "Current video only" filter (new `local:ui` WXT item + `ui` Pinia store, mirroring the Story 1.4 cards repository/store layering and T-25 versioning); reverse-chronological card list via a `byNewest` store computed; per-card same-video Replay (`adapter.seekTo`) and cross-video Replay (`adapter.navigateTo` full reload, T-10, with a brief reload hint, UX-DR12); permanent local Delete (`repo.remove`, no confirmation per AC 6); empty state; current-video filter that auto-updates on SPA navigation via the existing per-`/watch` re-mount (no new SPA listener). Sidebar rendered as a fixed-position overlay inside the shadow host (no teleport, DD-03) rather than DOM-docked into YouTube's right column — intended design under DD-03, not a trade-off. Phrase-card interim banners deliberately kept inline (work with the sidebar closed); the sidebar carries its own non-blocking messages for sidebar-originated actions. Store/UI-store logic unit-tested (repos mocked); repositories + `Sidebar.vue` manual-tested (DD-11). Counter/limit (1.7), settings/hover-to-pause (1.6), translation (Epic 2), and cloud sync/`DELETE /cards` (Epic 3) explicitly deferred.
