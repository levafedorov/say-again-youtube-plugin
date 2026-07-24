---
baseline_commit: aff51a55558c24ae88c9e11b701cee58d5a064b0
surface:
  - packages/extension/src/lib/adapters/youtube-player-adapter.ts (getSubtitleSelectableCss ad-scope, + .test.ts)
  - packages/extension/src/lib/capture/use-subtitle-capture.ts (isAdPlaying guard, + .test.ts)
  - packages/extension/src/lib/capture/use-hover-to-pause.ts (ad term in hold predicate, + .test.ts)
  - packages/extension/src/entrypoints/content/App.vue (onCardsPlay same-video defer only)
  - packages/extension/e2e/ad-quiescence.spec.ts (new)
  - packages/extension/e2e/COVERAGE.md (section)
---

# Story 10.2: No Subtitle Interaction During Ads

Status: review

> Branches off `story/10-1-flicker-free-mount-readiness-gate` (baseline above), not
> `main` — 10.2 stacks on 10.1 (they touch nearby seams in `App.vue` and the adapter).
> Merge order: 10.1 → 10.2.

## Story

As a language learner,
I want the extension to leave the subtitles alone while an ad is playing,
so that I never capture ad wording or fight the ad.

> The rolling strip and its controls are already ad-gated (the `active` computed
> excludes `adPlaying`). But the **native-caption** select→capture pipeline is
> outside that gate: the selectable CSS is injected unconditionally, `handleMouseUp`
> checks only `isWithinSubtitle`, and the `selectedPhrase` watcher opens the popup
> with no ad check. During an ad the strip yields and re-shows the native line, so
> the gap is reachable. This story closes it at a small number of shared seams (DD-21).

## Acceptance Criteria

**From the spec:** AC-87 (during ads: captions not selectable, popup can't open from them, hover-to-pause doesn't hold; already-open popup stays), AC-88 (same-video card replay defers to ad-end; cross-video unaffected) — `srs.md` §6; SRS §4.16; FR32; DD-21; UX-DR-20. Epic breakdown: `epics.md` Story 10.2.

### Story-local clarifications (AC 10.2.n)

- **AC 10.2.1** — CSS layer: `getSubtitleSelectableCss()` scopes its selectors under `.html5-video-player:not(.ad-showing):not(.ad-interrupting)` so `user-select`/`cursor` revert the instant an ad class lands — no JS timing window. (The style is still injected once at `document_start`.)
- **AC 10.2.2** — JS entry guard: `handleMouseUp` in `use-subtitle-capture.ts` returns early on `adapter.isAdPlaying()` (covers selections begun just before the ad, triple-click, etc.). This is the single source of a native `selectedPhrase`, so popup/translate/save downstream are covered without per-handler checks.
- **AC 10.2.3** — Hover-to-pause: add `!adapter.isAdPlaying()` to the hold predicate in `use-hover-to-pause.ts` so hovering never holds an ad paused.
- **AC 10.2.4** — Same-video replay: `onCardsPlay` (`App.vue`) defers its seek while `isAdPlaying()`, using the same ad-aware poll pattern DD-17 uses for cross-video (respecting the existing "user dismissed the card → cancel" guard). Cross-video play is untouched (it already lands after the pre-roll, AC-77).
- **AC 10.2.5** — An already-open capture popup is NOT closed when an ad starts (the phrase came from content); only new interactions are blocked. The Cards button/panel stay usable.

## Tasks / Subtasks

- [x] `youtube-player-adapter.ts` — ad-scope the selectors in `getSubtitleSelectableCss()` (`:not(.ad-showing):not(.ad-interrupting)`); single injected block. New `youtube-player-adapter.test.ts` pins the scope.
- [x] `use-subtitle-capture.ts` — early return in `handleMouseUp` when `adapter.isAdPlaying()`; unit test (mouseup during ad creates no `selectedPhrase`).
- [x] `use-hover-to-pause.ts` — `!isAdPlaying()` first in `shouldHoldPaused()`; unit test (no hold during ad).
- [x] `content/App.vue` — `onCardsPlay` same-video defer via `deferSameVideoReplay` (bounded poll, cancelled on nav / superseded by a newer click, cleared on unmount); cross-video path unchanged.
- [x] `e2e/ad-quiescence.spec.ts` — with `#movie_player.ad-showing`: drag-select native caption does not open the popup, removing the class → selection works; Play same-video card during ad does not seek until the class is removed.
- [x] `e2e/COVERAGE.md` — section + the CSS-scope-is-unit-tested note.

## Dev Notes

### Scope fence — what this story IS NOT

- NOT hiding the Cards button or cards panel during ads (viewing saved cards is fine — only player/subtitle interaction is blocked).
- NOT closing an already-open capture popup on ad start (no work lost).
- NOT touching the rolling strip / its controls / the deck auto-replay opener — they are already ad-gated via `active` / the DD-17 opener.
- NOT changing ad DETECTION — reuse the existing `adapter.isAdPlaying()` (`ad-showing`/`ad-interrupting`).
- NO backend, storage, schema, or manifest change.

### Design (DD-21)

- Two primary layers: the CSS scope removes the affordance itself (cheapest, no race), the single `handleMouseUp` guard is the one JS boundary covering the whole capture pipeline — mirroring the "one enforcement boundary" shape already used for translate-vs-preset (DD-17) and hover-to-pause reconciliation (T-36).
- Ad state is read on demand via `adapter.isAdPlaying()` (per-call DOM read); no shared reactive `adPlaying` is introduced (the strip keeps its own rAF-fed ref).

## File List

- `packages/extension/src/lib/adapters/youtube-player-adapter.ts` — ad-scoped selectable CSS
- `packages/extension/src/lib/capture/use-subtitle-capture.ts` — ad guard
- `packages/extension/src/lib/capture/use-hover-to-pause.ts` — ad term in hold
- `packages/extension/src/entrypoints/content/App.vue` — same-video replay defer
- `packages/extension/e2e/ad-quiescence.spec.ts` — new
- `packages/extension/e2e/COVERAGE.md` — row

## Dev Agent Record

- Model: Claude (Fable 5), background session 2026-07-24, branch `story/10-2-ad-quiet-subtitle-interactions` (off story/10-1).

## Change Log

- 2026-07-24 — Story drafted (planning docs pass, Epic 10).
- 2026-07-24 — Implemented on `story/10-2-ad-quiet-subtitle-interactions` (off `story/10-1`). Unit (adapter CSS + capture + hover guards) + full e2e (159) green; typecheck clean. Status → review.
