# Batch journal — batch/trust-the-suite

**Opened:** 2026-08-10
**In it:** the suite proves what it claims: per-run e2e isolation (DW-94/DW-89), a fake backend no softer than the real one (DW-127/DW-114), seeded specs that really hydrate (DW-131), built-bundle checks that actually run in CI (DW-116/DW-118)

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## State

- **2026-08-10** — batch cut from `main` @ `5a0e3ea`. Architecture stage (§13.5) in flight on this
  branch: three decisions must be settled before fan-out — the harness isolation model (item A),
  where the built-bundle checks run in CI (item D), and the shape of the built-ins floor scanner
  (item D). Acceptance below is written against **observable behaviour** and does not depend on
  those three answers; the **public interface** per track is filled in when the architect reports,
  and fan-out does not start before it is.

**A note for every track author, and it is not decoration:** do NOT cite this journal's
acceptance ids (`AC A.1`, `AC C.3`, …) or its item letters in any file outside this one. This
file is deleted at close-out, and a citation to it becomes a pointer to nothing — it has already
happened in four batches, 219 citations in one (`DEV_RULES.md` §12.1, `DW-113`). In a test title
or a comment, state the criterion **in words**. `scripts/batches.mjs finish` will refuse to close
the batch while any such citation survives, so this costs a re-write at the worst possible moment.

## Items and acceptance

Acceptance is the bar the reviewer measures against and the only thing the test author reads
(§13.4, §13.6). "Observable" means: something a person or a machine can watch happen.

### Item A — two e2e runs in one worktree stop destroying each other (DW-94, DW-89)

| id | Acceptance |
|---|---|
| AC A.1 | Two e2e runs started from the **same worktree** at the same time both run to completion, and neither observes the other's state: run 1's fake backend is never reset, reconfigured or torn down by run 2, and neither run's built extension directory is deleted underneath it. |
| AC A.2 | A runner or fake backend **orphaned by an earlier session** cannot reach a new run. Either the new run is unreachable by it, or the new run refuses to start and names the orphan. What must NOT happen is the shipped behaviour today: silently sharing it. |
| AC A.3 | Any collision that remains possible under the chosen model **reports itself in one line naming the cause and the holder** — never as `Built e2e extension not found`, never as a failed product assertion. This is the expensive half of `DW-94`: the failures are today indistinguishable from product breakage. |
| AC A.4 | `pnpm --filter @say-again/extension e2e:build` and `… e2e` remain **one command each with nothing to launch by hand**, which is the property `e2e/README.md` promises. `e2e:live` and `e2e:firefox` are untouched — they use the production build and the main worktree (§4.7). |
| AC A.5 | The run prints which port and which output directory it is using, so a human reading two consoles can tell which run they are looking at. |
| AC A.6 | The full suite still passes under the new model, with no test rewritten to accommodate it. |

### Item B — the fake backend is no softer than the real one (DW-127, DW-114)

| id | Acceptance |
|---|---|
| AC B.1 | `POST /translate` at the fake backend with a body whose media type is **not** `application/json` is refused with **400** and the error envelope the real route answers (`{ error: { code: 'validation_failed', … } }`, `packages/backend/src/http/routes/translate.ts`). Parameters and casing are tolerated exactly as the real route tolerates them — `application/json; charset=utf-8` is accepted, so an honest client is not broken by a charset. |
| AC B.2 | A refused request **does not advance the translate counters** in `GET /__test/state`: a spec asserting "the vendor was called once" cannot be satisfied by a refusal. |
| AC B.3 | An `OPTIONS` preflight to the routes the extension calls answers with the **same headers the real middleware sets** (`packages/backend/src/http/middleware/cors.ts`) and a success status — not the 404 the fake gives today, which is the identical hole that killed translation, sync and sign-in on Firefox. |
| AC B.4 | The **whole existing e2e suite still passes** with the fake made strict. If a spec goes red, that is a finding about the client and is reported as one — it is never grounds for loosening the fake back. |

### Item C — a seeded spec really hydrates, or says it does not (DW-131)

| id | Acceptance |
|---|---|
| AC C.1 | Every spec that seeds the **fake cloud** does so with ids that pass `CardSchema` (`packages/shared/src/cards.ts:8` — `z.uuid()`), so `listCards` no longer rejects the whole list and silently skips hydration (`lib/sync/cards-api.ts:145-153`). |
| AC C.2 | `review-sync.spec.ts`'s AC-94 test proves the cloud list was **applied**, not merely **fetched**: it carries a positive control — a cloud-only card that must reach the local store — instead of gating on `counts.cardsGet` increasing. |
| AC C.3 | **Anti-vacuity, demonstrated not asserted:** deliberately breaking the production merge path (DD-26) makes that test go **red**. The demonstration is reported with the exact edit used and the observed failure. This is the method that found the defect in the first place and it is the only thing that proves the repair. |
| AC C.4 | If AC-94 turns out **not to hold** once hydration really runs, it is reported as a **product finding** with a reproduction — never repaired by adjusting the test. A product finding here does not fail the item; hiding one does. |
| AC C.5 | The sweep is complete and **stated as a list**: every spec file that seeds the fake cloud is named, with what was found in each. A silent "checked them all" does not satisfy this. |

### Item D — CI actually looks at the built bundle (DW-116, DW-118)

| id | Acceptance |
|---|---|
| AC D.1 | On a CI run the conditional suites in `src/store-icon.acceptance.test.ts` and `src/build-targets.acceptance.test.ts` **execute instead of skipping**, and the run's own output shows it (the icon suite goes from 13 passed / 10 skipped to 23 passed). Any assertion that still cannot run in CI is named, with the reason. |
| AC D.2 | Corrupting the artwork **inside the built bundle** makes CI red. The end-to-end assertion that the bundled icon is byte-identical to the store's is the through-line of the whole icon fix and is currently the headline casualty of the skip. |
| AC D.3 | A check exists that reads the **built** bundles for JavaScript built-ins newer than the declared `minimum_chrome_version`. It is **green on today's code** — which already carries `toSorted`/`toReversed`/`toSpliced` (Chrome 110) against a declared floor of 111 — and **red** when a built-in above the floor is introduced. A check that cannot be landed green on the current tree is not this item's answer. |
| AC D.4 | That check runs in CI against a **real bundle**, not a fixture. |
| AC D.5 | The list of built-ins and their Chrome versions has **one definition site** and a written maintenance rule, so the check does not become the next drift problem — `DW-118` warns explicitly that this list must not be written in a hurry. Firefox's `strict_min_version` is either covered or explicitly excluded, in writing. |

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
