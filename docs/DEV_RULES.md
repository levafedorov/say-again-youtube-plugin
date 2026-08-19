# Development Rules

Updated: 2026-08-10
Status: **Binding since 2026-07-23** — the reconstruction (`_bmad-output/planning-artifacts/reconstruction-plan-2026-07-15.md`) is executed in full: phases 0–6 are all merged to `main`. Phase 5's product is on the trunk too — `.github/workflows/ci.yml`, `.github/workflows/deploy-backend.yml` and `docs/DELIVERY.md`. What CI actually runs, and what is deliberately left outside it, is §10; do not read "phase 5 is merged" as "everything in §10 is machine-checked".

Companion to `DOC_RULES.md`. That file governs what documents exist and how they are written.
This file governs **how work is planned, built, reviewed and merged** — for every epic and
every story from here on, regardless of subject matter.

These rules are deliberately short. A rule that is not enforceable by a script, a CI check, a
BMAD override, or a review question is a wish, not a rule — see §12.

---

## 1. Principles

1. **One fact, one home.** Every requirement, decision and status has exactly one definition
   site. Everything else cites it. Duplication is a defect.
2. **Derive, don't mutate.** Shared state is generated from per-item files. Two parallel
   workers never write the same file.
3. **Commit what we author; ignore what we install.** Our rules, overrides and scripts are
   source and live in git. Vendored libraries are dependencies and do not.
4. **Isolation over coordination.** Two tracks must not need to agree on anything while
   running.
5. **Optimize for a cold context.** A fact should cost one grep, not a whole-file read.
6. **Discovery is normal, not failure.** Integration problems surface when a surface exists.
   Spikes and reality-checks are cheap guidance, never mandatory gates.

---

## 2. The pipeline

Every change enters the system through the same path. Each stage has one owner and one output.

```
intent (Lev)
  → docs/mvp/urs.md          user need — gets a UN-xx
  → docs/mvp/srs.md          system requirement — gets FR-xx / NFR-xx / A-xx / AC-xx
  → docs/mvp/dd.md           design decision — gets a DD-xx   (only if architectural)
  → docs/mvp/ux.md           UX requirement — gets a UX-DR-xx (only if it has a surface)
  → epics.md                 epic + story breakdown — CITES ids, DEFINES none
  → story file               one story, one file, Status: ready-for-dev
  → branch + worktree        story/<story_key>
  → code + tests             on that branch only
  → review                   on that branch only
  → merge to trunk           = done
```

**Rules:**

- **Nothing enters a story that is not first a requirement with an ID.** The one exception is
  the story's own "acceptance criteria required to leave the system working" block — the dev
  agent owns those, and they must stay small enough to fit in that block. If they don't, they
  are a requirement and belong in `srs.md`.
- **`epics.md` defines nothing.** It breaks work down and cites IDs. If a fact exists only in
  `epics.md`, that is a bug.
- **Requirements flow forward only.** Changing a story never changes what was required.
  Changing what is required goes back to §7.

---

## 3. Trunk, branches, worktrees

- **`main` is the only trunk.** It is always releasable-in-intent, always green, and every
  branch descends from it. In batch mode the descent is two steps, not one: `main` →
  `batch/<slug>` → the track branches, which are cut from the batch branch and not from
  `main` (§13.1). A `fix/<slug>` outside a batch is cut from `main` directly (§13.11).
- Branch namespaces — no others:
  - `story/<story_key>` — exactly the sprint key, no abbreviations, no drift.
  - `fix/<slug>` — one defect too small to be a story: a `KI-xx`, a `prod-reports/`
    finding, a regression. Same contract as a story branch (§5) minus the story file;
    its acceptance criteria are written at intake instead (§13.4).
  - `spike/<slug>` — throwaway (§8). Messy commits are fine.
  - `docs/<slug>` — documentation-only work.
  - `chore/<slug>` — process and infrastructure work with no product scope (scripts,
    CI, tooling, reconstruction phases).
  - `exp/<slug>` — one MVP experiment shipped to the store to see whether anyone uses it
    (`docs/experiments.md`). Cut from `main` in the main worktree, built and tested there,
    merged back into `main`. No story file, no acceptance ceremony — it is thrown away or
    kept on the evidence.
  - `batch/<slug>` — the home of one batch for its whole life (§13): cut from `main` **in
    the main worktree**, never given a worktree of its own (§4.7). Tracks are cut from it,
    return to it, and it holds the shared documents and the architecture — it is a tech
    lead's branch, not a merge point, which is why it is not called `review/`.
- **One story = one branch = one worktree = one commit** on merge, `--no-ff`.
  Review fixes stay on the branch.
- Worktrees live at `../say-again-<branch-slug>`. Created only via `wt new`, never by hand.
- **The merge into `main` is what marks a story `done`.** Nothing else does.
- **Pruning is part of merging into `main`** — and only into `main`. `wt done` removes the
  worktree and deletes the branch local and remote. A branch merged into `main` that still
  exists is an error, not history.
  **A track merged into its `batch/<slug>` is not done and is not pruned.** The batch branch
  sits between the tracks and the trunk: work is assembled, tested and reviewed there, and
  anything rejected goes back **to its own track branch**, which therefore has to still
  exist. The order is: assemble → Lev accepts → the batch merges into `main` → *then*
  `wt done` for each track (§13.9).

---

## 4. Multi-track

A **track** is: one branch + one worktree + one agent + one declared surface. Tracks are
designed to be independent; if two tracks need to coordinate at runtime, they were scoped
wrong.

**Rules:**

1. **Declare the surface.** Every story file names the subsystem/files it owns, in its
   frontmatter (`surface:`). Two concurrent tracks **must** have disjoint surfaces. If they
   overlap, they serialize — no exceptions, no "we'll be careful".
2. **Never write shared or generated state on a track.** The sprint index, and anything else
   marked generated, is written on the trunk only. A track writes its own story file and its
   own code.
3. **Forward-merge, don't diverge.** Every active track merges `main` into itself after each
   trunk merge, or daily, whichever is sooner. A track that has not seen the trunk in a week
   is a merge incident waiting to happen.
4. **Declare the convergence point before starting.** A track states up front where it merges
   and what "acceptable to merge" means. A track without a stated endpoint is a hobby.
5. **Bound concurrency by review capacity, not by ambition.** Lev is the reviewer for product
   and visual decisions and cannot be parallelized. Default ceiling: 2–3 tracks, of which at
   most one requires live visual review. Doc and spike tracks are cheap; story tracks are not.
6. **Track types and what they may touch:**
   - *Story track* — product code + its tests + the docs its change invalidates (§7).
   - *Spike track* — anything, because none of it merges (§8).
   - *Docs track* — `docs/` and `_bmad-output/` only, never product code.
7. **Anything Lev loads in Chrome is built in the MAIN worktree, never in a track's.**
   Tracks are where work happens; the **batch branch** is where it is assembled for a
   human. Cut `batch/<slug>` from `main` **in the main worktree**, cut the tracks from it,
   merge them back into it, build there, and hand him that path. `main` itself stays
   untouched until he accepts (§13.1).
   **This is not tidiness.** Chrome derives an unpacked extension's ID from the absolute
   path of the folder it is loaded from, so a build under `say-again-<track>` gets a
   different ID than the usual one — and that ID is what the dev environment is keyed to:
   the Supabase auth redirect allow-list and the Google OAuth client both hold
   `https://<extension-id>.chromiumapp.org/`. Load from the wrong folder and sign-in fails
   in a way that looks like an auth bug and costs an hour to disbelieve.
   Corollary: a review build assembled from several tracks is one load, one look, one
   verdict — which is also how §4.5's "review capacity" ceiling is actually respected.

---

## 5. Story contract

A story file is the unit of work and the unit of memory. It must carry:

- `Status:` frontmatter — **the single source of truth for status** (§6).
- `surface:` frontmatter — what it owns (§4.1).
- `baseline_commit:` frontmatter — the trunk commit it branched from.
- Acceptance criteria: cited spec IDs, plus story-local checks numbered
  **`AC <story>.<n>`** (e.g. `AC 4.3.1`) — never a bare `AC 3`, which collides with spec-level
  `AC-3`.
- A **scope fence** — what this story is *not*. The fence is binding (§7).
- References to the `docs/` sections it implements.

Story files are **append-only history** once merged. They are never retrofitted.

---

## 6. Status protocol

- **The story file's `Status:` is the truth.** Nothing else.
- **The sprint index is generated**, never hand-edited, and regenerated on the trunk.
- Transitions are **monotonic**: `backlog → ready-for-dev → in-progress → review → done`.
  Status never regresses; a rejected review returns the story to `in-progress`, which is not a
  regression because `done` was never reached.
- Epic status is derived from its stories. Nobody sets it by hand.
- **No narrative in machine files.** Decisions and history go to `_bmad-output/decision-log.md`
  and the retros. A YAML file carries no prose.

---

## 7. Change protocol (agile)

Change is expected. The rule is not "resist change" — it is **land change at the right
altitude, once**. Classify by what the change actually invalidates:

| What happened | Where it lands | Who decides |
|---|---|---|
| Lev changes what the product should do | `urs.md`, then `srs.md` (kept in sync per DOC_RULES rule 10), then `epics.md` | Lev |
| An AC needs clarifying, meaning unchanged | The story file + its Change Log | agent |
| Code proves a design decision wrong | **`dd.md` is corrected** — in the same branch as the code | agent proposes, Lev approves |
| We deliberately accept a lesser solution | A `T-xx` trade-off in `considerations.md` — forward-looking, never a description of old behavior | agent proposes, Lev approves |
| Work is discovered mid-story that is out of its fence | A **new story** (if needed now) or a **`DW-xx`** deferred item (if not). **Never grown into the current story.** | agent |
| A review finds a real problem we won't fix now | `DW-xx` in `deferred-work.md` | agent |
| A known bug ships | `KI-xx` in `known-issues.md` — **unless it is already a `DW-xx`**, in which case it keeps that id and `known-issues.md` names it instead of copying it. One defect in two registers is what rule 11 forbids, and the copy is the one that goes stale | agent |
| The plan itself no longer makes sense | `correct-course` → a dated sprint-change-proposal | Lev |

**The three rules that matter most:**

1. **Stories do not grow.** The scope fence is binding. Discovery is routed, not absorbed.
   This is what keeps a story reviewable and a track parallel-safe.
2. **The doc that a change invalidates is fixed in the same branch as the change.** Not
   "recorded as a trade-off for later", not "noted in the retro" — corrected, at the source.
   A trade-off row records *what we gave up*, never *that the design doc is now wrong*. This
   single rule is what prevents the design docs from drifting out from under the code.
3. **Two contradicting documents is never an acceptable resting state.** If code and spec
   disagree, one of them is a defect. Decide which, that day.

---

## 8. Spikes

A spike buys information, not code.

- **Write the acceptance bar before starting** — the specific, measurable thing that decides
  go/no-go. A spike without a stated bar produces opinions.
- The branch is `spike/<slug>` and its **code is throwaway**. It never becomes the
  implementation.
- **Only the findings document merges**: `docs/temp/<topic>-feasibility.md`, ending in an
  explicit go / no-go / conditional-go plus the conditions.
- A "go" produces requirements and stories through §2 like anything else — the spike does not
  skip the pipeline.
- Spikes are **offered, never mandated**. They are cheap guidance for genuinely unknown
  territory, not a gate in front of ordinary work.

---

## 9. Review and merge

- Review runs **on the story branch**, diffed against `main`.
- Findings are written in the plain-language three-part form required by `CLAUDE.md`: what the
  user does and sees, why it happens (file and line), how to fix it in full.
- Every finding ends in exactly one of: fixed on this branch, `DW-xx`, `KI-xx`, or dismissed
  with a reason. Nothing is left implicit.
- **Approved + all fixes resolved → merge to `main` → the story is `done`.** Not approved →
  the branch stays open. No partial merges.

---

## 10. Quality gates

- **CI runs on `main` and on pull requests into `main`** — nothing else
  (`.github/workflows/ci.yml`). Say the consequence out loud rather than discovering it: a
  track branch with no pull request gets **no CI signal at all**. That is one more reason the
  suites are run on the batch branch, where every track has landed (§13.2), instead of being
  assumed to have run per track.
- The gate is three jobs: **`ci`** — build `shared`, typecheck all three packages, `pnpm -r test`,
  then `pnpm test:scripts` (the repo-root `scripts/` tests, which `-r` never reaches — it walks
  only `packages/*`, so those files sat unexecuted until 2026-08-04);
  **`e2e`** — the built extension in real Chromium against local YouTube snapshots and the fake
  backend; **`extension-build`** — the real store build via `pnpm release:extension`, as a canary
  for prod-build breakage, publishing no artifact. `DELIVERY.md` §4 describes all three in full.
- **Deliberately outside the gate**, so nobody reads green as complete:
  - **linting** — there is no linter configured anywhere in this repo. It is deferred on
    purpose, not forgotten (`DELIVERY.md` §4, and its deferred backlog in §8); "lint is part
    of the gate" was a wish, and this line replaces it.
  - the **live-YouTube suite** (`e2e/live/`) — minutes long, needs a visible browser, and has a
    third outcome (`INCONCLUSIVE`) a robot cannot act on. It is a manual gate, run once per
    batch on the batch branch (§13.2).
  - the **card-limit atomicity probe** (`packages/backend/scripts/verify-card-limit-atomicity.mts`)
    — the only evidence that the free-tier cap actually holds when saves arrive at once, because
    it drives genuinely parallel clients against a real database and no mock can do that. Manual
    for the same reason as the live suite: it needs a real Postgres, so CI cannot host it today
    (`DW-78` is the job that would). Mandatory before any deploy whose diff touches the
    enforcement path, and once per batch on the batch branch (§13.2); the exact trigger list is
    in `packages/backend/README.md`. Its **compilation** is not manual — `tsconfig.check.json`
    covers `scripts/`, so a rename that breaks it fails CI.
  - `node scripts/sprint-index.mjs --check` and the `doc-checker` skill — both exist, both are
    run by hand. Neither is wired into CI.
- **Manual checks are declared, not assumed.** Anything DOM-coupled to YouTube, or dependent
  on a real external service, is manual or canary by design and must say so in the coverage
  map — with where it *is* covered instead.
- A green trunk is a precondition for starting a track, not a goal to reach later.

---

## 11. Agents

- **One agent owns one track.** Cross-track coordination happens through Lev, not between
  agents.
- **Inside a track, one agent per stage** — implementation, tests and review are three
  different agents, and the test author never reads the implementation (§13.6). This is not
  the same thing as splitting one implementation across agents, which is still banned below.
- Project agent roles are committed under `.claude/agents/` so every worktree has them.
  **There are six, and all six are in use.** Four are the stages named elsewhere in these
  rules: `architect` (the batch's design, written once before fan-out, §13.5), `story-dev`
  (implementation), `test-author` (tests written from the acceptance criteria alone, §13.6),
  `story-reviewer` (adversarial review of the branch, §9). The other two are asked for by
  name rather than reached in stage order:
  - **`doc-keeper`** — audits and repairs the documentation itself: unresolvable IDs, stale
    `Updated:` fields, URS/SRS drift, DOC_RULES structure. Used for a docs-only track (§4.6)
    and after any doc-heavy merge.
  - **`e2e-author`** — writes Playwright specs for the loaded-extension harness
    (`packages/extension/e2e/`). Used when a change needs e2e coverage that the harness does
    not yet have, since that is harness work, not unit-test work.
- Fan-out (multiple agents inside one task) is for **breadth**: parallel search, parallel
  review lenses, adversarial verification. It is not for splitting one story's implementation
  across agents — that reintroduces the coordination we removed in §4.
- **One hat at a time.** Product and visual direction is Lev's; technical load is the agent's.
  A single turn does not mix "what should this look like" with "how should this be built".

---

## 12. The learning loop

A retrospective produces action items. **An action item is not done when it is written down.
It is done when it cannot be forgotten**, which means exactly one of:

- an override in `_bmad/custom/*.toml` (the workflow now enforces it),
- a check in CI (the build now enforces it),
- a rule in this file or `DOC_RULES.md` (review now enforces it),
- a script that makes the wrong thing impossible.

A note, a memory, or a good intention is **not** an implementation.

The precedent is the model: the Epic 1 retrospective found that bundled commits made single
stories unreviewable. That finding became `_bmad/custom/bmad-{create-story,dev-story,code-review}.toml`,
and compliance for the next three epics was 16 out of 16. That is what a closed loop looks
like — and it is also why those overrides must live in git (§1.3), because a rule nobody can
see is a rule that silently stops applying.

### 12.1 What is mechanically enforced, and where

Added 2026-07-30, after the rules in this file were repeatedly agreed to and then missed.
The cause was not disagreement — it was that a file waits to be opened. These do not.

| Mechanism | Enforces |
|---|---|
| `SessionStart` hook → `scripts/rules-digest.mjs` | Puts the binding rules in front of the agent at the start of every session, so "I didn't look" cannot happen. |
| `PreToolUse`/Bash hook → `scripts/guard-git.mjs` | Refuses: committing on `main`; `git worktree add` by hand (§3); merging into `main` without Lev's recorded acceptance (§13.9); force-pushing. |
| `PreToolUse`/Edit,Write hook → `scripts/guard-write.mjs` | Refuses edits to generated files — `sprint-status.yaml` (§6). |
| `PreToolUse`/Bash,PowerShell hook → `scripts/guard-secrets.mjs` | Refuses to **read** a secret file through the shell. Added 2026-08-02 after it happened: the `Read(**/.env)` deny rule gates the file-reading tool alone, so `cat`, `Get-Content`, `rg` and a `node -e` one-liner all walked straight past it, and a survey subagent did. It blocks reads only — writing, listing, existence checks and any command that merely mentions the path are untouched, because a guard that blocks the normal path teaches everyone to route around it. `.env.example` and `.env.e2e` stay readable; quoted prose is stripped before analysis so a commit message explaining the guard cannot trip it. It fails **closed** on an unparseable payload, unlike `guard-git.mjs`, which fails open — the asymmetry is deliberate and argued in the file. **It has no test of its own, which this section's own rule says it should** (`DW-97`). |
| `/batch` and `/fast-fix` commands | Run §13 and §13.11 as steps instead of leaving them to be remembered — and make the choice between the two roads an explicit act at the start of a task, rather than something that settles itself once a branch is already open. |
| `scripts/wt.mjs` | Namespaces and worktree layout (§3); cuts tracks from the open batch branch, not from `main` (§13.1); refuses a worktree for `batch/`; refuses an unmerged or dirty close-out. |
| `scripts/batches.mjs` | The two journals exist, are consistent with the branches, and are cleaned up (§13.12). `check` fails on a stale row, an unregistered branch, or a merged branch still present; `close` refuses out of order. **`finish` refuses to delete the journal while any of the batch's own private vocabulary — its acceptance ids (`AC`, then a space **or a hyphen**, then an item prefix and a number) or its item names (the word "item" and the item's letter-and-number) — is still cited outside it**, and prints each with its file and line while the journal is still on disk to translate from. A citation split across a wrapped comment counts, and so does a placeholder letter after the dot. Without it a batch takes its criteria to the grave and every citation becomes a pointer to nothing: by 2026-08-03 that had happened in **four** batches — 219 citations in one, 43 in another, and 105 more across two older ones that the guard's own first version could not see. The pattern deliberately ignores the permanent register ids (`AC-104`) and §5's story-local `AC <story>.<n>`; a letter after the separator is what tells a journal id from a register one. It **cannot** see a bare item name with no `item` in front of it, and says so rather than implying otherwise. Tested in `scripts/journal-local-ids.test.mjs`; runnable on its own as `node scripts/journal-local-ids.mjs`. |
| `scripts/registers.mjs` | The shape of the two registers that grow without bound — `deferred-work.md` (DW) and `considerations.md` (T), `DOC_RULES.md` rule 12. It refuses a missing or malformed header line, a severity in an entry's title that disagrees with its metadata, a trigger or area outside the closed lists, a `checked` field that is neither a date nor `never`, **an id that is open and retired at the same time**, a cited id that resolves nowhere, and a stale generated index (`--write` regenerates it). The collision rule is the one with a price attached: on 2026-08-10 **seven** DW entries were open and resolved simultaneously, because a batch close-out wrote the Resolved lines and never deleted the open ones — so the register spent the day telling anyone who read it to go and fix seven things that were already fixed, and nothing could have noticed. Two false-positive shapes are deliberately allowed and are the load-bearing part of its test: inside a resolution record, an id in backticks is a cross-reference rather than a closure (`DW-89`, which its own record says is **not** closed), and so is any id named after the `— **RESOLVED**` marker (DW-67's record ends by naming DW-74, which is open). Tested in `scripts/registers.test.mjs`, which runs in CI through `pnpm test:scripts`, and whose cases were each proved able to fail by mutating the guard. |
| `scripts/prod-reports.mjs` | Screenshot retention — two versions, `check` fails on a third. |
| `_bmad/custom/bmad-{create-story,dev-story,code-review}.toml` | Bends the three BMAD workflows we use to these rules from the inside: the track's base branch, the status contract, the diff base, the finding dispositions, and a close-out that merges into the batch and does **not** prune. |

**A guard that is wrong is worse than no guard**, because it blocks the normal path and
teaches everyone to route around it. On its first real use `guard-git.mjs` failed three times:
it read the branch from its own working directory — the session's main worktree, sitting on
`main` — instead of from the `cd` the command begins with, so every commit from a track
worktree looked like a commit on the trunk; it fired on git commands that were merely quoted as
text rather than run; and it read the merge acknowledgement from its own environment, which a
hook never receives from the caller, leaving the escape hatch unreachable. All three are fixed
and all three are cases in `scripts/guard-git.test.mjs` — which is the actual lesson: a guard
needs a test for the same reason the code it guards does, and it needs one that exercises the
arrangement that really occurs. The version of that test which "passed" the acknowledgement
case did so by setting a variable no shell ever sets.

**Bootstrap exception — a fix to a guard is merged by Lev, by hand.** The guard that runs is
always the copy on `main`, so when the change being merged IS the guard's repair, the broken
version is the one deciding whether the repair may land. That deadlocked once, on 2026-07-30,
and the way out is Lev running the merge in his own terminal — hooks gate the agent, not him
(§12.1 above). This is the **only** sanctioned way past a guard. Weakening the rule, adding a
back door, or phrasing a command so the guard fails to recognise it is never one, and the
reason is the sentence this section opens with.

Two honest limits, stated so nobody mistakes the guard for a proof:

- The hooks gate the **agent's** tool calls, not Lev's terminal. He is the authority and is
  never blocked (his decision, 2026-07-30).
- `guard-git.mjs` cannot know whether Lev accepted a batch; it can only make the merge
  impossible without an explicit acknowledgement — `SAYAGAIN_MERGE_OK=1` written **into the
  command itself**, not exported into a shell, because a hook is a separate process spawned by
  the harness and never sees the caller's environment. Its job is to guarantee the ask happens,
  not to verify the answer.

---

## 13. Batch delivery

Sections 2–12 govern one change. This section governs the normal working mode agreed
2026-07-30: Lev hands over a **batch** — bugs, features, or both — and the orchestrating
agent runs it to a single checkpoint. The purpose is to take Lev out of every place where he
is only a pair of hands, and keep him in every place where the decision is genuinely his.

Diagrams: `docs/process/batch-process.drawio` (this section) and
`docs/process/fast-fix-process.drawio` (§13.11).

### 13.1 The shape

```
main ──cut──▶ batch/<slug>                        ← main worktree; the batch's home
                 │   acceptance, architecture, shared docs, scaffolding
                 │
                 ├──cut──▶ story/…  fix/…  ...    ← own worktrees, in parallel
                 │              ▲        │
                 │              └────────┘          rejected work goes home, comes back
                 │
                 ◀──merge─── tracks                 orchestrate · integrate · test · review
                 │                                  own the documents
                 ▼
              Lev loads the build from batch/<slug> and works the check-list
                 ▼
              batch/<slug> ──merge──▶ main
```

Three properties this buys. Each of them is lost by the obvious alternative — cutting tracks
from `main` and assembling them somewhere else — so none is decoration:

1. **Every track shares one base.** What Lev tests and what lands in `main` are literally the
   same commits. There is no step where "the assembly" and "the branches" have to be argued
   to be equivalent, and therefore no way for them to quietly stop being equivalent.
2. **The batch branch is a floor, not a one-way door.** Work that fails review or testing goes
   back to **its own track branch**, is fixed by its own author, and comes back. Nothing is
   patched in place on the assembly.
3. **`main` only ever receives what Lev accepted**, in one merge, after he said so.

Opening a batch is one command — `node scripts/batches.mjs open <slug> "<what is in it>"` —
which registers it on `main`, cuts the branch, and creates its journal (§13.12).

The batch branch lives **in the main worktree** — that is where the build Lev loads must be
produced (§4.7) and where live-YouTube runs execute. Tracks get their own worktrees. While a
batch is open the main worktree sits on `batch/<slug>`, not on `main`; anything that needs
`main` itself waits for the close-out.

### 13.2 The batch branch is a tech lead, not a merge point

Four duties live on it, and only the first is what "integration branch" normally means:

1. **Assembly** — tracks merge in, conflicts are resolved here, the combination is built.
2. **Testing the combination** — the e2e suite, the live-YouTube suite (`e2e/live/`), and the
   **card-limit atomicity probe** (`packages/backend/scripts/verify-card-limit-atomicity.mts`),
   each run **once here** rather than per track. The live suite is slow, needs the main
   worktree, and is good at catching what only breaks when the pieces are together; the probe
   needs a real database, which is why CI cannot host it (§10). Run the probe when the batch
   touched the limit-enforcement path — the trigger list is in `packages/backend/README.md`.
3. **Documents.** A track fixes the docs that only it invalidates (§7.2). Everything *shared*
   — `dd.md`, `srs.md`/`urs.md`, `ux.md`, the maps in `docs/README.md` — is corrected **here**,
   because those files have one definition site (§1.1) and two tracks editing them concurrently
   produce contradictions plus a merge conflict that hides them.
4. **Architecture.** New features and design changes get their `DD-xx` written here, before
   fan-out (§13.5).

So the agent holding this branch is not a merge robot; it is the tech lead and architect for
the batch. That is what the name says: the branch is the batch's home for its whole life, not
a staging area at the end of it.

### 13.3 Intake

Three sources feed one queue:

- Lev's message in session — a batch of bugs and/or features.
- `prod-reports/<version>/` — screenshots of production defects (see that folder's README).
- Once the extension is public: user complaints. They enter as bugs and, in the same batch,
  outrank features by default.

Nothing is worked on that did not enter through intake. What an agent finds on its own is
discovery and is routed by §7 — never started on.

### 13.4 Acceptance first, written by the orchestrator

Before anything is distributed, the orchestrating agent writes, per item, what *done* means:
the observable behaviour that decides it. Same artefact as §5's acceptance criteria, same
homes.

**It is written before implementation, never after.** It is the input the test author works
from (§13.6) and the bar the reviewer measures against (§9). Acceptance written after the
code describes the code — which is how a suite goes green while proving nothing.

It also fixes the **public interface** each item exposes — signatures, types, component
props, endpoint contracts. Not the implementation; the shape of it. Without that the test
author has nothing to write against and either blocks or invents an interface the code will
not match (§13.6).

### 13.5 Architecture before fan-out

If the batch contains any feature, an **architecture stage** runs first — once, for the whole
batch, on the batch branch, owned by the `architect` agent:

- The design is decided on its merits and `dd.md` is written to match: a real `DD-xx`, not a
  note to correct later. "Rough shape for now, tidy it after" is not a design decision, and
  §7.2's ban on leaving a doc the code contradicts applies at design time too.
- It runs **before** fan-out and never inside a track — see §13.2 duty 3 for why shared
  documents cannot be edited from two tracks at once.
- Its other output is the **surface map**: which files each item owns, which is what makes
  §13.6's disjointness check possible at all.

### 13.6 Fan-out, and who writes the tests

Slicing the batch into tracks is the orchestrator's call and obeys §4: disjoint surfaces, or
serialize. Tracks are cut **from the batch branch**, not from `main` (§13.1). Inside a track
the stages have **separate agents**:

| Stage | Agent | May read |
|---|---|---|
| implementation | `story-dev` | everything |
| tests | `test-author` | the acceptance criteria and the public interface — **never the implementation diff** |
| review | `story-reviewer` | everything, adversarially |

The separation is the whole point. A test author who reads the implementation writes tests
that mirror it: green, and blind to exactly the case the implementation missed.

Coverage stays full per §10 — unit plus the e2e suite, inside the track; when the harness
itself has to be extended for the item, that part is `e2e-author`'s (§11), not a fourth thing
`test-author` does on the side. Live-YouTube runs
(`e2e/live/`) do **not** happen per track: they run once on the batch branch (§13.2), in the
main worktree, for §4.7's reason — an unpacked extension's ID comes from its folder path and
dev auth is keyed to the main worktree's ID, so a live run from a track's folder fails looking
like an auth bug.

### 13.7 Autonomy boundary

Inside a track, agents **decide and proceed**. They do not stop to ask.

| Kind of decision | Who decides |
|---|---|
| technical — structure, naming, algorithm, test shape, refactor | the agent, silently |
| what the user sees or is told; wording; visual behaviour | Lev — **question, not a block** |
| money, live-service state, anything irreversible | Lev — **question, not a block** |

"Question, not a block" is literal: the agent records the question, takes the most reasonable
option, states which one it took, and continues. The questions arrive together at the
checkpoint (§13.9). A track that halts waiting for Lev has restored the bottleneck this
section exists to remove.

### 13.8 What may be deferred

Deferral (`DW-xx`, §7) is for work discovered along the way, never for work commissioned.

**Never deferrable:** anything in the item's acceptance criteria; anything that leaves a user
on a broken or silently wrong path; anything touching security or money.

**Deferrable:** discovery outside the item's fence; improvements no user would notice; work
that needs a decision from Lev.

Every deferred item carries its reason, and the batch's whole deferred list is handed over at
the checkpoint. Silent deferral is the failure this rule exists to prevent — a register
nobody reads is a landfill.

### 13.9 The checkpoint, and the close-out

**Nothing reaches Lev unreviewed, and nothing is reviewed after he has accepted.** Both
halves run first: each track's own review (§9), and an integration review on the batch branch
— the only place a defect that lives *between* two tracks can be seen at all.

A step that can produce a finding after he has said yes leaves two bad exits: merge a known
defect, or go back to him and make his acceptance meaningless. What remains after his yes is
close-out only — green CI, no conflicts, documents in place, merge.

**Rejected work goes home.** Whatever fails review or testing returns to **its own track
branch**, is fixed there by its author, and is merged back in. The orchestrator keeps the
ledger of what went out to whom — that ledger is the batch journal (§13.12) — carries on with
the tracks that are healthy, and **waits**. A defect belonging to no single track, because it
only exists where two meet, gets its own `fix/<slug>` off the batch branch and joins as an
ordinary participant.

**There is no limit on how many times a batch may come back, and no partial acceptance**
(Lev, 2026-07-30). A rejected batch goes round again until it is right; the healthy items wait
for the sick one rather than landing without it. Splitting the batch to release the good parts
was considered and rejected for the reason that it does not actually solve anything: the
problem item simply gets carried from batch to batch instead, and now it is being carried
while nobody is looking at it. A batch lands whole or it does not land.

When the batch is green, Lev receives three things together, always in this shape:

1. a manual check-list in plain Russian — how to prepare the state, what to do step by step,
   the expected *visible* result, and how to confirm it (the E2E format required by
   `CLAUDE.md`);
2. the questions from §13.7, each with the option that was taken;
3. the deferred list from §13.8, each with its reason.

Then the dev stack is started for him, on the build from the batch branch. He accepts or
rejects. **`main` is not touched before he accepts.**

**On a second and any later pass, he re-walks only what the fix touched** (Lev, 2026-07-30) —
not the whole check-list. So the check-list handed over after a rejection is a *delta*: the
items the fix could plausibly have affected, and nothing else. Everything outside it is
re-proved by machine, not by him: the full unit and e2e suites, plus the live-YouTube run
(§13.2), re-run on the batch branch before he is handed anything, exactly as on the first
pass. If a regression can only be caught by a human re-walking an untouched path, that path
had no test — which is a gap to close in the suite, not an hour to spend on Lev.

Without this rule three rounds of fixes cost three full manual passes, and the bottleneck this
whole section exists to remove reappears at the very last step.

**Close-out, in this order and only this order:**

1. Lev accepts.
2. `node scripts/batches.mjs finish` on the batch branch — the journal is working state and
   does not belong in the trunk (§13.12).
3. `batch/<slug>` merges into `main`, `--no-ff`. Per-item history survives: each track went
   in as its own commit (§3), and merging the batch preserves them rather than collapsing
   them into one "changes from the 30th" — the unreviewable bundle the Epic 1 retrospective
   outlawed (§12).
4. `node scripts/batches.mjs close <slug>` on `main` — the register drops the row.
5. `wt done` for every track branch in the batch.
6. The batch branch is deleted.
7. `node scripts/batches.mjs check` — green, or the close-out is not finished.

Pruning any of it earlier destroys the only place a fix can be sent back to.

### 13.10 A batch does not grow, and does not age

The failure mode of an assembly branch is not difficulty — it is **duration**. A branch that
lives for weeks diverges from the trunk until the final merge becomes its own project. Four
rules, and the first does most of the work:

1. **A batch does not grow.** Once it is cut, nothing is added — not by Lev, not from
   discovery. New work waits for the next batch. This is §7's "stories do not grow", one
   level up, and it is the actual cause: branches live long because things keep being dropped
   into them, not because the work is slow.
2. **Its size is measured in Lev's time, not in items** — as much as he can genuinely verify
   by hand in one sitting. More than that is two batches and two checkpoints.
3. **Days, not weeks.** A batch that has not reached its checkpoint in three working days
   goes to Lev with what is ready; the unfinished item is pulled out and becomes the first
   item of the next batch. Not "we'll show it once it's all done".
4. **Forward-merge downward, daily:** `main` → the batch branch → every track (§4.3). Nothing
   lands in `main` while a batch is open, so in practice this keeps the tracks level with the
   batch; a fast fix written in the meantime waits on its branch and merges after the batch
   (§13.11).

### 13.11 Fast fixes — the small process

```
main ──cut──▶ fix/<slug> ──merge──▶ main
              code + the docs that state the value + the tests that assert it
```

A fast fix **changes a value, not behaviour**: a string, a number, a colour, a threshold. No
new branch of logic. It does not enter §13 at all — no batch branch, no fan-out, no
checkpoint. One branch off `main`, one commit carrying the change together with the documents
that stated the old value and the tests that asserted it, the diff shown to Lev, merged.

**The size test is the agent's job, and it is a stop, not a judgement call.** If the fix turns
out to need a logic change — a new condition, a new state, a new call — the agent **stops and
tells Lev it is a big problem and belongs in the big process**. It does not finish it "while
the branch is open". A fast fix that quietly grew into a behaviour change is the one thing
this small process can produce that the big one cannot, which is exactly why the stop is
mandatory rather than advised.

The test runs **twice**: before the branch is cut, and again if the work turns out bigger than
it looked. Lev invoking `/fast-fix` is a request, not a ruling — he is asking for the small
road and expects to be told when the task does not fit on it. Being told at step 0 costs him a
sentence; being told after the merge costs a behaviour change that nothing reviewed.

**The two roads are chosen out loud, at the start.** `/fast-fix` runs this section; `/batch`
runs the rest of §13. Naming the road before the work begins is what stops it being decided
by whichever one is more convenient once the branch is already open.

**An open batch queues the merge, not the work.** The fix is written, reviewed by Lev on the
diff, and left ready on its branch; it merges into `main` **after the batch has landed**
(Lev, 2026-07-30). Nothing is forward-merged into the batch and nothing is patched around it.
Being ready-and-waiting is a state the register can see, so it does not get forgotten (§13.12).

The reason is the main worktree. While a batch is open it sits on `batch/<slug>`, and that
folder is what Lev has loaded in Chrome and is walking the check-list against. Merging a fix
into `main` means putting `main` back in a working tree, which would swap the contents under
his hands mid-check — and it would look like the product suddenly misbehaving, not like a
merge. Waiting costs a day at most (§13.10 bounds a batch to days), and it removes the
collision entirely rather than managing it.

### 13.12 The two journals

Work in flight has to be visible from outside one agent's head. It is not, by default: a long
batch outlives a context window, and the main worktree is shared with other sessions that have
no way to know what is already taken. Two files fix that, at two levels, and neither is
allowed to accumulate.

| | Where | Answers | Changes |
|---|---|---|---|
| **The register** — `_bmad-output/implementation-artifacts/open-batches.md` | on `main` | *which* batches are open | twice per batch |
| **The journal** — `_bmad-output/implementation-artifacts/batch-journal.md` | on the batch branch | what is happening *inside* this batch: items and their acceptance, who holds what, what came back and why, the questions, the deferred list | several times a day |

**They are split because they live at different rates, not for tidiness.** `main` is not
touched while a batch is open (§13.11), so frequent updates there are impossible; on the batch
branch they are ordinary. One combined file would have to break one of those two facts.

**Only open work is recorded, at either level.** Closing removes the row *and* the journal —
there is no archive, no "recently closed" section, no folder of finished batches. History is
already in git: the batch's merge commit shows exactly what went in, and anything worth
telling as a story goes to `decision-log.md`. A register that keeps its dead entries stops
being read within a month, at which point it is worse than nothing, because it looks
authoritative.

**The register is `scripts/batches.mjs`'s, never a hand edit**, and the script does the git
work itself — the register lives on `main`, which is neither hand-committed to (§3) nor even
checked out while a batch is open. **The journal's *lifecycle* is the script's too, its
*contents* are not:** `journal` writes the skeleton and refuses to touch a file that already
exists, `finish` deletes it — and in between, what goes inside it is written by hand on the
batch branch, several times a day. That is exactly what the table's "Changes" column says.
The script guarantees the file exists and later disappears; the orchestrator writes the
record. Making the lifecycle one command is what stops it being the step everyone skips:

```
node scripts/batches.mjs open <slug> "<what is in it>"   register on main + cut the branch + create the journal
node scripts/batches.mjs journal                         (re)create the journal skeleton — on the branch, if it is missing
node scripts/batches.mjs finish                          drop the journal — on the branch, BEFORE the merge
node scripts/batches.mjs close <slug>                    drop the row — on main, AFTER the merge
node scripts/batches.mjs list                            which batches are open right now
node scripts/batches.mjs check                           drift, in three directions
```

`check` is the part that makes "cleaned up promptly" real rather than intended. It fails on a
row whose branch is gone (a close-out nobody finished), on a `batch/*` branch with no row
(work the trunk cannot see), and on a merged batch branch that still exists (§3). Ordering is
enforced too: `close` refuses while the branch is unmerged, and refuses if the journal came
into `main` with the merge — which is what happens when `finish` was skipped.

The same reasoning as the generated sprint index (§6) and the `prod-reports/` retention rule:
a hand-maintained state file goes stale, always. That is not a discipline problem, and it is
not solved by resolving to be careful.
