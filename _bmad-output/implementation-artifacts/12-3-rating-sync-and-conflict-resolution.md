---
baseline_commit: ef5c20a
surface:
  - packages/backend/src/http/routes/cards.ts (POST /cards/:id/review)
  - packages/backend/src/services/cards-service.ts (review)
  - packages/backend/src/providers/cards-repository.ts (applyReview)
  - packages/extension/src/lib/sync/cards-api.ts (postReview)
  - packages/extension/src/lib/sync/sync-engine.ts (the review branch)
  - packages/extension/src/entrypoints/background.ts (wiring + merging hydration)
  - packages/extension/e2e/fake-backend/server.mjs (the review route)
  - packages/extension/e2e/review-sync.spec.ts
---

# Story 12.3: Rating Sync & Last-Write-Wins

Status: review

> Third story of Epic 12. Branches off the epic integration branch and merges back into it.
> Uses the seams story 12.1 shipped — the `review` outbox op and the pure `mergeSrsState` —
> and connects them to the network. No UI change.

## Story

As a language learner with an account,
I want the ratings I give to follow me to my other devices, even when I rated them offline,
so that my schedule is one schedule and not one per browser.

## Acceptance Criteria

**From the spec:** FR40; AC-93, AC-94; DD-26; SRS §4.17 "Sync"; §4.7 (the revised deferred
clause); dd.md §5.3 (`POST /cards/:id/review`). Epic breakdown: `epics.md` Story 12.3.

### Story-local clarifications (AC 12.3.n)

- **AC 12.3.0** — A sync request that arrives while a pass is running triggers one trailing
  pass rather than being dropped. Without it a rating given mid-pass waits for the next
  alarm — up to a minute of apparent nothing.

- **AC 12.3.1** — The last-write-wins comparison happens **in the database**, as part of the
  UPDATE's WHERE clause, not as a read-then-write in application code. Two devices racing
  cannot then both observe "mine is newer" and both win.
- **AC 12.3.2** — **Zero rows affected is success.** Either the incoming rating was older
  (the conflict is resolved in the stored row's favour) or the card is gone. Returning an
  error would wedge that op at the head of the outbox forever, blocking every later op.
- **AC 12.3.3** — A `404 not_found` on a review op is **dropped**, not retried, and does not
  count as a transient failure — so it cannot block the hydrate that follows.
- **AC 12.3.4** — `review()` never runs the card-limit precheck. Rating an existing card
  creates nothing, so a free account holding 100 cards must still be able to review.
- **AC 12.3.5** — The review UPDATE sets `updated_at` explicitly: the column has a default
  but no trigger, so a rating would otherwise leave the row's modification time stale.
- **AC 12.3.6** — Hydration is wired to `cardsRepo.mergeFromCloud`, not `setAll`. Cloud
  membership and every non-SRS field still win (align-on-403 is unchanged); only a card whose
  local rating is newer keeps its local schedule.

## Tasks / Subtasks

- [x] `providers/cards-repository.ts` — `applyReview`, scoped to `id` + `user_id` and
      conditional on `srs_reviewed_at` being null or older than the incoming one.
- [x] `services/cards-service.ts` — `review()`: no limit precheck, store errors → 503,
      zero rows → success.
- [x] `http/routes/cards.ts` — `POST /cards/:id/review`, validated by `ReviewRequestSchema`,
      `userId` from auth. No collision with `POST /`, `POST /bulk` or `DELETE /:id`.
- [x] `lib/sync/cards-api.ts` — `postReview`.
- [x] `lib/sync/sync-engine.ts` — the `review` branch in the flush loop and the 404 drop.
- [x] `entrypoints/background.ts` — `postReview` through `runAuthorized`; `applyHydration`
      switched to `mergeFromCloud`; the `syncInFlight` guard now schedules a trailing pass
      instead of dropping a request that arrives mid-pass (see Dev Notes).
- [x] `e2e/fake-backend/server.mjs` — `POST /cards/:id/review` with `ok | unavailable |
      network | not-found`, a counter, recorded bodies, and the **same** conditional-apply
      rule as the real repository, so the fake stays a faithful stand-in.
- [x] Unit tests: backend service (4), backend route (4), sync engine (5).
- [x] `e2e/review-sync.spec.ts` — 6 specs: delivery, offline-then-reconnect, an older rating
      losing, hydration not overwriting a newer local rating, a full free account still able
      to review, and the 404 drop.
- [x] `e2e/COVERAGE.md` — the story section, the `cardsReview` control modes, and the note
      that the first-sign-in merge makes "a card the cloud lacks" unconstructible here.

## Dev Notes

### Scope fence — what this story is NOT

- **No UI.** The session, the launcher and the sheet are 12.2 and unchanged here.
- **No player** (12.4).
- **No first-sign-in merge change.** `POST /cards/bulk` keeps its skip-on-conflict semantics;
  carrying local SRS state onto a pre-existing cloud card stays deferred (T-64).
- **No scheduler change** (12.1).

### Why a `review` op instead of re-posting the card

`POST /cards` runs the free-tier limit backstop and its conflict UPDATE overwrites
unconditionally — both are exactly wrong for a rating. The dedicated route is also what
lets the LWW rule live in SQL (AC 12.3.1).

### Follow-up: the trailing pass runs only after a DRAINED pass

Corrected on 2026-07-25 while forward-merging main. The first version chased any
request that had arrived mid-pass; the second gated it on "the outbox is non-empty".
Both were wrong in the same way: after a pass that FAILED, the ops are still queued, so
the check always passed and the worker immediately retried against a network — or a
session — that had just proven unhealthy. `refresh.spec.ts` caught it as a second token
refresh landing on top of a sign-out. The trailing pass now requires the finished pass
to have fully drained (`status === 'flushed'`), which is the only state that means
"the network is healthy right now"; a failed pass waits for the alarm, as it should.

### A real bug the e2e forced out: sync requests were silently dropped

`runSync` guarded against concurrent passes with a plain `syncInFlight` boolean and
**returned** when one was in flight. A rating enqueued during a pass — which is the common
case, since a session rates card after card — was therefore not synced until the next
~1 min alarm. The guard now remembers the request and runs one trailing pass afterwards
(a coalesce, not a queue: N requests during one pass still cost one extra pass). The
review-sync specs went from 25–31 s timeouts to 3–5 s, which is the observable proof.

### Observability in e2e

The steady-state alarm path is still not observable in an e2e window (COVERAGE.md), but the
outbox watch plus the trailing pass make a rating's delivery observable within seconds. The
offline test is the one that genuinely waits, because its reconnect is not tied to an
enqueue.

### Two pre-existing flaky specs

`card-karaoke.spec.ts:63` and `strip.spec.ts:192` — both drag-select based — failed once in
a full run and passed on a targeted re-run, as they had passed in the two earlier full runs
on this branch. Not touched by this story (which changes no capture or strip code); recorded
here rather than silently re-run.

## File List

- `packages/backend/src/providers/cards-repository.ts`, `services/cards-service.ts`,
  `http/routes/cards.ts` (+ their tests, and the shared service mocks in `auth.test.ts` /
  `translate.test.ts`)
- `packages/extension/src/lib/sync/cards-api.ts`, `sync-engine.ts` (+ test)
- `packages/extension/src/entrypoints/background.ts`
- `packages/extension/e2e/fake-backend/server.mjs`
- `packages/extension/e2e/review-sync.spec.ts` — new

## Dev Agent Record

- Model: Claude (Opus 5), background session 2026-07-25, branch
  `story/12-3-rating-sync-and-conflict-resolution` (off the Epic 12 review branch tip).

## Change Log

- 2026-07-25 — Implemented. Backend unit 226 green, extension unit 464 green, typecheck clean
  across all three packages. Full e2e: 180 specs, the 6 new ones green in 3–5 s each; two
  pre-existing drag-select specs flaked once in a full run and passed on re-run (see Dev
  Notes). Status → review.
