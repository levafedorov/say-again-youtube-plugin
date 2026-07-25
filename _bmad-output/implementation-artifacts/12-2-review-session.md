---
baseline_commit: 522de98
surface:
  - packages/extension/src/lib/review/review-queue.ts (the due queue)
  - packages/extension/src/stores/review.ts (the session)
  - packages/extension/src/components/redesign/ReviewSheet.vue
  - packages/extension/src/components/redesign/CardsPanel.vue (header launcher only)
  - packages/extension/src/entrypoints/content/App.vue (review wiring)
  - packages/extension/src/entrypoints/content/DashboardApp.vue (review wiring)
  - packages/extension/e2e/review-session.spec.ts
  - packages/extension/e2e/COVERAGE.md
---

# Story 12.2: The Review Session

Status: review

> Second story of Epic 12, on top of 12.1's contract and scheduler. Branches off the epic
> integration branch and merges back into it, not into `main`. Runs entirely over local
> cards: no network, no player. Story 12.3 adds the cloud round-trip, 12.4 the player.

## Story

As a language learner,
I want to press the review button and be taken through my due cards one at a time,
so that I actually remember the phrases I saved instead of just collecting them.

## Acceptance Criteria

**From the spec:** FR36, FR37, FR38; AC-16, AC-41, AC-43, AC-91, AC-92, AC-96; AC-17 (the
UI half — the scheduling half is 12.1); AC-93 (the "saved now is due now" half); NFR20;
UX-DR-21, UX-DR-22; SRS §4.17. Epic breakdown: `epics.md` Story 12.2.

### Story-local clarifications (AC 12.2.n)

- **AC 12.2.1** — **"N cards" means N distinct cards.** A card sent back by "Again" is shown
  again but does not lengthen the session; the progress counter counts finished cards. This
  is specified nowhere else and is the difference between an honest counter and one that
  silently grows while the learner struggles.
- **AC 12.2.2** — A card may be sent back by "Again" at most `MAX_AGAIN_REPEATS` (3) times per
  session. Without a cap a card the learner keeps failing makes the session unendable.
- **AC 12.2.3** — The summary headline counts **distinct cards**; the four tallies count
  **ratings given**, so a card answered Again then Good appears in both columns and the
  columns may total more than the headline. The mockup's note is corrected to say so.
- **AC 12.2.4** — The due badge counts the whole collection, **not** the "this video only"
  filtered view: the filter is a browsing convenience, not a scope for the learning loop.
- **AC 12.2.5** — The badge shows `99+` above 99. A three-digit badge shifts the header, and
  past 99 the exact number is not actionable.
- **AC 12.2.6** — The review store is **not persisted**. A reload aborts the session; every
  rating already given is already durable on the cards (DD-26), so there is nothing to restore.
- **AC 12.2.7** — The "now" behind the due calculation advances (a 30 s tick, plus a fresh
  stamp when the sheet opens). A frozen "now" — the bug the e2e caught — leaves a card saved
  after mount permanently missing from the badge.

## Tasks / Subtasks

- [x] `lib/review/review-queue.ts` — `dueCards`, `nextDueAt`, `takeSession`, `sessionSizeBounds`.
- [x] `stores/review.ts` — the phase machine (`closed → start | caughtUp → card → summary`),
      the frozen queue, the Again re-queue with its cap, the tally, and `previews` off the
      scheduler.
- [x] `components/redesign/ReviewSheet.vue` — presentational sheet: start / all caught up /
      card (listen + reveal) / summary, with a `media` slot for story 12.4.
- [x] `components/redesign/CardsPanel.vue` — the header launcher, its badge, and the
      `openReview` emit. Presentational-only rule preserved (props in, emits out).
- [x] `content/App.vue` + `DashboardApp.vue` — mount the sheet inside the panel's own fixed
      container so it is bounded by the panel (AC-91); wire the due count and the handlers.
- [x] Unit tests: `review-queue.test.ts` (14), `stores/review.test.ts` (16).
- [x] `e2e/review-session.spec.ts` — 15 specs across entry, the card, ending, and reach.
- [x] `e2e/COVERAGE.md` — the new story section, the `seedCards` v2 note, `makeDueCards`, and
      what stays manual until 12.4.
- [x] `docs/mvp/dd/minimal-design-review.html` — corrected the summary note (AC 12.2.3), per
      DEV_RULES §7.2 (the doc a change invalidates is fixed in the same branch).

## Dev Notes

### Scope fence — what this story is NOT

- **No player.** The media half renders the text-only floor via its default slot content.
  The embedded player and the relay page are 12.4 — this story proves the session is fully
  usable without them, which is what makes the 12.4 fallback cheap.
- **No network.** Nothing here sends a rating; it calls 12.1's `recordReview`, which writes
  locally and queues. The endpoint, the flush and the hydration merge are 12.3.
- **No new spec ids**, no schema change, no backend change, no migration.
- **No statistics, no daily-limit setting, no cram mode** (T-8, T-63).

### A real bug the e2e caught

The first version stamped "now" once at app mount and reused it for the badge. A card saved
during that page session therefore had a `srs_due_at` *later* than that frozen stamp and was
never counted as due — you would save a card, open the panel, and the badge would still read
zero. Fixed with a slow tick plus a fresh `Date` inside the computed (AC 12.2.7). Worth
recording because the unit tests could not have found it: they pass "now" in explicitly.

### Where the sheet lives

Inside `.cardsSlide` — the same fixed container the panel fills — as an absolutely positioned
overlay. That is what makes "inside the panel's bounds" (AC-91) true by construction rather
than by matching numbers, and it keeps `CardsPanel.vue` presentational (no sheet inside it).
It inherits the panel's `data-sa-theme`, so the sheet follows YouTube's theme like the panel.

## File List

- `packages/extension/src/lib/review/review-queue.ts`, `review-queue.test.ts` — new
- `packages/extension/src/stores/review.ts`, `review.test.ts` — new
- `packages/extension/src/components/redesign/ReviewSheet.vue` — new
- `packages/extension/src/components/redesign/CardsPanel.vue`
- `packages/extension/src/entrypoints/content/App.vue`, `DashboardApp.vue`
- `packages/extension/e2e/review-session.spec.ts` — new
- `packages/extension/e2e/COVERAGE.md`
- `docs/mvp/dd/minimal-design-review.html` — summary note corrected

## Dev Agent Record

- Model: Claude (Opus 5), background session 2026-07-25, branch `story/12-2-review-session`
  (off the Epic 12 review branch tip).

## Change Log

- 2026-07-25 — Implemented. Extension unit 459 green (30 new), typecheck clean, full e2e
  174/174 green (15 new). Status → review.
