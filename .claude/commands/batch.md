---
description: Run a batch of work (bugs and/or features) through DEV_RULES §13, to a single checkpoint for Lev
---

Lev has handed over a batch: `$ARGUMENTS`

Run it through `docs/DEV_RULES.md` §13. Read §13 in full before starting — what follows are the
steps, not a summary of the rules. Diagram: `docs/process/batch-process.drawio`.

## Order

1. **Open the batch (§13.1).** In the **main worktree**, standing on `main`:
   `node scripts/batches.mjs open <slug> "<what is in it>"`. One command: it registers the
   batch on `main`, cuts the branch and creates the journal. This branch is the batch's home
   for its whole life — not an assembly area at the end of it. It never gets a worktree.

   From then on, **keep the journal current**
   (`_bmad-output/implementation-artifacts/batch-journal.md`): items and their acceptance, who
   holds what, what came back and why, questions, deferred list (§13.12). It is what survives
   a lost context — if it is stale, the batch's state exists nowhere.

2. **Intake (§13.3).** Build the queue from three sources: what Lev said above,
   `prod-reports/<version>/` (production screenshots), and — once the extension is public —
   user complaints. Nothing outside the queue is worked on. **Once cut, the batch does not
   grow** (§13.10): new work waits for the next one.

3. **Acceptance (§13.4).** Write it yourself, before anything is distributed, per item: the
   observable behaviour that decides "done", **and the public interface** (signatures, types,
   endpoint contracts). Without the interface the test author has nothing to write against.

4. **Architecture (§13.5)** — only if the batch contains a feature. The `architect` agent, once
   for the whole batch, **on the batch branch**, before fan-out. Its second output is the
   surface map for step 5.

5. **Fan-out (§13.6).** Slice into tracks with disjoint surfaces (§4.1); anything overlapping
   serializes. Track branches are cut **from the batch branch** via
   `node scripts/wt.mjs new <namespace>/<slug>` — it takes the open batch as the base by
   itself. Inside a track, one agent per stage: `story-dev` writes the code, `test-author`
   writes tests from the acceptance criteria and **never reads the implementation**,
   `story-reviewer` tries to break the result.

6. **Assembly and testing on the batch branch (§13.2).** Tracks merge back in. Also here: the
   `e2e/live/` run — **once per batch**, not per track — and the shared documents
   (`dd.md`, `srs.md`/`urs.md`, `ux.md`, the maps). A track only fixes documents it alone owns.

7. **Review — before the checkpoint, never after (§13.9).** Each track's own, plus an
   integration review of the batch, which is the only place a defect living between two tracks
   is visible. Whatever fails goes **back to its own track branch**; it is never patched on the
   batch branch. Keep the ledger of what went out to whom. Healthy tracks wait — the batch
   lands whole or not at all, and it may come back as many times as it takes.

8. **Checkpoint.** Give Lev three things together, in Russian, in plain language:
   - the manual check-list in the `CLAUDE.md` format (what to prepare, with copy-pastable
     commands → what to click → what must be **visible** → how to confirm it);
   - the questions from §13.7, each with the option you already took so nothing blocked;
   - the deferred list from §13.8, each with its reason.

   Then bring up the stack (`/manual-test`) built from the batch branch, and wait for his
   verdict.

   **If he rejected the previous pass, the check-list is a delta** (§13.9): only what the fix
   could have affected. Everything else is re-proved by re-running the suites and the live
   run, not by sending him round the whole list again. Say plainly at the top which items are
   in the delta and why.

9. **After his yes — close-out only (§13.9); nothing new is looked for.** In order:
   `node scripts/batches.mjs finish` (on the batch branch — drop the journal) → merge
   `batch/<slug>` into `main` (`--no-ff`) → `node scripts/batches.mjs close <slug>` (on `main`
   — drop the register row) → `wt done` for every track branch → delete the batch branch →
   `node scripts/batches.mjs check` must be green. `main` is not touched before his yes — the
   hook will not allow it anyway.

## While the batch is alive

- Forward-merge downward every day: `main` → the batch → every track worktree (§13.10).
- Nothing lands in `main` while the batch is open. A fast fix written meanwhile waits on its
  own branch and merges **after** the batch (§13.11) — otherwise the contents of the folder
  Lev loaded the extension from would change under him mid-check.
- Three working days without a checkpoint: go to Lev with what is ready and carry the
  unfinished item into the next batch as its first item.

## Do not

- Do not halt a track to ask Lev something. Record the question, take the most reasonable
  option, say which one, keep going (§13.7).
- Do not fix a finding on the batch branch — only in its home track (§13.9).
- Do not prune track branches after they merge into the batch. Deletion happens only after the
  merge into `main`.
- Do not defer anything that is in the acceptance criteria, leaves a user on a broken path, or
  touches security or money (§13.8).
- Do not grow an item, and do not grow the batch (§7, §13.10).
- Do not decide architecture inside a track — the shared documents live on the batch branch
  (§13.2).
