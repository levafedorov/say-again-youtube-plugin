---
description: Change a value — a string, a number, a colour, a threshold — through DEV_RULES §13.11, bypassing the batch process
---

Lev is asking for a fast fix: `$ARGUMENTS`

This is the small process (`docs/DEV_RULES.md` §13.11). Read §13.11 before starting.
Diagram: `docs/process/fast-fix-process.drawio`.

## Step 0 — decide whether it IS a fast fix. Do this FIRST, before cutting anything.

A fast fix **changes a value, not behaviour**: a string, a number, a colour, a threshold. No
new branch of logic — no new condition, no new state, no new call, no new field, no migration.

Go and look at the code before answering. If the answer is no, **stop here and tell Lev it is
a big problem and belongs in the big process** (`/batch`), in plain Russian, saying concretely
what logic would have to change and why. Do not open a branch, do not start "just to see".

Being asked for a fast fix is not the same as it being one. Lev is asking, not asserting — he
expects to be told when he is wrong about the size, and that is the single most valuable thing
this command does.

## Step 1 — branch

```
node scripts/wt.mjs new fix/<slug> --from-main
```

`--from-main` matters: if a batch is open, wt.mjs would otherwise base the branch on the batch
branch, and the fix would ride into `main` with the batch instead of standing on its own.

## Step 2 — the change, all three parts, one commit

1. **The value** in the code.
2. **Every document that states the old value.** Search for it — do not assume you remember
   where it is written. A document left saying the old number starts lying the moment you
   commit.
3. **Every test that asserts the old value.** Otherwise CI goes red and the fix looks like a
   breakage.

Grep for the old value across the repo before you edit anything: it is nearly always in more
places than the ask implies. Say in the commit message which places you found.

**If step 2 turns into logic — stop, exactly as in step 0.** "The branch is already open" is
not a reason to finish it. A fast fix that quietly grew into a behaviour change is the only
failure this small process can produce that the big one cannot, and there is no reviewer and
no test author here to catch it.

## Step 3 — verify

Run what the change touches: typecheck, unit tests, and the e2e suite if the value crosses a
user-visible surface. Report the real result, including failures.

## Step 4 — show Lev the diff

`git diff main...fix/<slug>`, explained in plain Russian: what changed, where, and what he
will see differently. If anything about it is a judgement call — wording, a rounded number —
say which option you took (§13.7: a question, never a block).

## Step 5 — merge, when he says go

- **If no batch is open:** merge into `main`, `--no-ff`, then `node scripts/wt.mjs done
  fix/<slug>`.
- **If a batch IS open:** do not merge. The fix waits on its branch until the batch has landed
  (§13.11), because merging into `main` mid-batch swaps the working tree under Lev while he is
  walking the check-list. Tell him it is ready and parked, and say which batch it is waiting on.

The merge into `main` is refused by the guard hook until Lev has said go; once he has, prefix
the merge with `SAYAGAIN_MERGE_OK=1`.
