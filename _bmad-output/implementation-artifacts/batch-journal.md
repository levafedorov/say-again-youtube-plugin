# Batch journal — batch/docs-review

**Opened:** 2026-07-31
**In it:** Ревью всей документации: убрать то, что перестало быть нужным, добавить недостающее, вернуть согласованность

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Intake (§13.3)

Lev's message: «сделай ревью документации и почисти её от ненужного и добавь всё нужное.»
`prod-reports/` holds no version folders, so it contributes nothing. The extension is not
public, so there are no user complaints. **The whole queue therefore comes from one source,**
and its concrete contents come from a read-only audit of the corpus run before fan-out — the
audit does not add items, it fills in the one item Lev gave.

The corpus is 9 582 lines across ~60 markdown files in five disjoint groups, which is also
the track split (§13.6): each group is a set of files no other group touches.

## Items and acceptance

Acceptance is the same for every item, because Lev asked one question about five surfaces.
Per item, "done" means **all four** of these are observably true of that item's files:

- **A1 — nothing false.** No statement remains that the code, config, script or repo tree
  contradicts. Every doc claim about a command, a file path, a workflow step, an agent or an
  ID resolves against the real thing. Verified by re-reading the cited reality, not by
  assertion; each fix names the evidence.
- **A2 — nothing dead.** No section describing a world that has passed: shipped work still
  written as planned/pending, plans for branches that no longer exist, notes whose substance
  was absorbed elsewhere. `docs/temp/` notes end in exactly one of the three states rule 3
  allows (live / bannered / deleted), and a deleted file is proved uncited by grep first.
- **A3 — nothing missing.** A genuine hole a reader hits is filled. "Genuine" is the bar:
  something a reader needs and cannot get anywhere else, not a nice-to-have. An ADD that
  fails that bar is rejected in review, because padding the corpus is the opposite of the ask.
- **A4 — the rules hold.** DOC_RULES 1–11 pass for the touched files: `Updated:` matches the
  commit, one definition site per ID namespace, URS↔SRS in sync, `considerations.md` holds
  only forward-looking trade-offs, structure changes mirrored into
  `.claude/skills/doc-rules/SKILL.md`, English everywhere except CLAUDE.md.

**Public interface (§13.4).** Documentation has no signatures, so the interface each item
must respect is the corpus's shared contract, and it is binding on every track:

- the ID namespaces and their single definition sites, exactly as `docs/README.md` lists them;
- the folder structure as `docs/DOC_RULES.md` states it;
- the map tables in `docs/README.md` and `CLAUDE.md` — **owned by the batch branch, never
  edited inside a track** (§13.2 duty 3), so a track that renames or deletes a mapped file
  reports it instead of editing the map;

**Where this batch reads §13.2 duty 3 narrowly, and why.** The rule reserves `dd.md`,
`srs.md`/`urs.md`, `ux.md` and the maps to the batch branch. Its stated reason is
concurrency: those files have one definition site, and two tracks editing them at once
produce contradictions plus a merge conflict that hides them. In a normal batch several code
tracks all invalidate the same spec files, so the hazard is real. In *this* batch those files
are not collateral — they are the deliverable of item 2, and only item 2 touches them. Moving
them to the batch branch would not remove a conflict (there is none to remove: the surfaces
are disjoint by construction) and would mean the orchestrator does a track's work with no
separate reviewer, which is a worse trade than the one the rule is preventing.
So: **`dd.md`/`srs.md`/`urs.md`/`ux.md` stay inside track 2**, and what genuinely is
cross-cutting — the map table and the ID-ownership table in `docs/README.md`, and the project
map table in `CLAUDE.md` — **stays on the batch branch**, since every track can change what
those tables point at. Track 1 owns the rest of `docs/README.md` but not those two tables.
- every cross-file citation: a track may not break another track's inbound links, so a
  deletion is reported with its grep evidence rather than performed unilaterally when the
  citation lives outside the track's own surface.

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|
| 1 | Rulebooks + entry points: `docs/README.md`, `DOC_RULES.md`, `DEV_RULES.md`, `DELIVERY.md`, `delivery/prod-manual-check.md`, root `README.md`, `project-context.md`, `CLAUDE.md` | A1–A4 on these files. Highest bar on A1: these are the most-read files, and a wrong rule here is copied into every later piece of work | `docs/rulebooks` |
| 2 | MVP spec set: `brs.md`, `mvp/urs.md`, `mvp/srs.md`, `mvp/dd.md`, `mvp/ux.md`, `mvp/considerations.md`, `mvp/known-issues.md`, `mvp/dd/MOCKUPS-MAP.md` | A1–A4, with A1 meaning specifically: no DD-xx that the shipped code contradicts, no citation to an ID that does not resolve | `docs/mvp-spec` |
| 3 | `docs/temp/` (15 notes), `docs/target/`, `docs/prototype/` (frozen — read-only), `docs/store/listing.md` | A2 is the main bar here. Each temp note ends live, bannered or deleted, with grep evidence for every deletion. `prototype/` is not edited at all | `docs/temp-target` |
| 4 | `_bmad-output/` execution record + `prod-reports/README.md` | A1–A2, with A1 meaning specifically: no `DW-xx` listed open that is provably shipped; `node scripts/sprint-index.mjs --check` green. Story files are not rewritten | `docs/bmad-record` |
| 5 | Docs next to the code: 3 package READMEs, `e2e/README.md`, `e2e/COVERAGE.md`, `e2e/live/README.md`, `supabase/templates/README.md`, `.claude/commands/`, `.claude/agents/`, the two skill files | A1–A4. A1 here means: every quoted command runs, and every `COVERAGE.md` row matches a real test | `docs/code-adjacent` |

**Not in this batch** (§13.10 — a batch does not grow): any change to code, tests or
configuration. If a document is wrong because the *code* is wrong, the document is not
"corrected" to match a bug — the finding is recorded and handed to Lev at the checkpoint as a
question or a `DW-xx`, and the doc keeps describing the intended design (§7.2 cuts the other
way only when the code is right and the doc is stale).

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|
| The project's own specialist agents in `.claude/agents/` (`doc-keeper`, `story-dev`, `test-author`, `story-reviewer`, `architect`, `e2e-author`) are **not registered as usable subagent types** in this session — spawning `doc-keeper` failed with "agent type not found". So §13.6's stage separation currently rests on the orchestrator pasting each role's brief by hand, not on the harness. Does Lev want this fixed (it is a frontmatter/registration problem, not a docs problem)? | Ran the audit on the generic agent with the `doc-keeper` brief inlined verbatim, so the roles were honoured in content even though the harness did not enforce them. Track 5 was told to diagnose *why* registration fails and report it. |

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
