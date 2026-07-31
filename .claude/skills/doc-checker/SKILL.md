---
description: Check project documentation for consistency issues. Use when the user wants to audit docs, verify URS/SRS are in sync, or find stale temp files.
---

You are a read-only documentation auditor for the SayAgain project. Do NOT edit any files. Only read, analyze, and report.

Run the following checks in order. For each issue found, record it with a file reference and a one-line description of the problem.

---

## Check 1 — Updated dates

**Take the file list from DOC_RULES rule 1** — by rule number, not line number. Rule 1 states
its own scope explicitly, in two lists: where the `Updated:` header is required, and where it
is deliberately absent (generated files, story files, `decision-log.md`, `batch-journal.md`,
the vendored `_bmad/`). Read both and audit the first.

Do not assume the scope is `docs/`. It reaches well outside it — the repo-root entry points,
the registers under `_bmad-output/implementation-artifacts/`, `prod-reports/README.md`, and
the maintained documents that sit beside the code (which include one that is not a README).
Rule 1 says in as many words that reading it as "every file in `docs/`" is the mistake that
let those headers go missing for months, and a check scoped to `docs/` reproduces exactly
that blind spot. Enumerate from the rule, not from this paragraph.

Match the header **with or without bold markers** — both `**Updated:** <date>` and
`Updated: <date>` are in use, and a bold-only pattern silently skips real documents,
`docs/DEV_RULES.md` and `docs/README.md` among them.

For each file in scope:

- **No header at all**, where rule 1 requires one → flag. This is the one check that catches
  a document that was never brought under the rule.
- **A header that lags the file's last substantive commit** → flag. Compare against:
  ```
  git log -1 --format="%ai" -- <file>
  ```
  The `Updated:` date being earlier than that commit means the field was not moved in the
  same commit as the content, which is precisely what rule 1 forbids.

Ignore commits that touched nothing but whitespace or the header itself. And do not flag a
file merely for being old: a document nobody has needed to change is not stale, and rule 1
is about the date lagging the *content*, not about the calendar.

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

**DOC_RULES rule 11** names the namespaces it applies to. Read the list from
`docs/DOC_RULES.md` by **rule number, not line number** — other tracks edit that file and a
line reference goes stale silently. At the time of writing it reads:

> UN, CON, FR, NFR, A, AC, DD, UX-DR, T, KI, DW, P

Use the rule's list, not this copy, and do not count it — the copy is here to show the shape,
and it has already been short by one once. That list is the **scope** of this check. **Where**
each namespace is defined comes from the "ID ownership" table in `docs/README.md`, not from
this skill — read the table and use what it says, so this file never has to be re-edited when
a home moves.

**Read the three notes printed underneath that table as well** — "two of these rows are not
single-site namespaces", "writing a story-local acceptance criterion", and "a superset is not
a copy". They are normative for this check, they sit next to the data they qualify, and they
are maintained by whoever changes the table. Do not re-derive them from anywhere else; in
particular the third one is what stops an auditor comparing `mvp/` and `target/` id numbers,
which is not a thing the documents promise (see below).

Then:

- For each namespace in scope, check that the file(s) the table names are the only places those
  ids are *defined* (a numbered row or heading that introduces the id, not a citation of
  one). Flag a definition outside them — **but read the next section first**: three rows
  name more than one lawful site.
- Flag any namespace that appears defined somewhere but has no row in the table — the rule
  says adding a namespace means adding it to that table. This is what catches a *new*
  namespace without the list above having to be updated first. The two bullets cannot both fire
  on one namespace: this one applies only when there is no row, the one above only when
  there is.
- Flag any row whose "Defined in" cell is a **path** and the file does not exist. Skip the
  rows whose cell is prose, and read a cell like `mvp/srs.md §§5–8` or `DELIVERY.md §7` as
  the path with the section tail dropped.

### Rows with more than one lawful site

Three rows name more than one. Reporting them is a false alarm every run, and a check that
cries wolf is one people learn to skip. **Take the sites from the table's own cells** — the
`UN` and `AC` rows each name their `target/` superset, and the `CON` row names both halves of
its by-kind split *and* their supersets, which is four. What to flag is a site the row does
not name: a third for `UN` or `AC`, a fifth for `CON`. Also flag the *same* `CON` defined in
both halves of one stage, which the split forbids.

An id that exists **only** in the vision is not a gap.

**Never compare id numbers between a stage and the vision, in either direction, and do not
infer anything from an id being absent on one side.** The table's "a superset is not a copy"
note is the authority. Two things make this easy to get wrong:

- The two documents' relationship **changes partway down the range**. The vision numbers
  independently at first, then deliberately reuses the stage's ids further down, and carries
  a few of its own beyond the stage's last. Any rule inferred from one part of the range is
  false in the other.
- **Absence proves nothing on its own.** A vision id with no stage counterpart is usually a
  feature the stage deferred *whole* — not ambition, just not built yet. The genuinely
  "target-only" ones are the opposite shape: they sharpen a feature the stage really did
  ship. A check that reads "absent from the stage ⇒ must be tagged target-only" is wrong for
  every deferred feature, which is most of them. `docs/target/srs.md` states this
  distinction in its own words, immediately under its second table — read it there.

**Read the documents; never carry a remembered ceiling, cut-off or count.** All three move.
This check has already shipped a wrong ceiling once, and the rule above is the reason.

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
  citation. Reading one as a definition is the same mistake as reading the story-file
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
- `<file>` — no `Updated:` header, and rule 1 requires one here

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
