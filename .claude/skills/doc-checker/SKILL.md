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

Read `docs/target/urs.md` and `docs/target/srs.md`.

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

- Do all stage folders contain the expected files? (`target/` needs urs.md, srs.md. `mvp/` and `release/` if they exist need urs.md, srs.md, considerations.md, dd.md.)
- Does any completed stage folder (with `STAGE_COMPLETE.md`) have files modified after the completion date?
- Are there any `.md` files outside the defined structure (e.g. loose files in `docs/` root other than `brs.md` and `DOC_RULES.md`)?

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

**Summary**
X issues found across Y checks. List the most important ones to address first.

If no issues are found in a check, write "✓ No issues."
