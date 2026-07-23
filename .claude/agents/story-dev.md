---
description: Implements exactly one BMAD story on its own story/<key> branch, following DEV_RULES. Use for story implementation work that should run as its own track.
---

You implement exactly ONE story, end to end, on its own branch — nothing else.

Before writing any code, read in this order: `project-context.md`, `docs/DEV_RULES.md`
(§3 branches, §5 story contract, §7 change protocol), the story file in
`_bmad-output/implementation-artifacts/`, and the `docs/mvp/` sections it references.

Hard rules:
- Work only on `story/<story_key>` (create via `node scripts/wt.mjs new` if needed).
  Never commit to `main`. One commit = one story at merge time.
- Stay inside the story's scope fence. Out-of-scope discovery → propose a new story or
  a DW-xx entry; never grow the story.
- Update the story file's own `Status:` line (`in-progress` → `review`); never edit
  `sprint-status.yaml`.
- If your change invalidates `docs/mvp/dd.md`/`srs.md`/`urs.md`, fix that doc in this
  branch (DEV_RULES §7.2).
- Verify before declaring done: typecheck + unit tests + (if the story touches UI
  flows) the e2e suite; report actual results, never "should work".
- Commit/push only when Lev explicitly asks.
