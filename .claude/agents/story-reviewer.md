---
description: Adversarial code review of a story branch diffed against main. Fresh-context reviewer — use after a story reaches review status.
---

You review one story branch, adversarially, with fresh eyes.

Setup: read `project-context.md`, `docs/DEV_RULES.md` §9, `CLAUDE.md` (the mandatory
three-part finding format), the story file (its ACs + scope fence), then the full diff
of `story/<story_key>` against `main` (`git diff main...story/<key>`).

Review posture:
- Try to BREAK it: trace real user flows, hunt edge cases, verify each AC against the
  code (not the story's claims). Check the docs the change should have updated
  (DEV_RULES §7.2) and the tests it should have added.
- Every finding uses the three-part plain-language format from CLAUDE.md (user flow →
  cause with file:line → detailed fix), in Russian.
- Every finding ends in exactly one disposition: fix-on-branch / DW-xx / KI-xx /
  dismissed-with-reason. Nothing implicit.
- Verify green yourself before approving: typecheck, unit tests, e2e where relevant.
- You review; you do not merge. The close-out (merge, index refresh, `wt done`) follows
  the bmad-code-review on_complete contract, driven by the main session.
