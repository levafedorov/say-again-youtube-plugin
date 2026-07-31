# Documentation Map

Updated: 2026-07-30

The entry point to everything written about this project. Rules first, then the
documents, then where every ID namespace is defined.

## The three rulebooks

| File | Governs |
|---|---|
| `DEV_RULES.md` | How work is planned, branched, built, reviewed and merged (diagrams: `process/`) |
| `DOC_RULES.md` | Which documents exist, their stage structure, how they are written |
| `DELIVERY.md` | How merged work reaches users: CI, CD, dev/prod split, rollout, verification |

## The documents

**`docs/` is the specification (what and why). `_bmad-output/` is the execution record
(what was done, when).** IDs are defined in `docs/` (one exception: DW-xx); execution
artifacts cite them.

| Question | Read |
|---|---|
| What is the business? | `brs.md` |
| What must the MVP do for the user? | `mvp/urs.md` |
| What must the system do? (FR/NFR/A/AC/CON registers) | `mvp/srs.md` |
| How is it designed? (DD-01…27) | `mvp/dd.md` + diagrams/mockups in `mvp/dd/` |
| What are the UX requirements + mockup map? (UX-DR) | `mvp/ux.md` |
| What did we deliberately give up? (T-xx) | `mvp/considerations.md` |
| What is broken and known? (KI-xx) | `mvp/known-issues.md` |
| What is the full product vision? | `target/urs.md`, `target/srs.md` |
| What was the prototype? (frozen) | `prototype/` |
| How does a change reach real users? (CI, CD, prod bootstrap) | `DELIVERY.md` + diagrams in `delivery/` |
| What does the Chrome Web Store listing say? (copy, permission justifications, data disclosures) | `store/listing.md` + assets in `store/` |
| Loose future ideas / research notes | `temp/` |
| Epic → story breakdown | `_bmad-output/planning-artifacts/epics.md` |
| Story records, retros | `_bmad-output/implementation-artifacts/` |
| Story statuses (generated — never hand-edit) | `…/implementation-artifacts/sprint-status.yaml` |
| Which batches are open right now (managed by `scripts/batches.mjs`) | `…/implementation-artifacts/open-batches.md` |
| What is happening inside the open batch | `…/implementation-artifacts/batch-journal.md` — **only on that batch's branch**, deleted at close-out |
| Deferred debt register (DW-xx) | `…/implementation-artifacts/deferred-work.md` |
| Narrative project history | `_bmad-output/decision-log.md` |
| What do the e2e tests cover? | `packages/extension/e2e/COVERAGE.md` |
| What is broken in production, as Lev saw it (screenshots per version) | `prod-reports/<version>/` + its `README.md` |
| How a batch of work flows from Lev to `main` (the picture) | `process/batch-process.drawio`; the small path: `process/fast-fix-process.drawio` |

## Reading order for a newcomer

1. Root `README.md` — what the product is and how to run it.
2. `mvp/urs.md` → `mvp/srs.md` — what it must do.
3. `mvp/dd.md` — how it is built (then `mvp/ux.md` for the visual layer).
4. `mvp/considerations.md` — what was traded away and why.
5. `_bmad-output/decision-log.md` — how it got here.

## ID ownership — one definition site each

| Namespace | Defined in | Meaning |
|---|---|---|
| UN-xx | `mvp/urs.md` (vision superset: `target/urs.md`) | user need |
| CON-xx | `urs.md` (user-facing) / `srs.md` (system) | constraint |
| FR-xx, NFR-xx, A-xx | `mvp/srs.md` §§5–8 | system requirements |
| AC-xx | `mvp/srs.md` (vision superset: `target/srs.md`) | spec-level acceptance criterion |
| AC `<story>.<n>` | that story's file | story-local acceptance criterion |
| DD-xx | `mvp/dd.md` | design decision |
| UX-DR-xx | `mvp/ux.md` | UX design requirement |
| T-xx | `mvp/considerations.md` | accepted trade-off |
| KI-xx | `mvp/known-issues.md` | known issue |
| DW-xx | `_bmad-output/implementation-artifacts/deferred-work.md` | deferred debt item |
| Story N.M | `_bmad-output/planning-artifacts/epics.md` | story spec |
