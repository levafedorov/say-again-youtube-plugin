---
baseline_commit: 1743d67943dabbda01b60c771031e67b4fc23d19
surface:
  - packages/extension/src/components/redesign/SubtitleReel.vue
  - packages/extension/e2e/strip.spec.ts
  - docs/mvp/srs.md (§4.13 strip bullet, AC-75)
  - docs/mvp/ux.md (UX-DR-14)
  - _bmad-output/planning-artifacts/epics.md (Epic 8 breakdown — landed once here for all three stories)
---

# Story 8.1: Solid Subtitle Plates

Status: review

## Story

As a language learner,
I want the history and upcoming subtitle lines to sit on solid black plates,
so that the strip stays readable over bright video scenes.

> **Smallest story of Epic 8, one component.** Today the non-current strip lines have a translucent plate (`rgba(8,8,8,0.5)`) **and** an element-level `opacity` that dims the whole line with distance — over a bright scene the text washes out. The fix: the plate becomes fully opaque black on every line, and the distance dimming moves off the element onto the **text color alpha** (same curve), so depth perception is preserved while the plate never lets the video bleed through. This branch also lands the Epic 8 requirement definitions (AC-75…AC-78, FR29/FR30, UX-DR-14…16, DD-17, T-59) and the epic breakdown — requirements-first per DEV_RULES §2, so stories 8.2/8.3 cite existing ids.

## Acceptance Criteria

**Verbatim from the epic (Story 8.1):**

1. **Given** the rolling strip with a live transcript, **When** I look at a non-current (history/upcoming) line, **Then** it sits on a **fully opaque black plate** — no element-level transparency — while the text alone dims with distance on the existing curve, and the current line remains visually distinct (AC-75, UX-DR-14).
2. **Given** the strip's existing interactions, **When** I use karaoke, drag-selection, line click/seek, wheel history scroll, hover-to-pause, and "back to now", **Then** they all behave exactly as before (regression: AC-73, AC-74 stay intact).

### Story-local clarifications (AC 8.1.n)

- **AC 8.1.1** — Computed `background-color` of a `.other` line is `rgb(0, 0, 0)` and its computed `opacity` is `1`; the inline text color is `rgba(255, 255, 255, α)` with `α = max(0.5, 0.98 − distance·0.12)` — the pre-story curve, unchanged.
- **AC 8.1.2** — The current line's plate is aligned to the same solid `#000` (was `rgba(0,0,0,0.95)`): with fully opaque neighbors, a 95 %-opaque current plate would read as the *current* line being the translucent one. Visually near-identical; recorded here as the deliberate call.
- **AC 8.1.3** — `background-clip: padding-box` on `.line` is kept and is now **load-bearing**: the transparent top/bottom borders create the invisible inter-line gap, and without the clip an opaque plate would paint under the borders and visually merge adjacent lines.

## Tasks / Subtasks

- [x] Docs first (this file's `surface`): SRS §4.13 strip bullet + AC-75 (and the rest of the Epic 8 definitions: AC-76…78, FR29/30, UX-DR-14…16, DD-17, T-59), `epics.md` Epic 8 breakdown.
- [x] `SubtitleReel.vue`: `.other` background → `#000`; `.cur` background → `#000` (AC 8.1.2); comment on the now-load-bearing `background-clip`.
- [x] `SubtitleReel.vue`: replace the inline `opacity: dimOpacity(i)` binding with `color: dimTextColor(i)`; `dimTextColor` returns `rgba(255,255,255,α)` on the existing curve (AC 8.1.1).
- [x] E2E (`strip.spec.ts`): new test — non-current line has `rgb(0,0,0)` plate, `opacity: 1`, dimmed white text color; current line stays distinct.
- [x] Verify: typecheck green, 354 unit tests green, full e2e suite green (127 passed, incl. the new plates test). Manual gate for Lev (bright-scene legibility, fullscreen/theater, selection highlight readability) — pending.

## Dev Notes

### Scope fence — what this story IS NOT (defer, do not build)

- No layout, typography, or sizing changes to the strip; no changes to the subzone mask fade.
- No changes to `RollingSubtitles.vue`, `App.vue`, or any capture/loop logic.
- No redesign of the karaoke pill or the selection overlay (`use-selection-overlay.ts` untouched).
- Stories 8.2/8.3 own the deck-replay and in-card-karaoke work — nothing from them lands here even though their requirement ids do (definitions only).

### Implementation notes

- `SubtitleReel.vue` line ~34: class binding `i === currentIndex ? $style.cur : $style.other`; line ~35: the inline style to change.
- `dimOpacity(i)` (lines ~110-113) keys off `view` (the line the viewer is centred on), **not** `currentIndex` — keep that: `dimTextColor` must key off the same `view` so scrolled-away browsing keeps its depth cue.
- Non-current lines are plain text nodes (no child spans — karaoke `.kw` spans exist only on the current line), so `color` alpha is a complete substitute for element opacity there; no DOM change needed.
- `.line` keeps `color: #fff` as the base; the inline color simply overrides it on non-current lines.

### Testing standards

- E2E runs against the built extension over local snapshots (`e2e/README.md`); Playwright pierces the shadow root, so `getComputedStyle` assertions on `.other`/`.cur` work directly. Add the test to the existing strip describe-block, following its `postStripTranscript` setup pattern.
- No unit tests: `dimTextColor` is a one-line pure formatter already covered by the e2e computed-style assertion.

## File List

- `packages/extension/src/components/redesign/SubtitleReel.vue` — plates + dimTextColor
- `packages/extension/e2e/strip.spec.ts` — new computed-style test (8.1, AC-75)
- `docs/mvp/srs.md`, `docs/mvp/ux.md`, `docs/mvp/dd.md`, `docs/mvp/considerations.md` — Epic 8 requirement definitions
- `_bmad-output/planning-artifacts/epics.md` — Epic 8 breakdown
- `_bmad-output/implementation-artifacts/sprint-status.yaml` — regenerated (Epic 8 rows)

## Dev Agent Record

- Model: Claude (Opus 4.8), background bmad session 2026-07-23.
- Verification: `pnpm --filter extension typecheck` ✓; `pnpm --filter extension test` 354/354 ✓; `pnpm --filter @say-again/extension e2e:build` 127/127 ✓.
- Branch rebased onto origin/main (7ec0baf) after the 2026-07-23 review-docs merges; one srs.md §4.13 conflict resolved (kept main's updated fallback-floor wording + this story's new bullets).

## Change Log

- 2026-07-23 — Story created; Epic 8 requirement definitions landed in srs/ux/dd/considerations/epics (this branch).
- 2026-07-23 — Implementation + e2e test done; all suites green; Status → review.
