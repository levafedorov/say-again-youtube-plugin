# Known Issues — SayAgain MVP
**Updated:** 2026-07-23

Defects found during QA whose fix was **deliberately deferred** — recorded so the fix and its regression test are not forgotten. These are **not** intentional trade-offs (those are `T-xx` in `considerations.md`) and not review-debt items (those are `DW-xx` in `_bmad-output/implementation-artifacts/deferred-work.md`). Cite issues as `KI-xx`; add new ones with the next free id. Per `DEV_RULES.md` §7, a known bug that ships gets a `KI-xx` entry here.

## Open issues

None currently.

## Resolved

### KI-1 — "Saved." confirmation never appeared on save (resolved, Story 6.1, 2026-07-16)

The user selected a phrase, pressed **Save**, and the card was saved and listed correctly — but the brief "Saved." confirmation never painted, so there was no explicit visual acknowledgment of the save. Root cause was an ordering bug in the pre-redesign save path (clearing the selection reset the feedback flag in the same Vue update cycle that set it). Found by the e2e harness (`packages/extension/e2e/save.spec.ts`, kept as `test.fixme`). **Fixed in Story 6.1:** the redesign's `PlayerBanner` shows the save confirmation via a `bannerSaved` flag that lives outside the selection-reset path; `save.spec.ts` was un-`fixme`'d and now serves as the regression test.
