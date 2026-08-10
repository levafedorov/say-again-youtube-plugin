# Batch journal — batch/registries-triage

**Opened:** 2026-08-10
**In it:** Triage the two registries (DW in deferred-work.md, T in considerations.md): measure, classify, propose structures; restructure only after Lev picks

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Shape note — this batch has a decision gate in the middle

Lev's intake is explicit: measure and propose first, restructure only after he picks a
variant. So the normal §13 single checkpoint is preceded by a **decision gate**: items A and B
land, Lev chooses, and only then does item C exist in a shape anyone can write acceptance for.
This is not §13.7 autonomy being waived — it is the intake ordering the block, and the intake
wins. Item C's acceptance is written the moment the variant is known, before its track is cut.

## Items and acceptance

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|
| A | Measure and classify both registers, separately | A per-entry table for each register: id, size, whether it carries a trigger condition, whether it carries a date, its section, its severity. Counts of live / closed / duplicated / no-longer-true. Every number reproducible by re-running a script rather than by hand-reading. The scripts live in this batch's scratchpad, **not** in `scripts/` — adding project tooling nobody asked for is growth (§13.10), and whether any of it becomes a committed check is part of item D. | orchestrator, on the batch branch |
| B | Reference map, before anything moves | For every DW-xx and T-xx: who cites it, from where, how many times, and in which area (docs / product code / test code / frozen story files / migrations). Plus the reverse: ids cited but defined nowhere, and ids defined but cited nowhere. This is the before-snapshot item C is checked against. | orchestrator, on the batch branch |
| C | 2–3 structural options per register, with honest costs | Each option states what it changes, what it costs, what it risks, and which of the measured problems it does and does not fix. No single "right" answer presented. | orchestrator, on the batch branch |
| D | **Unblocked 2026-08-10 — Lev chose D1+D3 for DW, T1+T2 for T, and all four defect fixes.** Restructure in one pass and prove no citation broke | **Met.** DW grouped by trigger with a metadata line per entry and a generated table; T grouped by subsystem with a status line per entry and a generated index; `scripts/registers.mjs` + 29 tests enforce the shape; DOC_RULES rule 12, README and DEV_RULES §12.1 record it. Proof: a before/after diff over every entry shows **no prose altered** anywhere except the one deliberate edit (DW-8's unbundling), **23,036 + 16,140 words carried**, **no dangling citation**, and **no id that had a definition before lacks one now**. | orchestrator, on the batch branch |

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| — | items A–C ran on the batch branch (measurement and writing, no product surface) | — | — |

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|
| ~~Seven DW entries are closed and still in the open list.~~ **Answered 2026-08-10: remove them.** | Done — the open entries are deleted, the Resolved lines that already described them stay. |
| ~~`DW-115` was minted and abandoned with nothing recording it.~~ **Answered: record it.** | Done — a Resolved line, written in the file's own closing form so the guard reads it as retired. |
| ~~Three T rows are done but sit in the live section.~~ **Answered: move them.** | Done — and moved **with their full text**, not compressed to a line, because each got something wrong on the way (T-31's own "Revisit when" named the wrong trigger) and that half outlives the outcome. |
| **New, and it is the only one still open.** 42 of the 118 DW entries never carried a severity, and the whole point of the new table is that it sorts by one — so severities were assigned for those 42 from the entries' own text. That is a technical judgement (§13.7) and was taken silently, but it is the kind Lev may disagree with row by row. | Assigned and shipped, with the reasoning visible: every one of the 42 is an entry from DW-4…DW-48, the oldest half of the file, and the assignment is conservative — 36 LOW, 5 MEDIUM (DW-7, DW-11, DW-22, DW-34, DW-44, DW-47), none higher. Changing any of them is a one-word edit to its metadata line. |
| The `checked` field says `never` for 76 of 111 entries. Filling those in means genuinely re-reading each entry against today's code, which is roughly the cost of this whole batch again. | Left at `never`, deliberately and visibly. Writing a date no verification produced is the one thing that field must never do, and the count is now printed by the guard on every run so the gap is countable rather than invisible. |

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
| Verifying each of the 118 DW entries' claims against today's code | Item A's acceptance is measurement and classification, not re-verification. A full semantic re-check is roughly the cost of the whole batch again, and would be work commissioned rather than discovered — §13.8 says deferral is for discovery. What item C proposes instead is a mechanism that makes the staleness **visible** (a last-verified date per entry), which is what Lev's intake actually asked for. |
| Fixing the seven closed-but-open entries, the void `DW-115`, and the three misplaced T rows | They are the restructure, which is item D and gated on Lev's choice. Editing them now would mean measuring a register and changing it in the same pass. |
| Widening `scripts/journal-local-ids.mjs` to see bare journal labels (`DW-113`) | Out of this batch's fence entirely — it is about a different vocabulary. Named here only because item C's proposed register check is the same family of tool, and whoever builds one should look at the other. |
