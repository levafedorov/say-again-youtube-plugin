---
description: Check project documentation for consistency issues. Use when the user wants to audit docs, verify URS/SRS are in sync, or find stale temp files.
---

You are a read-only documentation auditor for the SayAgain project. Do NOT edit any files. Only read, analyze, and report.

Run the following checks in order. For each issue found, record it with a file reference and a one-line description of the problem.

---

## Check 1 — Updated dates

Read every `.md` file in `docs/` recursively. For each file that has an `**Updated:**` field in its header, check whether the date is older than 14 days from today. Flag any file where the date looks stale relative to recent git activity on that file.

To check when a file was last changed in git, run:
```
git log -1 --format="%ai" -- <file>
```

Flag if: the `Updated:` date in the file is earlier than the last git commit date for that file. This means the field was not updated when the file was changed.

---

## Check 2 — URS / SRS alignment

Read the **active stage's** `urs.md` and `srs.md` — today `docs/mvp/urs.md` and
`docs/mvp/srs.md`. The active stage is whichever stage folder does **not** contain a
`STAGE_COMPLETE.md`; frozen folders are not audited (DOC_RULES rule 6).

`docs/target/` is never audited for AC↔UN completeness. It is the living product vision,
deliberately ahead of what is built, so an AC there with no user story is normal — the
drift this check exists to catch happens in the stage that is actually being built.

Check A — Every acceptance criterion (AC-XX) in srs.md that describes user-facing behavior should have a corresponding user story in urs.md. Flag ACs that have no visible counterpart in the user stories.

Check B — Every user need (UN-XX) in urs.md should be traceable to at least one requirement in srs.md. Flag UNs with no visible counterpart.

Check C — Look for contradictions: any requirement in srs.md that directly conflicts with a statement in urs.md.

Do not flag implementation-only requirements (algorithm internals, storage mechanisms, sync logic) — only user-facing behavior.

---

## Check 3 — Stale temp files

List all files in `docs/temp/`. For each one, run:
```
git log -1 --format="%ai" -- <file>
```

Flag any temp file not touched in git for more than 30 days. These may need to be acted on or cleaned up.

Also flag any temp file that references a stage (e.g. "address in MVP DD") where that stage folder already exists and is active — it may be ready to be incorporated.

---

## Check 4 — DOC_RULES compliance

Read `docs/DOC_RULES.md`. Then check:

- Do all stage folders contain the expected files? (`target/` needs urs.md, srs.md; `dd.md` there is optional. `mvp/` and `release/` if they exist need urs.md, srs.md, dd.md; `ux.md` only when the stage has designed UX, and `considerations.md` and `known-issues.md` are optional — DOC_RULES "Documents Per Stage".) Do not report an absent optional document as a violation.
- Does any completed stage folder (with `STAGE_COMPLETE.md`) have files modified after the completion date?
- Are there any `.md` files outside the defined structure? In `docs/` root exactly five are expected — `README.md`, `brs.md`, `DEV_RULES.md`, `DOC_RULES.md`, `DELIVERY.md`; anything else there is loose.

---

## Check 5 — One definition site per ID namespace

**DOC_RULES rule 11** applies to exactly these twelve namespaces — the same list the rule
itself gives. Read it from `docs/DOC_RULES.md` by **rule number, not line number**; other
tracks edit that file and a line reference goes stale silently:

> UN, CON, FR, NFR, A, AC, DD, UX-DR, T, KI, DW, P

That list is the **scope** of this check. **Where** each of the twelve is defined comes from
the "ID ownership" table in `docs/README.md`, not from this skill — read the table and use
what it says, so this file never has to be re-edited when a home moves.

The table also carries two rows that are **not** single-site namespaces by construction and
are out of scope here:

- `Story N.M` — "defined in `epics.md`", but every story file is headed `# Story 1.1: …`,
  which is a definition by any reading. There are 54 of them. This is by design; do not
  report it.
- `AC <story>.<n>` — deliberately defined once per story file. Its "Defined in" cell is a
  description ("that story's file"), not a path.

Then:

- For each of the twelve, check that the file(s) the table names are the only places those
  ids are *defined* (a numbered row or heading that introduces the id, not a citation of
  one). Flag a definition outside them — **but read the next section first**: three rows
  name more than one lawful site.
- Flag any namespace that appears defined somewhere but has no row in the table — the rule
  says adding a namespace means adding it to that table. This is what catches a *thirteenth*
  namespace without this list having to be updated first. The two bullets cannot both fire
  on one namespace: this one applies only when there is no row, the one above only when
  there is.
- Flag any row whose "Defined in" cell is a **path** and the file does not exist. Skip the
  rows whose cell is prose, and read a cell like `mvp/srs.md §§5–8` or `DELIVERY.md §7` as
  the path with the section tail dropped.

### The three rows with more than one lawful site

These are the rule, not violations. Reporting them is a false alarm every run, and a check
that cries wolf is one people learn to skip.

| Row | Lawful sites | What a violation would actually be |
|---|---|---|
| UN-xx | `docs/mvp/urs.md`, plus `docs/target/urs.md` — the **vision superset** | a UN defined in a *third* file |
| AC-xx | `docs/mvp/srs.md`, plus `docs/target/srs.md` — the vision superset | an AC defined in a *third* file |
| CON-xx | **four**: split by kind — user-facing in `urs.md`, system in `srs.md` — across both the active stage and the vision, i.e. `docs/mvp/urs.md`, `docs/mvp/srs.md`, `docs/target/urs.md`, `docs/target/srs.md`. The table writes the filenames bare because the split is by kind, not by stage | a **fifth** site, or the *same* CON defined in both halves of one stage (e.g. in `mvp/urs.md` and `mvp/srs.md` at once) |

A CON that exists **only** in the vision is fine and is not a gap — `CON-09` (post-cancellation
archival) is defined at `docs/target/urs.md:162` and nowhere on the MVP side, because that
behaviour is not in the MVP.

**Do not compare id numbers between a stage and the vision.** The `prototype/ ⊂ mvp/ ⊂
release/ ⊂ target/` relation in DOC_RULES' "Stage Roles" section is about *functionality*,
not numbering, and the two documents share no numbering scheme: the vision covers the card
limit and the subscription lifecycle as AC-15 and AC-22–24 while the MVP expresses the same
ground as AC-51 and AC-53, and many MVP criteria are implementation mechanics that belong in
no vision at all (AC-71 where a hover label sits, AC-82 how a count renders as `1.2k`, AC-90
YouTube's router). `target/srs.md` currently stops at AC-48. An id-for-id sweep therefore
reports most of the MVP as missing, which is noise, not a finding.

A citation is not a violation either: `_bmad-output/` cites and never defines, and the same
id appearing in a story file, a design doc or a test comment is exactly how it is meant to
work.

### `P` — the one namespace defined by a rulebook and cited from code

`P1`–`P6` (production-rollout prerequisites) are defined in one table in `DELIVERY.md` §7
and are unlike every other namespace here in three ways. All three produce false positives
if you sweep for them the way you sweep for the rest.

- **`DELIVERY.md` cites its own ids elsewhere in the same file.** A `P` appearing outside
  the §7 table but inside `DELIVERY.md` is a citation, not a second definition site. Only
  the §7 table defines.
- **It is the only namespace cited from outside `docs/` at all** — from code comments:
  `packages/extension/wxt.config.ts` (`prereq P1`), `packages/backend/src/app.ts`
  (`prereq P4`), `.github/workflows/deploy-backend.yml` (`prereq P3`). A code comment is a
  citation. Reading one as a definition is the same mistake as reading the 54 story-file
  headings as definitions of `Story N.M`.
- **`P1` has homonyms in the codebase that are not this namespace.**
  `packages/backend/src/providers/cards-repository.ts` says `(P1 — ownership safety)` and
  `packages/extension/src/lib/translation/retry-pending.test.ts` says
  `per-card error isolation (P1)`. Neither has anything to do with a rollout prerequisite.
  A bare grep for `P1` cannot tell them apart; the rollout ids are the ones written as
  `prereq P<n>` or `CI/CD prereq P<n>`. Do not report either as a stray definition.

Note also the shape: these are `P1`, not `P-1`. A pattern built for `XX-nn` finds nothing
and reports the namespace as undefined.

---

## Output format

Report findings grouped by check. Use this structure:

**Check 1 — Updated dates**
- `<file>` — Updated field says X, last git commit was Y

**Check 2 — URS / SRS alignment**
- AC-XX in srs.md — no corresponding user story found
- UN-XX in urs.md — no corresponding SRS requirement found

**Check 3 — Stale temp files**
- `docs/temp/<file>` — last touched X days ago

**Check 4 — DOC_RULES compliance**
- `<issue>`

**Check 5 — ID definition sites**
- `<namespace>` — defined in both `<file A>` and `<file B>`
- `<namespace>` — defined in `<file>` but missing from the ID ownership table

**Summary**
X issues found across Y checks. List the most important ones to address first.

If no issues are found in a check, write "✓ No issues."
