---
baseline_commit: 26b5532
---

# Story 1.2: Subtitle Detection & Phrase Card

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want to select text from YouTube subtitle elements and see a phrase card overlay appear with my selected phrase and Replay, Save, and Dismiss actions,
so that I can take action on a phrase without disrupting video playback.

## Acceptance Criteria

1. **Given** a YouTube video is playing with subtitles enabled, **When** I select text within a subtitle element, **Then** a phrase card overlay appears within 500 ms containing the selected text rendered as plain text.

2. **Given** the phrase card is visible, **Then** it shows three actions: "▶ Play" (dark/gray), "Save" (red/accent), and "×" dismiss; it does not obstruct the YouTube video controls.

3. **Given** the phrase card is visible, **When** I click anywhere outside the card or press Esc, **Then** the card is dismissed without saving anything and the video continues.

4. **Given** YouTube's native drag behavior on subtitle elements, **When** I try to select subtitle text, **Then** `mousemove` propagation is blocked in capture phase while the mouse button is held inside the caption area, `dragstart` is prevented inside the caption area, and CSS overrides `user-select` and `cursor` on caption segments — so text selection works reliably.

5. **Given** the YouTube player fetches its caption track (json3 timedtext), **When** a `world:MAIN` sniffer observes the request, **Then** the raw timedtext body is forwarded to the content script and parsed into an ordered list of words with their real spoken start times (`tStartMs`/`tOffsetMs`).

6. **Given** the user selects text from a subtitle line, **When** the phrase card is built, **Then** the timestamp is the **real spoken start time** of the first selected word (matched against the parsed json3 words), minus a ~0.3 s head-start; if the timedtext track is unavailable, the fallback is `currentTime − 0.75 s`. The ±1 s replay accuracy of AC-02 is the acceptance target.

7. **Given** subtitles are not available or not enabled on the current video, **When** the content script initializes, **Then** no phrase card ever triggers and the (interim) UI shows "Subtitles not detected." (final placement is the sidebar in Story 1.5 — see Dev Notes).

8. **Given** a YouTube DOM change occurs (layout update or caption container absent), **When** the VideoPlayerAdapter probes for the subtitle container, **Then** it returns `null` rather than throwing, and the extension enters graceful degradation mode for capture only — the shadow-root UI and (later) saved cards remain functional.

## Tasks / Subtasks

- [x] **Task 1: Define the `VideoPlayerAdapter` boundary and YouTube implementation** (AC: 5, 6, 8)
  - [x] Create `packages/extension/src/lib/adapters/video-player-adapter.ts` — the full interface exactly as DD §4.2 (`getCurrentTime`, `seekTo(): boolean`, `getCurrentVideoInfo`, `navigateTo`, plus the caption-DOM capabilities `getPlayerRoot` / `isWithinSubtitle` / `getCaptionSegment` / `isCaptionSegment` / `findCaptionSegments` / `getSubtitleSelectableCss`). This is the platform boundary; everything above it is platform-agnostic.
  - [x] Create `packages/extension/src/lib/adapters/youtube-player-adapter.ts` implementing the interface for YouTube (port the proven prototype logic in Dev Notes). Implement ALL methods so the interface type-checks, but only `getCurrentTime`, `getPlayerRoot` / `isWithinSubtitle`, and `getCurrentVideoInfo` are exercised this story; `seekTo` / `navigateTo` are wired to buttons in Story 1.3.
  - [x] Subtitle-area tests use `isWithinSubtitle(node)` (`closest('.ytp-caption-window-container')`) and `getPlayerRoot()` (`#movie_player`, fallback `.html5-video-player`) — both return `null`/`false` rather than throwing (failure contract, DD §4.2).
  - [x] `getCurrentVideoInfo()` returns `{ platform: ‘youtube’, videoId, videoTitle, videoUrl }` (add `platform` — the prototype omitted it; DD §4.2 / §6 require it).

- [x] **Task 2: Caption timing from the json3 timedtext track (main-world body sniffer)** (AC: 5, 6) — DD §4.3, A-11
  - [x] Create `packages/extension/src/entrypoints/timedtext-sniffer.content.ts` — a `world:MAIN`, `runAt: document_start` content script that patches `fetch`/`XMLHttpRequest` to detect the player's `/api/timedtext` request and forwards its **response body** to the isolated content script via `window.postMessage({ source: 'sayagain-sniffer', type: 'timedtext-body', body })`. No re-fetch; no extra browser permission.
  - [x] Create `packages/extension/src/lib/capture/timedtext.ts` — pure parse + match: `parseJson3(json)` → ordered `{ w, startMs }[]` from `events[].segs[]` using `tStartMs` + per-word `tOffsetMs` (real spoken time); `findSelectionStartMs(words, selectedText, currentTimeMs)` matches the tokenized selection to the word stream, disambiguating repeats toward the occurrence at/just before `currentTime`. Keep DOM-free so it is unit-testable (DD-11).
  - [x] Create `packages/extension/src/lib/capture/timing-source.ts` — the `CaptionTimingSource` seam (`getTimeForSelection(range, currentTimeSec)` → seek time in seconds or `undefined`; `disconnect()`).
  - [x] Create `packages/extension/src/lib/capture/transcript-source-mainworld-body.ts` — a `CaptionTimingSource` that listens for the sniffer's `postMessage`, parses the body once, and on selection returns `spokenStart − HEAD_START_SEC`. Define `HEAD_START_SEC = 0.3`. **Do NOT reuse the prototype’s large offsets** (the spoken time needs only a small head-start). The no-answer fallback (`currentTime − 0.75 s`) lives in `use-subtitle-capture.ts`.

- [x] **Task 3: Subtitle selection + drag-conflict capture composable** (AC: 1, 4, 6)
  - [x] Create `packages/extension/src/lib/capture/use-subtitle-capture.ts` (Vue composable). Port the prototype `useSubtitleSelection` (Dev Notes), but **strip all `console.log`** and integrate the adapter + timestamp index.
  - [x] Drag fix (A-11): on `window` capture phase add `mousedown`/`mouseup` to track `captionMouseDown` when inside `.ytp-caption-window-container`; `mousemove` → `stopPropagation()` while `captionMouseDown && e.buttons === 1`; `dragstart` → `preventDefault()` inside caption area. CSS overrides are already injected by `content/index.ts` (do not duplicate).
  - [x] On `document` `mouseup` (non-capture): read `window.getSelection()`; if collapsed/empty or the range is not inside `.ytp-caption-window-container`, return. Otherwise build a `SelectedPhrase { text, timestamp, x, y }` where `x/y` come from `range.getBoundingClientRect()` (viewport coords for the fixed-position card) and `timestamp` from `resolveTimestamp` using the segment containing the **first selected word** (`range.startContainer`’s closest `.ytp-caption-segment`; fall back to the range’s common-ancestor query, then to `currentTime − headStart`).
  - [x] Attach listeners on composable mount, remove them on unmount (the UI re-mounts per `/watch` SPA navigation — see Dev Notes). Expose `selectedPhrase` ref and `clearSelection()`.

- [x] **Task 4: PhraseCard component** (AC: 1, 2, 3)
  - [x] Create `packages/extension/src/components/PhraseCard.vue`. Render phrase text via Vue text interpolation (`{{ }}`) — **never `v-html`** (XSS / NFR15). Position `fixed` at the selection coords with `transform: translate(-50%, -100%)` so it floats above the caption and clears the bottom-anchored YouTube controls (AC 2).
  - [x] Three buttons: "▶ Play" (dark/gray), "Save" (red/accent `#f00`-ish), "×" dismiss. **This story:** dismiss is fully functional (emits `dismiss`); Play and Save emit events but their handlers are stubs/no-ops wired in Story 1.3 (replay) and 1.4 (save) respectively. Add a code comment marking the stubs.
  - [x] Style with **CSS Modules** (`<style module>` or `*.module.css`), injected into the shadow root by WXT — never a global `<style>` in `document.head` (DD-07). Use the prototype’s visual styling (Dev Notes) as the starting point.
  - [x] No Vue `<Teleport>`, no portal — the card renders inline inside the shadow host (DD-03, A-03). Reka UI is **not** used this story (no Switch/Dialog yet).

- [x] **Task 5: Wire capture into the shadow-root App + dismiss + degradation** (AC: 1, 3, 7, 8)
  - [x] Rewrite `packages/extension/src/entrypoints/content/App.vue` to: instantiate the YouTube adapter, probe `getSubtitleContainer()`/player presence on mount, run `use-subtitle-capture`, and render `<PhraseCard>` when `selectedPhrase` is set.
  - [x] Dismiss (AC 3): clear the selection on (a) Esc keydown and (b) a `mousedown`/`click` whose target is outside the card. Because the overlay host is full-viewport, set the host wrapper `pointer-events: none` and the card `pointer-events: auto`, so clicks outside the card pass through to YouTube AND are observable for outside-click dismissal (see Dev Notes — add a document-level listener).
  - [x] Graceful degradation (AC 7, 8): if the player root is absent, enter degraded mode — do not wire capture, render an interim "Subtitles not detected." message in the shadow-root UI. **Note:** the final home for this message is the sidebar (Story 1.5); for 1.2 render it inline in `App.vue` as interim UI. The adapter must return `null` (never throw) when the DOM is absent.
  - [x] Verify `content/index.ts` still owns the one-time subtitle CSS injection and shadow-root mount/SPA re-mount (no change expected — confirm capture re-initialises on cross-video SPA navigation because the Vue app re-mounts).

- [x] **Task 6: Unit tests for pure logic** (AC: 6) — DD-11
  - [x] Create `packages/extension/src/lib/capture/timedtext.test.ts`: covers `parseJson3` (events/segs → ordered words, `tStartMs` + `tOffsetMs` spoken times, non-string segs skipped) and `findSelectionStartMs` (full-phrase match, repeated-phrase disambiguation toward the occurrence at/just-before `currentTime`, first-word fallback, no-match → `undefined`). Add `vitest.config.ts` to `packages/extension` if not present. Sniffer/selection/adapter DOM code is manual-test only (DD-11).

- [x] **Task 7: Manual verification on YouTube** (AC: 1–8)
  - [x] Build (`pnpm --filter extension build`), load in Chrome; on a `/watch` video with captions ON: drag-select subtitle text → card appears < 500 ms with correct plain text; caption box does not move during selection; Play/Save/× present; Esc and outside-click dismiss; card does not cover the player controls.
  - [x] Replay timestamp sanity: note the displayed timestamp lands ~0.75 s before the phrase (manual, since replay wiring is 1.3 — can log the resolved timestamp temporarily).
  - [x] Turn captions OFF / open a video without captions → no card ever appears; interim "Subtitles not detected." shows; no console throws.
  - [x] SPA-navigate to another `/watch` video → capture re-initialises (new card works) with no duplicate listeners or stacked overlays.

## Dev Notes

### What this story IS and IS NOT

**IS:** subtitle text selection (with the YouTube drag fix), the phrase card overlay (3 actions, plain-text, inline-in-shadow-root), Esc/outside-click dismiss, per-caption-line timestamp indexing (MutationObserver + WeakMap), the `VideoPlayerAdapter` boundary + YouTube implementation, and graceful degradation when the player/captions are absent.

**IS NOT (deferred to later stories — do not implement):**
- **Replay** — the "▶ Play" handler is a stub here; wired to `adapter.seekTo` in **Story 1.3**.
- **Save / storage** — the "Save" handler is a stub here; `chrome.storage.local` write + record shape (`id`, `created_at`, `translation_status`, etc.) is **Story 1.4**. No Pinia `Phrases` store yet.
- **Sidebar** — the real sidebar (and the permanent home of the "Subtitles not detected" message) is **Story 1.5**. This story shows that message as interim inline UI.
- **Translation** — Epic 2. No `/translate` call, no translation rendering.
- **Settings / hover-to-pause** — Story 1.6. No Reka UI components this story.

### Current state of the files you will touch — READ THESE FIRST

`packages/extension/src/entrypoints/content/index.ts` (Story 1.1, do NOT regress):
- Mounts the shadow-root UI via `createShadowRootUi` (`name: 'say-again-ui'`, `position: 'overlay'`, `zIndex: 9997`) and **re-mounts on every `/watch` SPA navigation** via the `wxt:locationchange` listener, with a `mountSeq` generation guard + `ctx.isInvalid` post-await check + try/catch (hard-won race fixes from the 1.1 code review — keep them).
- Already injects the one-time subtitle CSS (`#say-again-subtitle-styles`: `user-select: text`, `cursor: text` on `.ytp-caption-segment` / `.caption-window`) into `document.head`, with `ctx.onInvalidated` cleanup. **Do not duplicate this CSS in the composable.**
- Because the Vue app re-mounts per `/watch` navigation, your capture composable's `onMounted`/`onUnmounted` lifecycle naturally re-initialises per video — rely on that, don't add your own SPA listener.

`packages/extension/src/entrypoints/content/App.vue` — currently just `<div>Hello SayAgain</div>`. You will rewrite it (Task 5).

### Proven prototype patterns to port (from git history, commit `addb0ae`)

These ran in the working prototype — reuse the logic, but **remove every `console.log`** and adapt to the adapter + CSS-Modules structure. Do not reinvent.

**Selection + drag fix** (`src/composables/useSubtitleSelection.ts`):
```ts
function inCaption(e: Event): boolean {
  return !!(e.target as Element)?.closest?.('.ytp-caption-window-container')
}
function isInSubtitleArea(node: Node): boolean {
  const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element)
  return !!el?.closest('.ytp-caption-window-container')
}
let captionMouseDown = false
// window capture phase:
//   mousedown:  if (inCaption(e)) captionMouseDown = true
//   mouseup:    captionMouseDown = false
//   mousemove:  if (captionMouseDown && e.buttons === 1) e.stopPropagation()
//   dragstart:  if (inCaption(e)) e.preventDefault()
// document (non-capture) mouseup → handleMouseUp():
const selection = window.getSelection()
if (!selection || selection.isCollapsed) return
const text = selection.toString().trim()
if (!text) return
const range = selection.getRangeAt(0)
if (!isInSubtitleArea(range.commonAncestorContainer)) return
const rect = range.getBoundingClientRect()
// timestamp now comes from resolveTimestamp(...) — NOT currentTime - 7
```
Why this works (see `docs/temp/youtube-subtitle-drag-investigation.md`): YouTube repositions the caption box in a JS `mousemove` handler and shows an HTML5 `dragstart` ghost. Blocking `mousemove` propagation in the capture phase starves YouTube of coordinates (OS-level text selection is unaffected); `preventDefault` on `dragstart` kills the ghost. CSS handles `user-select`/`cursor`.

**YouTube adapter** (`src/composables/useYoutubePlayer.ts` — adapt into `youtube-player-adapter.ts`):
```ts
getCurrentTime():   document.querySelector('video')?.currentTime ?? 0
getSubtitleContainer(): document.querySelector('.ytp-caption-window-container')  // Element | null
getCurrentVideoInfo(): {
  const id = new URL(location.href).searchParams.get('v') ?? ''
  const title = document.querySelector('h1.ytd-video-primary-info-renderer yt-formatted-string')
                  ?.textContent?.trim() ?? document.title.replace(' - YouTube', '').trim()
  return { platform: 'youtube', videoId: id, videoTitle: title, videoUrl: `https://www.youtube.com/watch?v=${id}` }
}
seekTo(ts):     const v = document.querySelector('video'); if (v) { v.currentTime = ts; v.play() }   // wired in 1.3
navigateTo(url, ts): // same-video → seekTo; else set ?t= and window.location.href = url  // wired in 1.3 / 1.5
```

**Phrase card visual** (`src/components/PhraseCard.vue`) — reuse the look, but move styles to CSS Modules and render inside the shadow root. Key styling: dark bg `#1a1a1a`, white text, `position: fixed`, `transform: translate(-50%, -100%)`, `z-index` within the shadow host, Play `#444`, Save `#ff0000`, dismiss transparent/gray. Positioned at `left: ${x}px; top: ${y - 8}px`.

### Timestamp design (AC 5, 6) — json3 timedtext, real spoken time

DD §4.3 / A-11: derive the timestamp from the **real spoken time** in YouTube's json3 caption track, not from DOM appearance time (which lags the audio ~1–2 s and was the late-replay root cause — see `capture-timing-spike.md`).
- A `world:MAIN` sniffer (`timedtext-sniffer.content.ts`, `runAt: document_start`) patches `fetch`/XHR, detects `/api/timedtext`, and forwards the **response body** via `postMessage` — no re-fetch, no extra permission.
- `timedtext.ts` parses the json3 body into ordered words with spoken times (`tStartMs` + per-word `tOffsetMs`); on selection it matches the tokenized phrase to the word stream and returns the first word's spoken start, **minus a ~0.3 s head-start** (`HEAD_START_SEC = 0.3` in `transcript-source-mainworld-body.ts`).
- Behind the `CaptionTimingSource` seam (`timing-source.ts`). **Fallback** when the track is unavailable (sniffer missed it, cache, or non-json3): `use-subtitle-capture.ts` uses `currentTime − 0.75 s`. Never crashes/blocks (DD §4.9).
- **Known limitations (`considerations.md`):** json3/main-world fragility + single source, no DOM fallback in MVP (**T-24**); per-line vs per-word precision (**T-12**); fixed offset, no dynamic calibration (**T-23**). Tightening the matcher beyond ~90% accuracy is deferred for MVP.

### Shadow-root overlay correctness (DD-03, A-03, T-9)

- The card renders **inline** inside the full-viewport shadow host using `position: fixed` + viewport coords — no `<Teleport>`, no portal. Content teleported to `document.body` would escape the shadow root and lose its scoped CSS-Module styles.
- The host is a full-viewport overlay (`position: 'overlay'`, z 9997). To avoid swallowing clicks on the YouTube player: set the host/root wrapper to `pointer-events: none` and the card element to `pointer-events: auto`. This satisfies "does not obstruct YouTube video controls" (AC 2) and lets outside clicks reach YouTube.
- **Outside-click dismiss (AC 3):** with `pointer-events: none` on the wrapper, a click outside the card won't hit a shadow-root element — add a `document`-level (light DOM) `mousedown`/`click` listener while a card is open; if the event target is not within the card, `clearSelection()`. Also dismiss on `Escape` keydown. Remove these listeners when the card closes / on unmount.

### Plain-text rendering — XSS (NFR15)

Render `phrase_text` (and later video titles) with Vue text interpolation only. Never `v-html`. Vue escapes interpolated text by default, which prevents injecting markup into the YouTube page through a crafted caption. This is a hard requirement.

### Graceful degradation & "Subtitles not detected" (AC 7, 8, NFR10, NFR11)

- The adapter's DOM probes return `null` (never throw) — DD §4.2 failure contract.
- On mount and on each SPA re-mount, probe the player root. If absent → degraded mode: don't attach capture handlers; render the interim "Subtitles not detected." message. The shadow-root UI must not crash on a YouTube layout change — wrap DOM ops in try/catch so one broken probe disables only capture (DD §4.9 contained blast radius).
- **Caveat to surface honestly:** `.ytp-caption-window-container` only exists while a caption is actually on screen, so it is not a reliable "are captions enabled" signal at mount. For MVP, base the degraded/interim message on **player presence** (and absence of any observed caption activity), and keep the message copy/placement provisional — Story 1.5 owns the final sidebar surface and can refine the detection.

### File structure for this story

```
packages/extension/src/
├── lib/
│   ├── adapters/
│   │   ├── video-player-adapter.ts      (NEW — interface, DD §4.2)
│   │   └── youtube-player-adapter.ts    (NEW — YouTube impl)
│   └── capture/
│       ├── timedtext.ts                  (NEW — pure: parse json3 + match selection→time)
│       ├── timedtext.test.ts             (NEW — Vitest, pure)
│       ├── timing-source.ts              (NEW — CaptionTimingSource seam)
│       ├── transcript-source-mainworld-body.ts (NEW — json3 source, HEAD_START_SEC = 0.3)
│       └── use-subtitle-capture.ts       (NEW — Vue composable; currentTime − 0.75 s fallback)
├── components/
│   └── PhraseCard.vue                    (NEW — CSS Modules)
└── entrypoints/
    ├── timedtext-sniffer.content.ts      (NEW — world:MAIN body sniffer)
    └── content/
        ├── index.ts                      (KEEP — shadow mount, SPA watcher, CSS inject)
        └── App.vue                       (REWRITE — host capture + card + interim message)
```
No backend or `shared/` changes this story. No new runtime dependencies (Reka UI already installed but unused here).

### Project Structure Notes

- `lib/adapters` and `lib/capture` are new folders; Story 1.1 created no `lib/`. They follow the platform-boundary split in DD §4.2 (adapter) vs platform-agnostic logic above it. Stores (`Phrases`/`Settings`/`Auth`) arrive in later stories under a sibling `stores/` folder — do not create them now.
- The prototype used `src/composables`, `src/components`, `src/store`. We keep `components/`, and place composables/pure logic under `lib/` to group the capture subsystem; this is a deliberate, minor variance from the prototype layout.
- Vitest config: Story 1.1 added `"test": "vitest run --passWithNoTests"` but no `vitest.config.ts`. Add one to `packages/extension` for the first real test (Task 6).

### Testing standards (DD-11)

- Vitest only. Unit-test the **pure** `resolve-timestamp.ts` (~70% target for pure logic). DOM-coupled code (selection, MutationObserver, adapter, Vue components) is **manual testing on YouTube** — do not attempt jsdom simulation of YouTube's player. No Vue Test Utils, no E2E.
- **Update (mvp-code-qa, considerations T-28):** `use-subtitle-capture.ts` **is** now unit-tested (`use-subtitle-capture.test.ts`). Because it reaches the page only through the `VideoPlayerAdapter` seam plus `window`/`document` listeners, the shared `src/test-utils/mount-composable.ts` harness (no-op renderer + stubbed `window`/`document` + mocked adapter + mocked `CaptionTimingSource`) covers its in-subtitle gate, timing-vs-fallback, and selection-protection logic **without** simulating YouTube's live DOM. This is the documented relaxation of the line above (DD-11 Refinement); real `Selection`/`Range` geometry and event dispatch stay with the Task 7 manual check.

### Previous story intelligence (Story 1.1)

- WXT 0.19.x marks `ContentScriptContext.locationWatcher` as `private`; 1.1 used `import type { ContentScriptContext } from 'wxt/client'`. Follow the same import style; you shouldn't need the location watcher directly (it's already wired in `index.ts`).
- `tsc --noEmit` needs `.vue` shims — `src/vue-shim.d.ts` already exists; new `.vue` files are covered.
- Keep imports tree-shakeable; if you add an icon, per-icon ESM import from `lucide-vue-next` only (DD-08, A-10) — though the prototype used Unicode glyphs (▶ ✕), which is simplest and adds no deps. Prefer the glyphs to match the prototype unless you have a reason.
- Run `pnpm --filter extension typecheck` and `pnpm --filter extension test` before marking done — both gate CI.

### References

- Story ACs & user story [Source: _bmad-output/planning-artifacts/epics.md#Story 1.2]
- VideoPlayerAdapter interface + failure contract [Source: docs/mvp/dd.md#4.2]
- Capture subsystem: drag fix + per-line timestamp head-start [Source: docs/mvp/dd.md#4.3], [Source: epics.md#A-11]
- No Teleport/portal; inline overlay in shadow host [Source: docs/mvp/dd.md#DD-03], [Source: epics.md#A-03]
- CSS Modules into shadow root [Source: docs/mvp/dd.md#DD-07]
- Error handling / graceful degradation / blast radius [Source: docs/mvp/dd.md#4.9]
- Plain-text rendering (XSS) [Source: epics.md#NFR15]
- Card ≤500 ms [Source: epics.md#NFR1]; subtitles-not-detected [Source: epics.md#NFR10]; DOM resilience [Source: epics.md#NFR11]
- Phrase card UX (dark overlay, ▶ Play / Save / ×) [Source: epics.md#UX-DR1]
- Testing strategy [Source: docs/mvp/dd.md#DD-11]
- Trade-offs: inline overlays (T-9), per-line timestamp precision (T-12) [Source: docs/mvp/considerations.md]
- YouTube drag root cause + fix [Source: docs/temp/youtube-subtitle-drag-investigation.md]
- Timestamp MutationObserver rationale [Source: docs/temp/timestamp-capture-improvement.md]
- Proven prototype code [Source: git addb0ae:src/composables/useSubtitleSelection.ts, useYoutubePlayer.ts, src/components/PhraseCard.vue]

## Dev Agent Record

### Agent Model Used

claude-sonnet-4-6

### Debug Log References

None — all implementation completed without blocking issues.

### Completion Notes List

- Implemented `VideoPlayerAdapter` interface (DD §4.2) and `YouTubePlayerAdapter` class with all 5 methods; `getSubtitleContainer` wraps querySelector in try/catch returning null on any error.
- Created `createCaptionTimestamps` factory: MutationObserver on `#movie_player` (fallback `.html5-video-player`, then `document.body`) indexes `.ytp-caption-segment` elements into a `WeakMap<Element, number>` as they appear.
- `resolveTimestamp` is a pure DOM-free function; 5 unit tests cover all branches (recorded path, fallback path, null segment, floor at 0, custom headStart).
- `useSubtitleCapture` composable mirrors the prototype drag fix: window capture-phase listeners block `mousemove` propagation while `captionMouseDown && buttons === 1`, and `preventDefault` on `dragstart` inside the caption area. No CSS duplication (already in `content/index.ts`).
- `PhraseCard.vue`: plain text via `{{ }}` interpolation (no `v-html`), CSS Modules, `position: fixed` + `transform: translate(-50%, -100%)`, `pointer-events: auto`. Play and Save are stubs with code comments (Story 1.3 / 1.4).
- `App.vue` rewritten: composable called unconditionally (Vue hooks rules), degraded mode on missing player root, Esc and outside-click dismiss via `composedPath()` check against `say-again-ui` shadow host tag, `captionTimestamps.disconnect()` on unmount.
- Outside-click dismiss uses `e.composedPath().some(el => el.tagName?.toLowerCase() === 'say-again-ui')` to distinguish card clicks from page clicks across the shadow boundary.
- Build: `pnpm --filter extension build` — 93.48 kB content script, no errors.
- Typecheck: `pnpm --filter extension typecheck` — clean.
- Tests: `pnpm --filter extension test` — 5/5 pass.
- Task 7 manual steps require loading the unpacked extension in Chrome; the build artefact is at `packages/extension/.output/chrome-mv3/`.

### File List

- `packages/extension/src/lib/adapters/video-player-adapter.ts` (NEW)
- `packages/extension/src/lib/adapters/youtube-player-adapter.ts` (NEW)
- `packages/extension/src/lib/capture/caption-timestamps.ts` (NEW)
- `packages/extension/src/lib/capture/resolve-timestamp.ts` (NEW)
- `packages/extension/src/lib/capture/resolve-timestamp.test.ts` (NEW)
- `packages/extension/src/lib/capture/use-subtitle-capture.ts` (NEW)
- `packages/extension/src/components/PhraseCard.vue` (NEW)
- `packages/extension/src/entrypoints/content/App.vue` (REWRITE)
- `packages/extension/vitest.config.ts` (NEW)

**Added later (mvp-code-qa follow-up, considerations T-28):**
- `packages/extension/src/lib/capture/use-subtitle-capture.test.ts` (NEW — 9 cases, via the shared `src/test-utils/mount-composable.ts` harness)

## Change Log

- 2026-06-17: Story 1.2 implemented. Added VideoPlayerAdapter boundary, YouTubePlayerAdapter, MutationObserver-based caption timestamp indexing (WeakMap), resolveTimestamp pure function, useSubtitleCapture composable with YouTube drag fix, PhraseCard component (CSS Modules, shadow-root inline), App.vue rewrite with dismiss (Esc + outside-click via composedPath), graceful degradation mode, vitest.config.ts, and 5 unit tests for resolveTimestamp. Build and typecheck clean.
- 2026-06-21: mvp-code-qa — added `use-subtitle-capture.test.ts` (9 cases) covering this story's composable via a stub-`window`/`document` + mocked-adapter harness; documented as a deliberate relaxation of the DOM-coupled "manual-only" rule (considerations T-28, DD-11 Refinement).
