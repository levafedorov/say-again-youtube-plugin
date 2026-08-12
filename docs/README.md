# Documentation Map

Updated: 2026-08-12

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
| How is it designed? (DD-01…42) | `mvp/dd.md` + diagrams/mockups in `mvp/dd/` |
| What are the UX requirements + mockup map? (UX-DR) | `mvp/ux.md` |
| What did we deliberately give up? (T-xx) | `mvp/considerations.md` — grouped **by subsystem**, because a trade-off is looked up by subject, never by urgency. Every row carries a `Status:` line saying whether it is still in force |
| What is broken and known? (KI-xx) | `mvp/known-issues.md` |
| What is the full product vision? | `target/urs.md`, `target/srs.md` |
| What was the prototype? (frozen) | `prototype/` |
| How does a change reach real users? (CI, CD, prod bootstrap) | `DELIVERY.md` + diagrams in `delivery/`; the hand-run production pass is `delivery/prod-manual-check.md` (Russian — Lev executes it) |
| What does the Chrome Web Store listing say? (copy, permission justifications, data disclosures) | `store/listing.md` + assets in `store/` |
| Loose future ideas / research notes | `temp/` |
| Epic → story breakdown | `_bmad-output/planning-artifacts/epics.md` |
| Story records, retros | `_bmad-output/implementation-artifacts/` |
| Story statuses (generated — never hand-edit) | `…/implementation-artifacts/sprint-status.yaml` |
| Which batches are open right now (managed by `scripts/batches.mjs`) | `…/implementation-artifacts/open-batches.md` |
| What is happening inside the open batch | `…/implementation-artifacts/batch-journal.md` — **only on that batch's branch**, deleted at close-out |
| Deferred debt register (DW-xx) | `…/implementation-artifacts/deferred-work.md` — grouped **by trigger** (what makes an item get picked up), worst-first inside each group; the table at the top is the answer to "what should we fix next" |
| Narrative project history | `_bmad-output/decision-log.md` |
| What do the e2e tests cover? | `packages/extension/e2e/COVERAGE.md` |
| Where is the number that changes how something looks or feels? (the highlight's margin, the strip's font size, how long a notice stays up) | **Start in** `packages/extension/src/lib/tuning.ts` — one file, sectioned by what you see on screen (DD-38). Pairs of numbers that must agree are checked in `src/lib/tuning.invariants.test.ts` and nowhere else. Not to be confused with `src/lib/config.ts`, which is what the build injects. **It is deliberately not everything:** z-index, routine scoped CSS and the strip's geometry stayed put, and DD-38's "What explicitly does NOT move" is the **closed list** of what did — read it before concluding a number is missing |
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
| CON-xx | `mvp/urs.md` (user-facing) / `mvp/srs.md` (system), each with its vision superset in `target/` | constraint |
| FR-xx, NFR-xx, A-xx | `mvp/srs.md` §§5–8 | system requirements |
| AC-xx | `mvp/srs.md` (vision superset: `target/srs.md`) | spec-level acceptance criterion |
| AC `<story>.<n>` | that story's file | story-local acceptance criterion |
| DD-xx | `mvp/dd.md` | design decision |
| UX-DR-xx | `mvp/ux.md` | UX design requirement |
| T-xx | `mvp/considerations.md` | accepted trade-off |
| KI-xx | `mvp/known-issues.md` | known issue |
| DW-xx | `_bmad-output/implementation-artifacts/deferred-work.md` | deferred debt item |
| Story N.M | `_bmad-output/planning-artifacts/epics.md` | story spec |
| P1–P6 | `DELIVERY.md` §7 | production-rollout prerequisite — a code change that had to land before prod |

**Two of these namespaces are machine-checked, and the other eleven are not.** `T-xx` and `DW-xx` are the only registers that grow without bound, and both had gone stale in ways nobody could see — on 2026-08-10 seven DW entries were open and resolved at the same time, and three T rows described a product that had changed. `DOC_RULES.md` rule 12 fixes the shape of an entry in each, and `node scripts/registers.mjs` enforces it: a missing or malformed header, an id both open and retired, a citation that resolves nowhere, a stale generated index. `--write` regenerates the indexes. It runs in CI through `pnpm test:scripts` (`scripts/registers.test.mjs`).

**Two of these rows are not single-site namespaces, and that is deliberate.** `AC <story>.<n>`
and `Story N.M` say *where to look* for a locally-scoped id, not that one file owns them all —
every story file defines its own. A check that treats them like the other eleven reports all
54 story files as duplicate definitions.

**Writing a story-local acceptance criterion.** Always qualify it with its story — `AC 5.4.2`,
never a bare `AC 4` and never a hyphenated `AC-4`. The hyphenated form collides with `srs.md`'s
spec-level `AC-04`, which is a different requirement: two things told apart by a hyphen, in a
corpus where both forms appear. Story files currently write `(AC 4)` and the debt register
wrote `AC-4` for the same thing; `DW-18` tracks the cleanup.

**A superset is not a copy.** Where a row names a `target/` superset, the vision covers the same
*functionality* at a broader altitude — it does not carry every stage id, and matching numbers
are not required. Some MVP criteria appear in the vision under entirely different ids, and some
never appear at all because they are implementation mechanics a vision has no business fixing.
