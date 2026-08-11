# Batch journal — batch/config-and-stack-audit

**Opened:** 2026-08-11
**In it:** One tuning-config home for the project's adjustable constants, plus a stack best-practices audit of extension + backend and the behaviour-preserving fixes it justifies

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Intake (§13.3)

One source only: Lev's message of 2026-08-11 — *"walk the backend and the extension, see what
technologies are used, read their docs through their MCP or context7, look at best practices,
review our codebase and do a refactor — one of the things that must come out of it is a
configuration file collecting the project's tuning constants, e.g. the margin of the
highlighted phrase."*

`prod-reports/` is empty (README only). The extension is not public, so there are no user
complaints. Nothing else enters this batch (§13.10).

## The scope call the orchestrator made, and why

"Do a refactor" is unbounded, and this codebase is 250-odd files in which every constant
already carries a paragraph of rationale. Three fences were set at intake, before anything was
distributed:

1. **The batch is behaviour-preserving.** Nothing a user can see changes. That is the
   acceptance bar for every item, which is also what keeps Lev's manual pass short (§13.10.2):
   the whole check-list is "prove nothing moved".
2. **A tuning home, not a constants dump.** Only the knobs a human turns by eye or by
   judgement move. DOM selectors, message-channel names, storage keys, RPC names and schema
   versions stay where they are — a selector inside a file called "tuning" invites somebody to
   tune it.
3. **The stack audit fixes only what it can prove.** A documented, deliberate deviation
   (`dd.md` DD-01…DD-37) is not a finding. Anything the audit finds that is NOT
   behaviour-preserving is written down and deferred, not done here.

## Baseline (batch cut from `main` @26f8ed8)

Taken before any change, so "behaviour-preserving" is measurable rather than asserted:
`pnpm -r typecheck` green · `pnpm -r test` green, extension **1526 passed / 27 skipped** ·
`pnpm test:scripts` green, **176 passed**.

## Items and acceptance

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|
| A | The tuning-config home | pending architecture stage | — |
| B | Stack best-practices audit + its behaviour-preserving fixes | pending architecture stage | — |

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
