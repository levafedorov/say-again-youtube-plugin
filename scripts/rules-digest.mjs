#!/usr/bin/env node
// SessionStart hook — puts the binding rules in front of the agent before it acts.
//
// Why this exists (DEV_RULES §12.1): the rulebooks were agreed and then repeatedly
// missed, because a file waits to be opened. This does not. Keep it SHORT — it is
// paid for in context on every single session; it is a pointer list, not a copy of
// the rules. Duplicating rule text here would create a second definition site
// (DEV_RULES §1.1) that silently drifts.

const DIGEST = `
SayAgain — binding process rules (docs/DEV_RULES.md is the full text; this is the pointer list).

TRUNK & BRANCHES (§3)
- main is the only trunk. Never commit on main. Namespaces: story/ fix/ spike/ docs/ chore/ batch/.
- Worktrees only via \`node scripts/wt.mjs new <branch>\`, never \`git worktree add\`.
- Anything Lev loads in Chrome is built in the MAIN worktree (§4.7) — the extension ID comes
  from the folder path and dev auth is keyed to it. Same for live-YouTube runs (e2e/live/).

BATCH DELIVERY (§13) — the normal working mode
- Shape (§13.1): main -> batch/<slug> (main worktree) -> tracks in their own worktrees ->
  back into the batch -> Lev checks the build -> batch merges into main. Tracks are cut FROM
  THE BATCH, not from main. Rejected work goes home to its own track, never patched in place.
- The batch branch is a tech lead, not a merge point (§13.2): it also owns the shared docs
  (dd/srs/urs/ux/maps), the architecture, and the single live-YouTube run.
- Intake: Lev's message, prod-reports/<version>/, later user complaints. Nothing else starts work.
- Acceptance criteria AND the public interface are written BEFORE distribution (§13.4).
- Architecture runs once for the whole batch, on the batch branch, BEFORE fan-out (§13.5).
- Separate agents per stage; the test author never reads the implementation diff (§13.6).
- Autonomy (§13.7): technical decisions are the agent's, silently. What the user sees, money,
  and irreversible actions are Lev's — recorded as a QUESTION, not a block. Never halt a track.
- Deferral (§13.8): never defer anything in the acceptance criteria, anything that leaves a
  user on a broken/silently-wrong path, or anything about security or money. Reasons always.
- Checkpoint (§13.9): review happens BEFORE Lev sees it, never after. He gets the manual
  check-list (Russian, CLAUDE.md format) + the questions + the deferred list, together.
  main is not touched until he accepts. Then: merge batch -> wt done tracks -> delete batch.
  A rejected batch comes back as many times as it takes — no partial acceptance, ever. On a
  re-check he re-walks ONLY what the fix touched; everything else is re-proved by the suites.
- Bounds (§13.10): a batch never grows after it is cut; days not weeks; forward-merge main ->
  batch -> tracks daily.
- Two journals (§13.12), both maintained by scripts/batches.mjs, never by hand: open-batches.md
  on main says WHICH batches are open; batch-journal.md on the batch branch says what is
  happening inside it (items+acceptance, who holds what, returns, questions, deferred). Only
  OPEN work is recorded — closing deletes both, there is no archive. Keep the journal current:
  it is what survives a lost context.
- Fast fix (§13.11) = a VALUE, not behaviour, and it bypasses §13 entirely: main -> fix/<slug>
  -> main. The moment logic must change, STOP and tell Lev it belongs in the big process.
- The road is named at the start: /fast-fix = small, /batch = big. /fast-fix is Lev ASKING for
  the small road, not ruling that it fits — check BEFORE cutting the branch, and say so if not.

CHANGE PROTOCOL (§7)
- Stories do not grow; discovery is routed (new story / DW-xx), never absorbed.
- A doc the change invalidates is fixed in the SAME branch. Two contradicting docs is never a
  resting state.

FEEDBACK TO LEV (CLAUDE.md)
- Russian, plain language, no jargon. Every finding: user flow -> cause with file:line -> full fix.
- Manual checks: what to prepare (copy-pastable), what to click, expected VISIBLE result, how to confirm.
`.trim();

process.stdout.write(DIGEST + '\n');
