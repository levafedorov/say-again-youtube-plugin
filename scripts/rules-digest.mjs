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
- main is the only trunk. Never commit on main. Branch namespaces: story/ fix/ spike/ docs/ chore/ review/.
- Worktrees only via \`node scripts/wt.mjs new <branch>\`, never \`git worktree add\`.
- Anything Lev loads in Chrome is built in the MAIN worktree (§4.7) — the extension ID comes
  from the folder path and dev auth is keyed to it. Same for live-YouTube runs (e2e/live/).

BATCH DELIVERY (§13) — the normal working mode
- Intake: Lev's message, prod-reports/<version>/, later user complaints. Nothing else starts work.
- Acceptance criteria are written BEFORE distribution, by the orchestrator (§13.2).
- Architecture stage runs once for the whole batch, BEFORE fan-out — never inside a track (§13.3).
- Separate agents per stage; the test author never reads the implementation diff (§13.4).
- Autonomy (§13.5): technical decisions are the agent's, silently. What the user sees, money,
  and irreversible actions are Lev's — recorded as a QUESTION, not a block. Never halt a track.
- Deferral (§13.6): never defer anything in the acceptance criteria, anything that leaves a
  user on a broken/silently-wrong path, or anything about security or money. Reasons always.
- Checkpoint (§13.7): tracks converge on review/<slug> in the main worktree. Lev gets the
  manual check-list (Russian, CLAUDE.md format) + the questions + the deferred list, together.
  main is not touched until he accepts.
- Fast change (§13.8) = a value, not behaviour. The moment logic must change, stop and say so.

CHANGE PROTOCOL (§7)
- Stories do not grow; discovery is routed (new story / DW-xx), never absorbed.
- A doc the change invalidates is fixed in the SAME branch. Two contradicting docs is never a
  resting state.

FEEDBACK TO LEV (CLAUDE.md)
- Russian, plain language, no jargon. Every finding: user flow -> cause with file:line -> full fix.
- Manual checks: what to prepare (copy-pastable), what to click, expected VISIBLE result, how to confirm.
`.trim();

process.stdout.write(DIGEST + '\n');
