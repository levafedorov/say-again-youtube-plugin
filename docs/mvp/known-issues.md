# Known Issues — SayAgain MVP
**Updated:** 2026-07-31

Defects found during QA whose fix was **deliberately deferred** — recorded so the fix and its regression test are not forgotten. These are **not** intentional trade-offs (those are `T-xx` in `considerations.md`) and not review-debt items (those are `DW-xx` in `_bmad-output/implementation-artifacts/deferred-work.md`). Cite issues as `KI-xx`; add new ones with the next free id. Per `DEV_RULES.md` §7, a known bug that ships gets a `KI-xx` entry here — **unless a review already carries it**: a shipped bug already recorded as a `DW-xx` stays that `DW-xx`, and this file names it rather than opening a second entry for the same defect (one definition site, DOC_RULES rule 11). That is why the section below names ids it does not define.

## Open issues

None as `KI-xx` — and that is a statement about this register, not about the product. Four user-visible defects found in the 2026-07-23 full trunk review are live in the published `1.0.1` and are tracked as **DW-49** (a sign-out racing an in-flight sync can leave one account's cards on the device and later upload them into a *different* account — the review's worst finding), **DW-50** (the server-side 100-card limit is not atomic, so parallel saves can overshoot it), **DW-51** (a card saved while a hydration is in flight vanishes for up to a minute) and **DW-52** (the translation retry pass has no in-flight latch, so two passes can pay the vendor twice for one phrase). They deliberately stay in `deferred-work.md` and are **not** copied here: one defect described in two registers is exactly what the one-definition-site rule (DOC_RULES rule 11) forbids, and those rows already carry the reproduction, the file references and the fix direction. Read this section together with them.

## Resolved

### KI-1 — "Saved." confirmation never appeared on save (resolved, Story 6.1, 2026-07-16)

The user selected a phrase, pressed **Save**, and the card was saved and listed correctly — but the brief "Saved." confirmation never painted, so there was no explicit visual acknowledgment of the save. Root cause was an ordering bug in the pre-redesign save path (clearing the selection reset the feedback flag in the same Vue update cycle that set it). Found by the e2e harness (`packages/extension/e2e/save.spec.ts`, kept as `test.fixme`). **Fixed in Story 6.1:** the redesign's `PlayerBanner` shows the save confirmation via a `bannerSaved` flag that lives outside the selection-reset path; `save.spec.ts` was un-`fixme`'d and now serves as the regression test.
