---
baseline_commit: 461e4be0bc964b0b210d031dd01094554e675728
surface:
  - packages/extension/src/entrypoints/content/index.ts (same-video churn guard)
  - packages/extension/e2e/deck-replay.spec.ts (hydration test re-aimed at no-flicker)
---

# Story 10.3: Same-Video Hydration Churn Does Not Rebuild the App

Status: review

> Follow-up to Story 10.1 completing the DD-20 mount boundary for watch pages — no new
> spec ids; it revises the watch clause of AC-86 and the DD-20 note. Branches off the
> `review/epic-10-quiet-load-ad-quiescence` tip (baseline above), merges back into it.

## Story

As a language learner,
I want the extension to stop flickering when a video finishes loading,
so that a card opened from the deck on the new video appears once and stays, instead of
blinking out and back in.

> Reported by Lev: switching video via the deck (a full reload) → on the destination the
> deck replica "pops out, goes back in, pops out again". Root cause: while YouTube hydrates
> the destination it churns the watch URL several times on the SAME video (drops `?t=`, adds
> tracking params like `&pp=`); the `wxt:locationchange` handler rebuilt the whole Vue app on
> each churn, tearing the auto-opened replica (DD-17) down and reopening it every time. The
> Epic 10 boundary (DD-20) already skipped this for dashboard→dashboard but not for watch.

## Acceptance Criteria

**From the spec:** revises AC-86 (watch clause) — `srs.md` §6; SRS §4.16; FR31; DD-20 (extended); DD-17 (updated). Epic breakdown: `epics.md` Story 10.3.

### Story-local clarifications (AC 10.3.n)

- **AC 10.3.1** — The `wxt:locationchange` handler (`content/index.ts`) skips the teardown+remount when the surface is `watch`, one is already mounted, and the new URL's `?v=` equals the mounted video id (`mountedVideoId`). A different `?v=` still does the full per-video remount (the load-bearing store reset, DD-19).
- **AC 10.3.2** — `mountedVideoId` is set from `window.location.href` at mount-commit time (watch only; `''` otherwise) and cleared in `removeUi`.
- **AC 10.3.3** — An already-open deck replica therefore survives same-video hydration churn (and a mid-roll ad) as the same DOM node — no flicker — consistent with Story 10.2 (AC-87: an already-open popup is not torn away by an ad).

## Tasks / Subtasks

- [x] `content/index.ts` — `watchVideoId()` helper; `mountedVideoId` tracking; same-`?v=` watch guard in the locationchange handler (alongside the existing dashboard guard).
- [x] `e2e/deck-replay.spec.ts` — the former "survives a hydration remount and appears only AFTER the ad" test re-aimed: a same-video churn (+ mid-roll ad) does NOT rebuild the app; the replica stays visible and the shadow host is the same element (identity check).
- [x] Docs: DD-20 (watch same-video clause), DD-17 (update note), AC-86 + SRS §4.16 + FR31 (watch clause), epics.md Story 10.1 AC-86 + new Story 10.3.

## Dev Notes

### Scope fence — what this story IS NOT

- NOT changing the different-video remount (DD-19) — a real `?v=` change still fully remounts (verified by `navigation.spec.ts › re-initializes on navigation to another video`).
- NOT changing the DD-17 latch / ad-aware first-open opener — the first open on the destination and the cross-video handoff are unchanged; this only stops the redundant same-video rebuilds after it.
- NOT touching mount readiness (10.1) or ad quiescence (10.2) behavior.
- NO backend, storage, schema, or manifest change.

## File List

- `packages/extension/src/entrypoints/content/index.ts` — same-video churn guard
- `packages/extension/e2e/deck-replay.spec.ts` — hydration test re-aimed
- `docs/mvp/dd.md`, `docs/mvp/srs.md`, `_bmad-output/planning-artifacts/epics.md` — revised AC-86 / DD-20 / DD-17 / §4.16

## Dev Agent Record

- Model: Claude (Fable 5), background session 2026-07-24, branch `story/10-3-same-video-no-remount` (off the review branch tip).

## Change Log

- 2026-07-24 — Implemented; unit 402 + full e2e 159 green, typecheck clean. Status → review.
