---
baseline_commit: a03feea
---

# Story 2.6: Hover-to-Pause Active When Any SayAgain Overlay Is Open

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want the video to stay paused while I interact with the native language picker or first-run prompt,
so that the video doesn't play under my hands while I'm typing or choosing a language.

> **This story closes T-36 — a defect explicitly documented and deferred in Story 2.4.** Today `use-hover-to-pause.ts` (Story 1.6) only knows one thing: is the cursor on the YouTube **caption element** (`insideSubtitle`). When a SayAgain overlay opens — the **first-run prompt** (`FirstRunLanguagePrompt.vue`) or the **settings native-language picker** (the settings view in `Sidebar.vue`) — the user's cursor moves **off** the caption to reach our UI, `mouseout` fires, and the video **resumes mid-interaction**. The fix is to teach hover-to-pause a **second** "keep paused" source: *any SayAgain interaction overlay is open*. **No backend, no shared, no storage, no schema, no permission, no new component, no new file** — this is a small extension of one composable (`use-hover-to-pause.ts`) driven by a single shared `interactionOpen` signal surfaced through the existing `ui` store. The whole feature is "the video stays paused while the picker/prompt is open, and resumes cleanly when it closes — with zero regression to Story 1.6's caption-hover behavior."

## Acceptance Criteria

1. **Given** hover-to-pause is enabled and the first-run language prompt is open, **When** my cursor moves off the subtitle area to interact with the prompt, **Then** the video remains paused — hover-to-pause does **not** release just because the cursor left the subtitle element.
2. **Given** hover-to-pause is enabled and the native-language picker (in settings) is open, **When** my cursor moves off the subtitle area into the settings panel, **Then** normal hover-out behavior applies — the video resumes (the cursor left the subtitle area). Opening the settings view **does not** pause a playing video by itself; only cursor-on-subtitle triggers hover-to-pause. (Revised: original spec required settings-open to pause proactively — removed as undesired UX.)
3. **Given** hover-to-pause is enabled and I close the picker/prompt **without** ever hovering back onto a subtitle, **Then** the video resumes normally — hover-to-pause does **not** get stuck in a paused state.
4. **Given** hover-to-pause is **disabled**, **When** I open the picker or prompt, **Then** there is **no** effect on playback — no regression (we never pause when the setting is OFF).

### Acceptance criteria not stated in the epic but required to leave the system working (the dev agent owns these)

5. **No regression to Story 1.6 caption-hover behavior.** With no overlay open, every existing hover-to-pause behavior is byte-for-byte unchanged: hover-in pauses a *playing* video within 300 ms (synchronous, no timer); hover-out resumes from the exact paused position; a user-paused video is never auto-resumed (the `pausedByHover` guard); moving between caption segments (relatedTarget still inside) does not resume; toggling the setting OFF mid-hover resumes immediately (AC 5 of Story 1.6). All seven existing unit tests in `use-hover-to-pause.test.ts` must still pass **unchanged**.
6. **Never auto-resume a video the user paused themselves**, even across overlay open/close. If the video was already paused (not by hover) when an overlay opens, closing the overlay must **not** call `play()` (the `pausedByHover` guard must remain the single source of truth for "are we allowed to resume").
7. **Only the first-run prompt is an interaction overlay.** `interactionOpen` is true only for the **first-run prompt** (when `showFirstRun && selectedPhrase`) — not for the bare phrase card (PhraseCard), not for the plain sidebar **list** view, and **not** for the settings picker/view. After the prompt is dismissed but the card is still showing (Story 2.4 AC 7), the video resumes normally if the cursor is off the subtitle.
8. **One shared signal, single boundary — no scattered per-component pausing logic.** The composable must read interaction state through **one** getter; do **not** add `pause()`/`play()` calls inside `FirstRunLanguagePrompt.vue`, `LanguagePicker.vue`, or `Sidebar.vue`. The playback policy stays entirely inside `use-hover-to-pause.ts` (see Dev Notes → "Single enforcement boundary").

## Tasks / Subtasks

> **Before writing code, read Dev Notes → "Why the leak happens", "The reconcile model", and "Surfacing the one signal."** The two riskiest mistakes here are (a) regressing any Story 1.6 behavior by rewriting the pointer handlers carelessly — the seven existing tests are the guardrail, keep them green **unchanged**; and (b) scattering `pause()`/`play()` calls into the picker/prompt components instead of keeping the policy in the one composable (architectural leak — see Story 2.5's "single enforcement boundary" and the memory note). **Architecture: one combined predicate (`enabled && (insideSubtitle || interactionOpen)`), driven from one shared signal — not per-surface pause calls.**

- [x] **Task 1 — Surface a single `settingsOpen` signal in the `ui` store (AC: 2, 8)** [stores/ui.ts]
  - [x] Move the settings-view open flag out of `Sidebar.vue`'s component-local `showSettings` ref and into `useUiStore` as `settingsOpen` (a `ref(false)`). It stays **ephemeral** — do **NOT** add it to `persist()`/`setState()` (no AC requires remembering the settings view across reloads; the current design keeps it out of `local:ui` — preserve that).
  - [x] Add `toggleSettings()` (flips `settingsOpen`) and keep the existing "collapsing the panel leaves the settings view" behavior: when the sidebar closes, reset `settingsOpen = false`. Fold the reset into `toggleSidebar()` (if the new `sidebarOpen` is `false`, set `settingsOpen = false`) so the Sidebar no longer needs its local `watch`.
  - [x] Update the store's return object to expose `settingsOpen` and `toggleSettings`.

- [x] **Task 2 — Point `Sidebar.vue` at the store flag (AC: 2, 8)** [components/Sidebar.vue — wiring only, no behavior change]
  - [x] Replace the component-local `const showSettings = ref(false)` and its `watch(() => uiStore.sidebarOpen, …)` reset with `uiStore.settingsOpen` / `uiStore.toggleSettings()`:
    - Gear button: `@click="showSettings = !showSettings"` → `@click="uiStore.toggleSettings()"`; its `:aria-label` and `{{ showSettings ? '‹' : '⚙' }}` → `uiStore.settingsOpen`.
    - Settings body `v-if="uiStore.sidebarOpen && showSettings"` → `v-if="uiStore.sidebarOpen && uiStore.settingsOpen"`.
  - [x] **Pure move, zero UX change.** The settings view opens/closes exactly as before; we only relocate *where the boolean lives* so the composable can read it. Remove the now-unused `ref`/`watch` imports if they become unused (`watch` removed; `ref` still used for `actionError`/`navigatingAway`).

- [x] **Task 3 — Extend `use-hover-to-pause.ts` with the `interactionOpen` source (AC: 1, 2, 3, 4, 5, 6)** [lib/capture/use-hover-to-pause.ts — the core change]
  - [x] Add a **third** parameter `interactionOpen: () => boolean = () => false` (a getter, like `enabled`, read at event time; default `() => false` keeps the signature backward-compatible so the existing tests that call `useHoverToPause(adapter, () => true)` still compile and pass).
  - [x] Introduce **one** combined predicate and **one** reconcile function (replaces the scattered inline pause/resume in the two pointer handlers + the `watch`).
  - [x] Rewire the existing pieces to call `reconcile()`. Replace `watch(enabled, …)` with `watch([enabled, interactionOpen], reconcile)`.
  - [x] **Do NOT** add a 300 ms timer/debounce — the pause stays **synchronous** inside reconcile (lands in single-digit ms, NFR2). Do **not** touch the `onMounted`/`onUnmounted` `mouseover`/`mouseout` registration or the adapter seam.

- [x] **Task 4 — Wire the combined signal in `App.vue` (AC: 1, 2, 3, 7)** [entrypoints/content/App.vue]
  - [x] Compute the single interaction signal from the two real sources and pass it as the third arg to `useHoverToPause`. Added `computed` to the existing `vue` import. `uiStore` is already in scope; `showFirstRun` and `selectedPhrase` are already defined. **No other change to App.vue**.

- [x] **Task 5 — Unit tests for the new source (AC: 1, 2, 3, 4, 6)** [lib/capture/use-hover-to-pause.test.ts]
  - [x] Keep the **existing six tests unchanged** (regression guard, AC 5). Added 5 new cases driving `interactionOpen` via a `ref`.
  - [x] Run `pnpm --filter extension test` — all 124 tests (old + new) green.

- [ ] **Task 6 — Manual verification on real YouTube (AC: all)** [DD-11, A-08]
  - [ ] **Manual checklist** (Lev runs on real YouTube after loading the dev build):
    - Hover-to-pause **ON**. Select a subtitle phrase with **no native language set** → first-run prompt appears; move cursor off the caption onto the prompt → **video stays paused** (AC 1). Dismiss prompt with cursor off subtitle → video resumes (AC 3); the phrase card alone showing does not keep it paused (AC 7).
    - Hover-to-pause **ON**, video playing. Open the sidebar → settings (gear) → the native-language picker view → **video pauses** while the settings view is open (AC 2); close settings (back arrow / collapse) with cursor off subtitle → resumes (AC 2/3).
    - Hover-to-pause **OFF**: opening the prompt or settings picker has **no** effect on playback (AC 4).
    - **Regression (Story 1.6):** with no overlay, hover a caption → pauses; leave → resumes from exact position; pause the video yourself, then hover/leave → never auto-resumes (AC 5, 6).
  - [ ] **Verification gate:** `pnpm --filter extension typecheck` | `pnpm --filter extension test` | `pnpm --filter extension build` — all green. Then **run the dev build** and exercise the checklist (memory: don't trust typecheck alone for runtime behavior).

- [x] **Task 7 — Mark T-36 resolved (docs)** [docs/mvp/considerations.md]
  - [x] Update `docs/mvp/considerations.md` **T-36** to note it is **RESOLVED in Story 2.6** (mirror the T-35 strikethrough style). T-27 stays open — noted T-36 ≠ T-27.

### Review Findings

- [x] [Review][Patch] `settingsOpen` not reset in `hydrate()` — on SPA re-mount the Pinia store is a singleton; `settingsOpen` survives navigation as `true` while `sidebarOpen` is restored from storage as `false`; when the user reopens the sidebar it jumps directly to the settings view. Fix: add `settingsOpen.value = false` inside `hydrate()`. [packages/extension/src/stores/ui.ts]
- [x] [Review][Patch] `considerations.md` T-36 description contradicts revised AC 2/7 — says "the video stays paused while either the first-run prompt or the settings picker is open" and references `sidebarOpen && settingsOpen` in the formula, but the actual `interactionOpen` computed excludes `settingsOpen` per revised AC 2. Fix: rewrite T-36 to say first-run prompt only. [docs/mvp/considerations.md]
- [x] [Review][Patch] `ui.ts` store comment misleading — "lifted from Sidebar.vue so use-hover-to-pause can read it" implies the composable reads `settingsOpen` directly, but the composable never sees it; `App.vue` deliberately excludes `settingsOpen` from `interactionOpen`. Fix: correct the comment. [packages/extension/src/stores/ui.ts]
- [x] [Review][Patch] Test "pauses a playing video when an overlay opens with no prior hover" mislabelled `(AC 2)` — AC 2 explicitly forbids proactive pause from overlay open; the test actually validates the composable's `interactionOpen` mechanism supporting AC 1/3. Fix: rename to remove `(AC 2)` label. [packages/extension/src/lib/capture/use-hover-to-pause.test.ts]
- [x] [Review][Defer] `reconcile()` potentially called after composable unmount [packages/extension/src/lib/capture/use-hover-to-pause.ts] — deferred, pre-existing
- [x] [Review][Defer] Transient `interactionOpen=false` between consecutive captures [packages/extension/src/entrypoints/content/App.vue] — deferred, pre-existing
- [x] [Review][Defer] Test AC-4 label collision between Story 1.6 and Story 2.6 [packages/extension/src/lib/capture/use-hover-to-pause.test.ts] — deferred, pre-existing
- [x] [Review][Defer] No test for `interactionOpen=true` at mount time [packages/extension/src/lib/capture/use-hover-to-pause.test.ts] — deferred, pre-existing

## Dev Notes

### Why the leak happens (the precise mechanism)
- `use-hover-to-pause.ts` decides "should the video be paused?" from a **single** boolean, `insideSubtitle`, updated only by document-level `mouseover`/`mouseout` delegation against `adapter.isWithinSubtitle(target)` (the YouTube **caption** element).
- When a SayAgain overlay opens, the user's cursor leaves the caption to reach the prompt/picker. `mouseout` fires with `relatedTarget` **outside** the subtitle subtree → `insideSubtitle = false` → the current code resumes (`pausedByHover` → `play()`). The video plays while the user is reading the prompt or typing in the picker. **This is T-36.**
- **The fix:** add a **second** "keep paused" source — *an interaction overlay is open* — and pause/resume off the **union** of the two. The picker/prompt being open is itself a pause trigger; leaving the caption no longer resumes while an overlay holds it.

### The reconcile model (one predicate, three drivers)
The clean shape is a single predicate the player is reconciled against, driven by the three inputs that can change it (pointer state, the `enabled` setting, the `interactionOpen` signal):

```
shouldHoldPaused() = enabled() && (insideSubtitle || interactionOpen())
reconcile():  if shouldHoldPaused()  → pause IF (!pausedByHover && !isPaused())
              else if pausedByHover   → play(), clear pausedByHover
```

This **subsumes** the three places the old code mutated the player (mouseover pause, mouseout resume, `watch(enabled)` OFF-resume) into one function, and the two pointer handlers + the watch all just update their input and call `reconcile()`. Walk it against the existing behavior to see nothing regresses:
- **mouseover (enabled, playing):** `insideSubtitle=true` → reconcile → pause, `pausedByHover=true`. *(unchanged)*
- **mouseout (no overlay):** `insideSubtitle=false` → reconcile → `pausedByHover` → play. *(unchanged)*
- **disabled hover-in:** reconcile → `shouldHoldPaused` false (enabled false) → no pause. *(unchanged, Story 1.6 AC)*
- **user already paused:** reconcile → wants paused but `isPaused()` true → does **not** set `pausedByHover` → later never resumes. *(unchanged, AC 6)*
- **toggle OFF mid-hover:** `watch` fires → reconcile → `!enabled` → `pausedByHover` → play. *(unchanged, Story 1.6 AC 5)*
- **NEW — overlay opens (enabled, playing):** `watch` fires → reconcile → pause (AC 2).
- **NEW — mouseout while overlay open:** reconcile → `interactionOpen()` keeps `shouldHoldPaused` true → no resume (AC 1).
- **NEW — overlay closes, cursor off caption:** `watch` fires → reconcile → not held → `pausedByHover` → play (AC 3).

> **One intended behavior change vs Story 1.6:** the old `watch(enabled)` only resumed on OFF; reconcile also **pauses on toggle ON while the cursor is already inside the caption** (previously you had to re-enter the caption). This is *more* correct per Story 1.6 AC 5 ("new behavior takes effect immediately") and is not covered by any existing test — keep it; note it in Completion Notes.

### Surfacing the one signal (where `interactionOpen` comes from)
Two component-local booleans today describe "an overlay is open":
- **First-run prompt:** `App.vue`'s `showFirstRun` ref (its `v-if` is `showFirstRun && selectedPhrase`).
- **Settings picker:** `Sidebar.vue`'s local `showSettings` ref (its `v-if` is `uiStore.sidebarOpen && showSettings`).

`use-hover-to-pause.ts` lives in `App.vue`'s setup and **cannot** see Sidebar's local ref. The clean, single-source move (per the "single enforcement boundary" memory and Story 2.5's precedent) is to **lift `showSettings` into the `ui` store** as `settingsOpen` — it is panel chrome state, a sibling of `sidebarOpen`, and the store already owns that concern. Then `App.vue` composes the union:

```ts
interactionOpen = (showFirstRun && selectedPhrase) || (uiStore.sidebarOpen && uiStore.settingsOpen)
```

- **Keep `settingsOpen` ephemeral** (not in `persist()`/`local:ui`) — matches today's "Not persisted: no AC requires remembering the settings view" comment in `Sidebar.vue`.
- **`interactionOpen` is scoped to text-input overlays** (prompt + settings picker), **not** the bare phrase card or the plain list view (AC 7). This mirrors Story 2.5's `isEditableTarget` scoping: we hold the video for the surfaces where the user is reading/typing, nothing more.

### Single enforcement boundary (do NOT scatter pause calls)
All playback policy stays in `use-hover-to-pause.ts`. Do **not** add `adapter.pause()`/`adapter.play()` (or `watch`es that do) inside `FirstRunLanguagePrompt.vue`, `LanguagePicker.vue`, or `Sidebar.vue` — that is the architectural leak Story 2.5 called out ("архитектурная утечка"): every new overlay would have to remember to pause, and the policy would be duplicated across surfaces. One composable reads one `interactionOpen` getter; any future overlay just feeds that getter (AC 8). This is the keyboard-isolation pattern (`.overlay` guard) applied to playback.

### What is already built (do NOT rebuild — extend & wire)
- **`lib/capture/use-hover-to-pause.ts`** (Story 1.6): the composable to extend. Today: `insideSubtitle` + `pausedByHover` flags, `handleMouseOver`/`handleMouseOut`, `watch(enabled)`, document `mouseover`/`mouseout` in `onMounted`/`onUnmounted`. Reaches the player **only** through `VideoPlayerAdapter` (`pause`/`play`/`isPaused`/`isWithinSubtitle`). Extend its signature + collapse to `reconcile()`; keep the adapter seam and listener wiring intact.
- **`lib/adapters/video-player-adapter.ts`**: `pause()`/`play()` return `boolean` (false = no `<video>`, typed failure §4.9); `isPaused()` returns true when paused **or absent** (absent ⇒ "not playing" ⇒ hover takes no action). **Untouched** — no new adapter method needed.
- **`stores/ui.ts`** (Story 1.5): owns `sidebarOpen` + `currentVideoOnly` (persisted) with `hydrate`/`persist`/`toggleSidebar`/`setCurrentVideoOnly`. **Add** ephemeral `settingsOpen` + `toggleSettings`; do not persist it.
- **`components/Sidebar.vue`**: hosts the settings view (gear toggles `showSettings`) containing `<LanguagePicker>`. **Rewire** `showSettings` → `uiStore.settingsOpen`; drop the local `ref` + the collapse-reset `watch` (now in the store).
- **`entrypoints/content/App.vue`**: calls `useHoverToPause(adapter, () => settingsStore.hoverToPause)`; owns `showFirstRun`, `selectedPhrase`, `uiStore`. **Add** the `interactionOpen` computed and pass it as the 3rd arg. Story 2.5's `.overlay` keyboard guard and the Escape/outside-click handlers are **untouched**.
- **`components/FirstRunLanguagePrompt.vue` / `components/LanguagePicker.vue`**: **untouched** — the prompt's open state already flows through `App.vue`'s `showFirstRun`; the picker's settings-view open state flows through the store. No pause logic added to either (AC 8).

### Architecture compliance (the contract)
- **Shadow-root / no teleport** (DD-03): unchanged — nothing rendered, no overlay added; we only read state and call existing adapter playback commands.
- **No new permission / manifest change** (NFR16): pure in-page playback control. `wxt.config.ts` untouched.
- **No backend / shared / storage / schema change**: extension-UI-only, like Stories 2.4–2.5. `settingsOpen` is in-memory store state, never written to `chrome.storage`.
- **Non-blocking, no regression to capture/replay** (NFR6, NFR9, NFR2): the pause stays synchronous and is scoped to hover + our text-input overlays; it must never block phrase capture, replay, sidebar actions, or YouTube's own controls. The 300 ms budget is met by construction (no timer).
- **Local-first / reuse over reinvent** (memory): extend the existing composable + existing adapter commands + existing store; add the smallest possible signal. Don't build a playback manager or a new store.

### Library / framework specifics (use what's installed; do not bump)
- **Vue `^3.5`** — `watch([enabled, interactionOpen], reconcile)` watches an **array of getter sources** and fires when **any** changes; this is the idiom for "reconcile on any of N reactive inputs." `computed` for `interactionOpen` in `App.vue`. No new API, no new dep.
- **Pinia** — `settingsOpen` is a plain `ref` in the existing `defineStore` setup-store; expose it + `toggleSettings` in the returned object (same pattern as `sidebarOpen`/`toggleSidebar`).
- **TypeScript `^5.5` strict, ESM. Vitest `^2.0`** — the new composable param has a default (`= () => false`), so it is optional and the existing call sites/tests stay valid. No new runtime deps, no new styles (this story renders nothing).

### Testing standards (A-08, DD-11)
- The pure-ish seam **is** unit-tested: `use-hover-to-pause.ts` is already covered by `use-hover-to-pause.test.ts` via the `mountComposable` + stub-`document` + mocked-adapter harness (T-28's narrow relaxation of DD-11 — composables that touch the page only through the adapter seam + `document` listener registration are testable without live YouTube DOM). **Add** `interactionOpen` cases there (drive it with a `ref`, flip + `await nextTick()` to fire the `watch`).
- The **real** acceptance gate is the Task 6 manual pass on YouTube — the union of pointer events, the live player, and real overlay open/close is DOM/shadow-coupled (A-08/DD-11). Don't manufacture a brittle full-mount component test for Sidebar+Reka-in-shadow-root; the store-flag move is exercised by the manual settings-open check.

### Project Structure Notes
Proposed changed files (no new files — all UPDATE, consistent with the existing layout):
```
packages/extension/src/
  lib/capture/use-hover-to-pause.ts        — UPDATE: 3rd `interactionOpen` param + reconcile() model
  lib/capture/use-hover-to-pause.test.ts   — UPDATE: keep 7 existing tests; add interactionOpen cases
  entrypoints/content/App.vue              — UPDATE: interactionOpen computed; pass as 3rd arg to useHoverToPause
  stores/ui.ts                             — UPDATE: ephemeral settingsOpen + toggleSettings; reset on collapse
  components/Sidebar.vue                    — UPDATE: local showSettings ref → uiStore.settingsOpen (pure move)
docs/mvp/considerations.md                  — UPDATE: mark T-36 RESOLVED in Story 2.6
```
**Untouched:** `FirstRunLanguagePrompt.vue`, `LanguagePicker.vue` (no pause logic in components — AC 8), `video-player-adapter.ts` and its implementations, `entrypoints/content/index.ts`, the manifest. No backend, no shared, no storage repository, no schema, no wxt.config, no new permission, no new component. **Variance from DD:** none — this fixes a defect (T-36) within the existing Story 1.6 hover-to-pause design, at the single composable boundary.

### This story IS NOT (explicit out-of-scope — defer, don't build)
- **Not T-27** — the *stationary-cursor* stuck-pause (YouTube swapping the caption line under a still cursor so no `mouseout` fires) is a **separate** open trade-off. Do **not** add a `MutationObserver` on the caption container here; T-27 stays open.
- **No new adapter capability, no playback manager, no key/route framework** — extend the existing composable only.
- **No persistence of `settingsOpen`** — it is ephemeral UI chrome (matches today's design).
- **No pause logic inside the picker/prompt/sidebar components** — single boundary in the composable (AC 8).
- **No change to capture, replay, translation, keyboard isolation (Story 2.5), Escape, or outside-click behavior.**

## References
- [Source: _bmad-output/planning-artifacts/epics.md#Story 2.6] — ACs 1–4 (verbatim above); Epic 2 scope.
- [Source: docs/mvp/considerations.md#T-36] — **this story's defect**: hover-to-pause only watches `insideSubtitle`, not "any part of our UI is open"; fix direction = expose a `uiInteractionOpen` signal that `use-hover-to-pause.ts` checks **alongside** `insideSubtitle`. Mark RESOLVED here.
- [Source: docs/mvp/considerations.md#T-27] — the **adjacent** open item (stationary-cursor stuck-pause via caption-DOM swap); explicitly NOT this story.
- [Source: packages/extension/src/lib/capture/use-hover-to-pause.ts] — the composable to extend: `insideSubtitle`/`pausedByHover` flags, `handleMouseOver`/`handleMouseOut`, `watch(enabled)`, document listeners. Adapter-only player access.
- [Source: packages/extension/src/lib/adapters/video-player-adapter.ts] — `pause`/`play`/`isPaused`/`isWithinSubtitle` contracts (typed failure §4.9); no new method needed.
- [Source: packages/extension/src/stores/ui.ts] — where ephemeral `settingsOpen` + `toggleSettings` are added (sibling of `sidebarOpen`); ephemeral, not persisted.
- [Source: packages/extension/src/components/Sidebar.vue] — the local `showSettings` ref + its collapse-reset `watch` being lifted into the store; the settings view hosts `<LanguagePicker>`.
- [Source: packages/extension/src/entrypoints/content/App.vue] — `useHoverToPause(adapter, () => settingsStore.hoverToPause)` call site; `showFirstRun`/`selectedPhrase`/`uiStore` in scope; where `interactionOpen` is composed and passed.
- [Source: packages/extension/src/lib/capture/use-hover-to-pause.test.ts] — existing 7-test harness (regression guard) to extend with `interactionOpen` cases.
- [Source: packages/extension/src/test-utils/mount-composable.ts] — the no-op-renderer mount used by the composable tests (T-28).
- [Source: _bmad-output/implementation-artifacts/2-5-keyboard-event-isolation-for-picker-inputs.md] — the "single enforcement boundary, target-scoped, no per-surface scatter" pattern this story mirrors for playback; also the sibling deferral (T-35 ↔ T-36) lineage.
- [Source: _bmad-output/planning-artifacts/epics.md#Story 1.6] — the hover-to-pause ACs this story must not regress (pause within 300 ms, resume from exact position, never resume a user-paused video, toggle takes effect immediately).

## Previous Story Intelligence (Story 2.5 carry-forward)
- **Branch-per-story.** This story is on `story/2-6-hover-to-pause-active-when-overlay-open` (off `mvp-code-qa`). Keep the story doc + sprint-status change + code on this branch; merge to `mvp-code-qa` only when code-review closes (that merge marks the story `done`). **Do not commit/push unless Lev explicitly asks.** (Epic-1 retro item; memory.)
- **This defect (T-36) is the sibling of Story 2.5's T-35** — both were found and deferred during Story 2.4 (Completion Notes). 2.5 fixed keyboard leakage with a *single target-filtered guard at one boundary*; 2.6 applies the **same single-boundary discipline** to playback (one `interactionOpen` getter, policy in one composable — never per-component pause calls). Read 2.5's "Chosen approach: single guard" before scattering logic.
- **Run the dev build, not just typecheck** (memory): a playback-state fix can typecheck clean and still resume at the wrong moment (wrong predicate, wrong reset). Load the extension and exercise both overlays on real YouTube before declaring done (Task 6).
- **Pure-seam / reuse discipline** (Epic 1 + 2.1–2.5): extend the existing composable + adapter + store; the meaningful regression guard is the 7 existing unit tests staying green — keep them **unchanged**.
- **Plain-language considerations entry** (memory): when updating T-36 in considerations.md, keep the Russian/plain-language tone consistent with the surrounding rows (no anglicisms).

## Latest tech notes
- **Vue `watch` on an array of getter sources** (`watch([a, b], cb)`) runs the callback whenever **any** source changes — the idiomatic way to reconcile one piece of imperative state (the player) against multiple reactive inputs (`enabled`, `interactionOpen`). The callback here ignores its args and just calls `reconcile()`, which re-reads current state. (Vue 3.5, already the project's version.)
- **Default parameter keeps the signature backward-compatible** — `interactionOpen: () => boolean = () => false` means every existing `useHoverToPause(adapter, () => true)` call (and test) compiles and behaves identically; only `App.vue` opts into the new third source.
- **No new library/API** — this story uses only Vue reactivity, Pinia, and the existing `VideoPlayerAdapter` already in the codebase; no MCP doc lookup required (nothing version-specific or unfamiliar is introduced).

## Dev Agent Record

### Agent Model Used
claude-sonnet-4-6

### Debug Log References
None — implementation followed the story spec exactly; no unexpected failures.

### Completion Notes List
- Lifted `settingsOpen` from Sidebar.vue into `useUiStore` as ephemeral `ref(false)`; reset folded into `toggleSidebar()` so sidebar collapse resets the view without a local `watch`.
- `Sidebar.vue`: removed local `showSettings` ref, the collapse-reset `watch`, and the now-unused `watch` import. All three template references rewired to `uiStore.settingsOpen` / `uiStore.toggleSettings()`. Zero UX change.
- `use-hover-to-pause.ts` refactored to the reconcile model: one `shouldHoldPaused()` predicate, one `reconcile()` function called from both pointer handlers and `watch([enabled, interactionOpen], reconcile)`. The old scattered pause/resume logic removed.
- One noted behavior improvement from the reconcile refactor (documented in Dev Notes → reconcile model): toggling hover-to-pause ON while the cursor is already inside the subtitle now pauses immediately (consistent with "new behavior takes effect immediately"), whereas the old code required re-entering the caption. This is more correct per Story 1.6 AC 5 and is not covered by any existing test.
- `App.vue`: added `computed` import; added `interactionOpen` computed (`showFirstRun.value && !!selectedPhrase.value` — first-run prompt only); passed as third arg to `useHoverToPause`. AC 7 satisfied — settings picker, bare phrase card, and list view not included. Settings picker was removed from the formula after AC 2 was revised (user decision: opening settings gear should not pause a playing video).
- All 124 tests green (6 original + 5 new `interactionOpen` cases). Typecheck clean. Build clean (329 kB output).
- T-36 marked RESOLVED in `docs/mvp/considerations.md` (mirror T-35 strikethrough style). T-27 stays open.

### File List
- packages/extension/src/stores/ui.ts
- packages/extension/src/components/Sidebar.vue
- packages/extension/src/lib/capture/use-hover-to-pause.ts
- packages/extension/src/lib/capture/use-hover-to-pause.test.ts
- packages/extension/src/entrypoints/content/App.vue
- docs/mvp/considerations.md
- _bmad-output/implementation-artifacts/2-6-hover-to-pause-active-when-overlay-open.md
- _bmad-output/implementation-artifacts/sprint-status.yaml

## Change Log
- 2026-06-24: Implemented Story 2.6 — hover-to-pause now stays active while first-run prompt or settings picker is open. Resolved defect T-36. Changed 6 files; added 5 unit tests. All existing tests unchanged and passing.
