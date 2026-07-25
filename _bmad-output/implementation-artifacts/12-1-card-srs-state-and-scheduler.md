---
baseline_commit: 06fd55feaac3f8d7ac3f6d4a30a4199b725df655
surface:
  - packages/shared/src/srs (scheduler interface + SM-2)
  - packages/shared/src/cards.ts (SRS fields, normalisation, ReviewRequestSchema)
  - packages/extension/src/lib/storage/card.ts (schema version, buildCard)
  - packages/extension/src/lib/storage/cards-repository.ts (v1→v2 migration, mergeFromCloud)
  - packages/extension/src/lib/storage/outbox-repository.ts (review op + coalescing)
  - packages/extension/src/lib/review/record-review.ts (the rating write path)
  - packages/extension/src/lib/sync/hydration-merge.ts (pure LWW merge)
  - packages/backend/src/providers/cards-repository.ts (column lists only)
  - packages/backend/migrations/007_cards_srs_state.sql
  - packages/extension/e2e/helpers.ts (seed schema version + due-card helper)
---

# Story 12.1: Card SRS State & the Swappable Scheduler

Status: review

> First story of Epic 12. Branches off the epic integration branch
> `review/epic-12-spaced-repetition-review` (baseline above) and merges back into it, not into
> `main`. No UI in this story — it lands the contract, the algorithm, the storage shape and the
> database columns so 12.2 (the session) and 12.3 (rating sync) can run in parallel on top.

## Story

As a language learner,
I want every card I save to carry its own review schedule,
so that the extension knows what to show me and when, on this device and in my account.

## Acceptance Criteria

**From the spec:** FR33; AC-17; A-19, A-20; DD-22, DD-23 (and the parts of DD-24 that are pure —
the `review` outbox op and the hydration merge function); SRS §4.17 "Scheduling state".
Epic breakdown: `epics.md` Story 12.1.

### Story-local clarifications (AC 12.1.n)

- **AC 12.1.1** — The scheduler is reached only through the `scheduler` binding exported from
  `packages/shared/src/srs`. No consumer imports `sm2` directly, and no consumer restates a
  scheduling rule: the rating-button intervals come from `scheduler.preview()`.
- **AC 12.1.2** — `preview(state, now)` and `next(state, rating, now)` agree for every rating and
  every card age. This is asserted as a property, not by example, because a drift between them
  would show the user an interval the button does not deliver.
- **AC 12.1.3** — The v1 → v2 storage migration is exported as a pure function
  (`migrateCardsV1ToV2`) so it is unit-testable; the unit tests replace `defineItem` wholesale and
  would otherwise never run the migration chain at all.
- **AC 12.1.4** — `mergeFromCloud` performs its read-merge-write **inside one enqueued write-chain
  operation**. A test interleaves a concurrent `update()` with a hydrate and asserts the rating
  survives — the failure mode a `getAll()` + `setAll()` pair would have.
- **AC 12.1.5** — The SRS fields are **not** part of the PK-conflict UPDATE in the backend's
  `create()`. A re-save must never roll a schedule back; only `POST /cards/:id/review` (story 12.3)
  writes them onto an existing row, and it does so conditionally.
- **AC 12.1.6** — `seedCards` in the e2e harness writes `cards$: { v: 2 }`. Left at v1, every
  seeded spec would silently run the migration over the data it had just set up.

## Tasks / Subtasks

- [x] `packages/shared/src/srs/{types,sm2,index}.ts` — `Rating`, `SrsState`, `Scheduler`; SM-2 with
      Anki-style learning steps; the single `scheduler` binding; `DEFAULT_SESSION_SIZE`.
- [x] `packages/shared/src/cards.ts` — five optional `srs_*` fields, `withSrsDefaults`,
      `toSrsState`/`fromSrsState`, `ReviewRequestSchema`; re-exported from the barrel.
- [x] `packages/extension/src/lib/storage/card.ts` — `CARDS_SCHEMA_VERSION = 2`; `buildCard` stamps
      the initial state from the scheduler (a saved card is due immediately).
- [x] `packages/extension/src/lib/storage/cards-repository.ts` — the v1 → v2 migration and
      `mergeFromCloud`.
- [x] `packages/extension/src/lib/storage/outbox-repository.ts` — the `review` op, its coalescing
      rules (fold into a pending create, keep the newest, cancelled by a delete) and its dequeue.
- [x] `packages/extension/src/lib/review/record-review.ts` — local write first, then enqueue.
- [x] `packages/extension/src/lib/sync/hydration-merge.ts` — the pure last-write-wins merge.
- [x] `packages/backend/src/providers/cards-repository.ts` — the five columns in the select list, the
      read mapping, and both insert paths (via `srsColumns`, normalised).
- [x] `packages/backend/migrations/007_cards_srs_state.sql` — written and **applied to the live
      Supabase project** (approved by Lev): 106 existing cards backfilled, `srs_due_at = created_at`
      on all of them, no nulls left.
- [x] `packages/extension/e2e/helpers.ts` — seed version v2, SRS fields on `SeedCard`, and a
      `makeDueCards(n, minutesAgo)` helper for story 12.2.
- [x] Unit tests: `sm2.test.ts` (17), `cards.test.ts` (9), `hydration-merge.test.ts` (9),
      outbox review cases (8), migration + `mergeFromCloud` cases (6), `record-review.test.ts` (5).

## Dev Notes

### Scope fence — what this story is NOT

- **No UI.** No review sheet, no entry point in the cards panel, no session store — that is 12.2.
- **No network.** The `POST /cards/:id/review` route, the API client, the SyncEngine flush branch
  and the wiring of `mergeFromCloud` into `applyHydration` are all **12.3**. This story ships the
  op type, the coalescing and the pure merge function so both can be built without waiting on
  each other; nothing here sends anything.
- **No player.** The relay page and the embedded player are 12.4.
- **No statistics, no export, no daily-limit setting** (T-8, T-62).

### Why the fields are optional in the schema

`CardSchema` declares the five fields optional (A-20) so an extension built before Epic 12 can keep
posting cards to a backend that already has the new columns — the deploy order is backend first,
extension second. "Optional in the schema" never leaks into the code: every consumer goes through
`withSrsDefaults`, which is the single normalisation site.

### Why SRS state goes ON the card, unlike the translation-retry bookkeeping (T-34)

Retry bookkeeping is machinery and lives in its own local item. A review schedule is the learner's
own data, must survive sync, and makes the due queue a plain filter over the card list the extension
already holds — which is what makes the queue correct offline for free (DD-22).

### Database

The live schema is the source of truth (`packages/backend/migrations/` is a partial mirror — 003/004
were never committed). `007_cards_srs_state` was applied through the Supabase MCP after explicit
approval. Verified afterwards: 106 cards, 0 with a null `srs_due_at`, all at the defaults, none
carrying a rating timestamp.

## File List

- `packages/shared/src/srs/types.ts`, `sm2.ts`, `index.ts`, `sm2.test.ts` — new
- `packages/shared/src/cards.ts`, `cards.test.ts`, `index.ts`
- `packages/extension/src/lib/storage/card.ts`, `cards-repository.ts`, `outbox-repository.ts` (+ their tests)
- `packages/extension/src/lib/review/record-review.ts`, `record-review.test.ts` — new
- `packages/extension/src/lib/sync/hydration-merge.ts`, `hydration-merge.test.ts` — new
- `packages/backend/src/providers/cards-repository.ts`
- `packages/backend/migrations/007_cards_srs_state.sql` — new
- `packages/extension/e2e/helpers.ts`

## Dev Agent Record

- Model: Claude (Opus 5), background session 2026-07-24/25, branch
  `story/12-1-card-srs-state-and-scheduler` (off the Epic 12 review branch tip).
- Zod Mini's optional/default API was confirmed against the Zod v4 MCP before writing the schema,
  per CLAUDE.md's MCP rule.

## Change Log

- 2026-07-25 — Implemented. Unit: shared 26, extension 430, backend 218 — all green. Typecheck clean
  across all three packages. Full e2e suite 159/159 green (the seed-version change was the risk;
  it is covered). Supabase migration 007 applied and verified. Status → review.
