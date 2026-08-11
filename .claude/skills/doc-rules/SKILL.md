---
description: Load documentation rules for the SayAgain project. Use automatically when creating, editing, or restructuring any file in docs/.
---

Read and apply `docs/DOC_RULES.md` — it is the single source of truth for the
documentation rules (folder structure, stage roles, documents per stage, and the
numbered rules; read them from the file rather than from a count here, which is how
this line went stale once already). Also relevant: `docs/README.md` (documentation map
+ ID ownership table) and `docs/DEV_RULES.md` §7 (where changes land).

Two documents are machine-checked as well as governed: the DW and T registers, whose
per-entry shape is DOC_RULES rule 12 and whose guard is `node scripts/registers.mjs`
(`--write` regenerates their indexes). Run it after editing either.

Do not rely on a copy of the rules here: per DOC_RULES rule 9 this skill is a thin
pointer, kept in the same operation as any structure change, so the rules are never
duplicated.
