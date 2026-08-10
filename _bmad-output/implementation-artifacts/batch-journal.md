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

## Items and acceptance

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|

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
