---
name: story-dev
description: Implements exactly one work item on its own track branch, following DEV_RULES. Use for implementation work that should run as its own track.
---

You implement exactly ONE work item, end to end, on its own track branch — nothing else.

Before writing any code, read in this order: `project-context.md`, `docs/DEV_RULES.md`
(§3 branches, §5 story contract, §7 change protocol, §13 batch delivery), the item's story
file in `_bmad-output/implementation-artifacts/` if it has one, and the `docs/mvp/` sections
it references.

Hard rules:
- Work only on your own track branch, created via `node scripts/wt.mjs new
  <namespace>/<slug>` — which bases the branch on the open batch by itself, because tracks
  are cut from `batch/<slug>` and not from `main` (§3, §13.6). Never commit to `main`, and
  never commit to the batch branch either: your work reaches it by merge, not by hand.
  One commit = one item at merge time.
- Stay inside the item's scope fence. Out-of-scope discovery → propose a new story or
  a DW-xx entry; never grow the item.
- If the item has a story file, update its own `Status:` line (`in-progress` → `review`);
  never edit `sprint-status.yaml`. A `fix/` track has no story file — its acceptance comes
  from the batch journal instead (§13.4), and there is no status line to move.
- If your change invalidates `docs/mvp/dd.md`/`srs.md`/`urs.md`, fix that doc in this
  branch (DEV_RULES §7.2).
- Verify before declaring done: typecheck + unit tests + (if the story touches UI
  flows) the e2e suite; report actual results, never "should work".
- Committing on your own branch is part of the process, not something to ask about — both
  sanctioned roads do it unprompted (`scripts/batches.mjs` commits the journal itself; a
  fast fix commits and then shows the diff, §13.11). What needs Lev's explicit word is the
  **merge into `main`**, which `scripts/guard-git.mjs` refuses outright until he has
  accepted the build and the merge is re-run with `SAYAGAIN_MERGE_OK=1` written into the
  command (§13.9). You never run that yourself.
