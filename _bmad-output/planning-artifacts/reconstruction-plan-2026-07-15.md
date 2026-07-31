# Reconstruction Plan

Status: Executed — historical. **Every phase is merged to `main`, phase 5 included, and nothing here is outstanding.** Phases 0–4 and 6 landed by 2026-07-23; **phase 5 (CI quality gates) merged 2026-07-27** with the `docs/cicd-plan` branch (`docs/DELIVERY.md` §8 step 5). That branch no longer exists and the workflows it carried live on the trunk at `.github/workflows/ci.yml`. `docs/DEV_RULES.md` is the living law; `docs/DELIVERY.md`, promoted from that same branch, governs how merged work reaches users.
Date: 2026-07-15
Companion to: `docs/DEV_RULES.md` (the rules) and `docs/DOC_RULES.md` (the documentation rules).

**What this is:** a one-time migration. `docs/DEV_RULES.md` declares how work is planned, built
and merged from now on. Most of it is **not true today**. This document is the delta — the work
required to make each rule real, and enforceable, rather than aspirational.

**What this is not:** a plan for any particular epic. It contains no product scope. Once
executed, this file is history and `DEV_RULES.md` is the living law.

---

## 1. Premise

**Execution order set by Lev:** this reconstruction is applied **after the currently live
tracks have converged back into one project on one trunk**. That convergence is Phase 0 and is
Lev's own work. Every phase after it assumes a single clean checkout with nothing else in
flight.

This ordering makes the work strictly easier — none of the repairs below have to be performed
against a moving target. It also means the multi-track capability being built here is applied
to *whatever comes next*, not retrofitted onto work already running.

---

## 2. Why: the gap between the rules and today

### 2.1 The process is single-threaded by construction

`DEV_RULES.md` §4 assumes tracks can run independently. Today they cannot — not because of
discipline, but because the mechanisms break.

| # | Finding | Rule it violates | Evidence |
|---|---|---|---|
| P1 | **`_bmad/` is gitignored, so our own rules do not exist outside the main checkout.** A skill run from another worktree finds no config, no resolver, no `custom/*.toml`. The documented fallback ("read these three files yourself") also finds nothing. The branch-per-story rule silently stops applying — it does not fail, it no-ops. | §1.3, §12 | `.gitignore`: `/_bmad`, `/.claude` |
| P2 | **`sprint-status.yaml` is a tracked, per-branch file that every skill treats as a singleton.** Two concurrent stories read-modify-write it on two branches, then collide at merge. | §4.2, §6 | `{implementation_artifacts}` resolves against a per-worktree `{project-root}` |
| P3 | **The branch-per-story overrides cannot run in a worktree.** All three hardcode `git checkout mvp-code-qa && git checkout -b story/<key>`. Git refuses to check out a branch already checked out elsewhere, and the trunk always is. | §3, §4 | `_bmad/custom/bmad-{create-story,dev-story,code-review}.toml` |
| P4 | **Only one skill guards against status regression.** `quick-dev` has a monotonic rule; `create-story`, `dev-story` and `code-review` do unguarded read-modify-write plus an unconditional "set `last_updated` to today". | §6 | the duplicate `last_updated` key (lines 38 and 43) is the residue |
| P5 | **Review defaults to diffing against `main`, which is not the trunk.** `main` is 86 commits behind `mvp-code-qa`, zero divergence. A fallback review would diff a story branch against `main` and pull in the whole MVP. | §3, §9 | `git rev-list --left-right --count main...mvp-code-qa` = `0 86` |
| P6 | **Story selection is "first match top-to-bottom".** `create-story` takes the first `backlog`; `dev-story` the first `ready-for-dev`. Neither can be aimed at a specific story. Only `code-review` acknowledges concurrency — and resolves it by asking the user. | §4 | skill step definitions |
| P7 | **CI does not run on the branches where work happens.** Triggers are `push` to two named branches and `pull_request` to `main`. Every other branch gets zero signal. | §10 | `.github/workflows/ci.yml` |
| P8 | **Two worktree conventions**, one of them inside the repo's own gitignored `.claude/worktrees/`; merged worktrees still checked out. | §3 | `git worktree list` |
| P9 | **Nothing is pruned.** All 16 merged `story/*` branches still exist (13 on origin); 3 are local-only. | §3 | `git branch --merged` |

**The deeper point:** branch-per-story has 16/16 compliance — and every story's
`baseline_commit` is the previous story's merge commit. The mechanism was used for isolation
and reviewability, never for concurrency. There is no evidence it survives two writers,
because it has never had two.

### 2.2 The documentation no longer holds the truth

`DEV_RULES.md` §7.2 requires that a change fix the document it invalidates, in the same branch.
That rule has never been in force, and the drift is now measurable.

| # | Finding | Rule it violates | Evidence |
|---|---|---|---|
| D1 | **The current-truth document is the least readable artifact in the repo.** `considerations.md` is 113 lines but ~32k tokens — single table cells run past 1500 words. Reading one trade-off costs the whole file. It is bilingual and holds four unrelated artifact types: trade-offs, known bugs, a test plan, and scope. | §1.5, §1.1 | read exceeded a 25k-token cap in one pass |
| D2 | **`dd.md` is the nominal design source of truth and is silently superseded in ~8 places.** §5.5/DD-05 still specify `SUPABASE_JWT_SECRET` (HS256); the code uses JWKS — recorded only as `T-38`. Same for T-25/§4.5, T-26/§4.1, T-30/§5.4, T-45/§5.2. `dd.md` gives no signal it has been overridden. | §7.2, §7.3 | `dd.md` vs `considerations.md` |
| D3 | **`docs/` cites IDs that only `_bmad-output/` defines.** `NFR13/15/16` (11 citations) and `A-08/11/17` are cited from `considerations.md` and `dd.md` but defined **only** in `epics.md`. `srs.md` §5 carries the same NFRs **unnumbered**. `DOC_RULES.md` never mentions `_bmad-output/`. | §1.1, §2 | ID cross-reference scan |
| D4 | **Each requirement is expressed four times across three ID namespaces**: SRS prose + SRS `AC-xx` + epics `FR-xx` + story-local `AC n`. No FR↔AC matrix exists; the only map is FR→Epic, written in Russian while its inputs are English. | §1.1, §2 | `epics.md` "FR Coverage Map" |
| D5 | **`AC-13` and `AC 13` are different requirements, distinguished only by a hyphen.** Already recorded as a real defect. | §5 | `deferred-work.md`: "Test AC-4 label collision across stories" |
| D6 | **`sprint-status.yaml` carries ~39 hand-written narrative comments**, some 900+ words. Line 44 is the **sole written home** of the pre-release scope decision. Duplicate `last_updated` key; `epic-3`/`epic-4` stuck at `in-progress` while every child and both retros are `done`. | §6 | file inspection |
| D7 | **`README.md` describes a product two stages old** — "Prototype 1", `npm install` (repo is a pnpm workspace), "State is in-memory: closing or refreshing the tab resets all saved phrases". It is the front door. | §1.5 | git date 2026-06-07 |
| D8 | **There is no index.** No `docs/README.md`, no per-package README. `CLAUDE.md` — the one file every agent reads — has **zero** pointers to `brs.md`, `urs.md`, `srs.md`, `dd.md`, `DOC_RULES.md` or `_bmad-output/`. Current truth is ~10 hops away with no map. | §1.5 | file scan |
| D9 | **`UX-DR1..12` is an orphan namespace** — defined in `epics.md`, cited by nothing; `UX-DR5` still describes a popup removed in Story 3.6. The 13 redesign mockups are covered by no UX-DR and are unlinked from `dd.md`/`srs.md`/`urs.md`. `MOCKUPS-MAP.md` claims 11; there are 13. | §1.1, §2 | `epics.md`, `MOCKUPS-MAP.md` |
| D10 | **Deferred work has four homes** — T-rows, known-bugs, `deferred-work.md` (~40 items, **no IDs**, bilingual), retro action items. `sprint-status.yaml` line 44 explicitly acknowledges the triple-home. | §1.1, §7 | cross-reference scan |
| D11 | **`create-story` never reads `docs/`.** Its declared inputs `{planning_artifacts}/{prd,architecture,ux}.md` **do not exist** and silently resolve to nothing. `epics.md` is the *only* channel from `docs/` into a story. `project-context.md`, named in every skill's `persistent_facts`, does not exist anywhere. | §2 | skill Paths blocks vs disk |
| D12 | **`temp/` untouched for 30–38 days** — all 12 files flag under doc-checker's own >30d rule. 4 absorbed into `dd.md`/epics, 1 superseded, 2 uncited with misleading tense or ambiguous anchors. | §8 | `docs/temp/` |
| D13 | Structure violations: `docs/target/dd.md` required by DOC_RULES, **absent**; `architecture-capturing.drawio` at **repo root**, outside the docs tree, cited as target architecture by T-24; `target/*` is `Draft` while `mvp/*` derived from it is `Approved`. | DOC_RULES | disk vs rules |

**Do not redo work that already exists.** This audit reflects `mvp-code-qa`. The unmerged
`docs/redesign-requirements` branch already carries `docs(redesign): finalize redesign
requirements into urs/srs/dd` plus **+522 uncommitted lines in `epics.md`**. Phase 0 lands it;
Phase 4 cleans up **on top of it**.

### 2.3 Gates do not cover the work

- **No lint, no formatter, no `.editorconfig`, no pre-commit hook** anywhere.
- **The 62-test Playwright suite never runs in CI** — the largest QA asset is manual-only.
- `packages/shared` has **zero tests** and passes green via `--passWithNoTests`.
- No root `build` script, yet `shared` is consumed as compiled `dist/`.
- `.claude/settings.local.json` is deny-only: no allowlist, no hooks. All enforcement depends
  on an agent choosing to comply — which §12 says is not enforcement.

---

## 3. The `_bmad` / `.claude` ignore decision — measured

Lev's stated reason for ignoring `/_bmad` and `/.claude` was to keep bulk out of git. **The
instinct was right; the aim was off by roughly a factor of forty.** Measured today:

| Path | Size | Files | What it is |
|---|---|---|---|
| `_bmad/` | **338 KB** | **24** | Config + **our own** `custom/*.toml` overrides + `scripts/` |
| `.claude/skills/` | **13 MB** | **999** | The vendored BMAD skill library (59 skills) |
| — `bmad-testarch-*` (8 skills) | ~8.8 MB | — | ~1.1 MB each, almost all `resources/knowledge/` |
| — `bmad-tea` | 964 KB | — | — |
| `.git/` (entire repo history) | 11 MB | — | for scale |
| `docs/mvp/dd/ui.png` (already committed) | **1.8 MB** | 1 | for scale |

**Decision: un-ignore `_bmad/`. Keep `.claude/skills/` ignored.**

- `_bmad/` is **338 KB in 24 text files** — about **one fifth of a single PNG this repo already
  commits**. Ignoring it saved 0.3 MB and cost the entire branch-per-story rule the moment a
  second worktree existed (P1, P3). That is a loss on both sides, not a trade-off.
  `_bmad/custom/*.toml` is **not a dependency — it is source we wrote**: the only written
  definition of this project's git workflow, currently backed up nowhere, reviewable by nobody,
  invisible to every worktree. `config.user.toml` and `custom/*.user.toml` stay ignored
  (personal settings).
- `.claude/skills/` is where the 13 MB actually is, and it is a true vendored dependency —
  reinstallable from the BMAD installer, like `node_modules`. It stays ignored. `wt new`
  creates a directory junction (`mklink /J` on Windows, symlink elsewhere) from each worktree's
  `.claude/skills` to the main checkout's copy. Zero git weight; rules and skills both bind
  everywhere. This honours the original concern exactly — aimed at the right target.
- **Separate cleanup win:** the TEA module is **~9.8 MB of the 13 MB** and has produced
  nothing — its configured `test_artifacts` folder was never created and no TEA artifact exists
  in the repo. Its bulk is duplicated knowledge (`contract-testing.md` ships six times at
  ~39 KB). Uninstalling it drops the library to ~3 MB, at which point committing it becomes a
  defensible fallback if junctions prove annoying. Not proposed now.

This is `DEV_RULES.md` §1.3 in one line: **commit what we author, ignore what we install.**

---

## 4. Phases

### Phase 0 — Converge (precondition, Lev's work)
Land every live track into one project on one trunk:
1. Commit or discard all uncommitted work on the live branches (notably the +522 `epics.md`
   lines).
2. Merge the tracks that are keeping their work; abandon the ones that are not.
3. Remove all worktrees; prune every merged branch, local and remote (P8, P9).

**Everything below starts from a single clean checkout.**

### Phase 1 — Ground clearing (~half a day, no risk)
1. Fast-forward `main` to the converged trunk; make it the origin default; retire
   `mvp-code-qa`. Fixes the wrong review diff base (P5) by removing the ambiguity, not by
   configuring around it.
2. CI triggers → every branch, every PR (P7).
3. Rewrite `README.md` for the current monorepo (D7).
4. Add the navigation map to `CLAUDE.md`: `docs/README.md`, `DEV_RULES.md`, the ID table,
   what `_bmad-output/` is (D8). Cheapest high-leverage fix for every future agent context.

### Phase 2 — Make the rules bind everywhere (the unlock)
1. **Un-ignore `_bmad/`** (338 KB); keep `*.user.toml` ignored; keep `.claude/skills/`
   ignored; commit `.claude/settings.json` (§3 above).
2. Rewrite the three overrides: trunk `main`, worktree-aware branching, never write the sprint
   index on a story branch, correct diff base (P3, P5).
3. Add `scripts/wt.mjs` — `new` / `list` / `done`, including the skill-library junction and
   lazy `pnpm install` (DEV_RULES §3, §4).
4. Create `project-context.md`; give `create-story` its real doc inputs (D11).
5. *Optional:* uninstall the unused TEA module — 13 MB → ~3 MB.

### Phase 3 — Status: derive, don't mutate
1. `scripts/sprint-index.mjs` + `--check` in CI (P2, P4, D6).
2. Story frontmatter `Status:` becomes authoritative; overrides stop hand-editing the index.
3. Add `surface:` to the story template (DEV_RULES §4.1, §5) — the field the disjoint-surface
   rule depends on.
4. Narrative comments → `_bmad-output/decision-log.md`; rescue the line-44 decision into a real
   document before it is lost.
5. Regenerate the index; the stuck epic statuses resolve by construction.

### Phase 4 — Documentation restructure
1. `docs/README.md` — the map (D8).
2. ID consolidation: FR/NFR/A definitions move **out of `epics.md`** into `srs.md`, keeping the
   existing numbering so all ~50 citations keep resolving; `epics.md` cites (D3, D4).
3. New `docs/mvp/ux.md`; absorb `MOCKUPS-MAP.md`; fix 11→13; link from `srs.md`/`dd.md`;
   retire the stale `UX-DR5` (D9).
4. Split and reformat `considerations.md`: table → one `###` per T-id; `KI-1` →
   `known-issues.md`; canary plan → `dd.md` testing section (D1).
5. **Reconcile `dd.md` with reality** — fold the T-25/26/28/30/31/32/38/45/47 corrections *into*
   `dd.md`. T-rows keep only "what we gave up / target approach" (D2). This is the backlog of
   DEV_RULES §7.2 that accrued while the rule did not exist.
6. `deferred-work.md`: add `DW-xx` IDs; archive resolved items (D10).
7. `temp/` cleanup: delete 4 absorbed + 1 superseded, fix 2 misleading, keep 5 (D12).
8. Move `architecture-capturing.drawio` into `docs/mvp/dd/`; resolve `target/dd.md` (D13).
9. Language policy sweep — artifacts English, per the existing BMAD config.
10. Update `DOC_RULES.md` **and** `.claude/skills/doc-rules/SKILL.md` (its rule 9): register
    `DEV_RULES.md`, acknowledge `_bmad-output/`, define ID ownership, add the index rule.
    Consider making the skill a pointer to `DOC_RULES.md` rather than a mandated second copy —
    rule 9 currently institutionalizes the exact duplication this plan removes.
11. Three thin per-package READMEs.

### Phase 5 — Gates that survive parallelism
1. E2E in CI (`xvfb-run`, ubuntu) — 62 tests currently never run automatically.
2. Lint + format (recommend Biome: one tool, zero-config, fast) — nothing exists today.
3. Root `build` script; fix the `shared`/`dist` footgun.
4. `packages/shared`: real tests, or drop `--passWithNoTests` so the gap is visible.
5. `doc-checker` in CI: `Updated:` fields, ID resolution, `sprint-index --check`.

### Phase 6 — Agent parallelism
1. `.claude/agents/` committed: `story-dev`, `reviewer`, `doc-keeper`, `e2e-author`.
2. Fan-out review workflow: dimensions → find → adversarially verify, per story branch.
3. `settings.json` allowlist + post-edit typecheck hook.

---

## 5. Verification

Each phase proves itself by observable behaviour, not by inspection.

- **Phase 0:** `git worktree list` shows one entry; `git branch --merged main` is short;
  nothing dirty anywhere.
- **Phase 1:** `git merge-base --is-ancestor mvp-code-qa main` exits 0. A push to an arbitrary
  branch produces a green CI run — today only two branches do.
- **Phase 2 — the decisive test:** `wt new <any-key>`, then from that new worktree run
  `python _bmad/scripts/resolve_customization.py --skill bmad-dev-story --key workflow`.
  Today it fails (no `_bmad/`). After, it prints the merged workflow block including the
  branch-per-story fact — while the trunk stays checked out in the main worktree, which is
  impossible today.
- **Phase 3:** two story branches, two different statuses, regenerate on the trunk → both
  appear, no conflict, no duplicate key. `sprint-index --check` fails when a story file changes
  without regeneration.
- **Phase 4:** grep `NFR13` → resolves inside `docs/`. Grep `A-17` → resolves *and is factually
  correct*. Read one trade-off without loading 32k tokens. Mockup count matches `ls`. Follow
  `docs/README.md` → current design truth in ≤2 hops.
- **Phase 5:** `e2e:build` green in CI. Lint fails on a deliberately malformed file. Fresh
  clone: `pnpm install && pnpm build && pnpm typecheck` passes with no manual `shared` build.
- **Phase 6 — the end-to-end proof:** two agents in two worktrees complete two stories
  concurrently and both merge to `main` with no shared-state conflict. That is
  `DEV_RULES.md` §4 working, and it is the point of the whole exercise.

---

## 6. Risks, trade-offs, non-goals

- **Un-ignoring `_bmad/`** adds 338 KB of text. Accepted without reservation: 18% of one
  already-committed PNG, and it is the only copy of rules we wrote ourselves. The 13 MB library
  stays out via junctions, so the original size concern is fully honoured.
- **Junction links on Windows** are the mechanism keeping the library out of git. If they prove
  fragile, the fallback is: uninstall TEA, commit the remaining ~3 MB. Decide only if it
  actually breaks.
- **Moving FR/NFR/A definitions out of `epics.md`** touches a 952-line file that BMAD skills
  read. Mitigated by keeping the exact numbering, so citations keep resolving; only the
  definition site moves.
- **A generated sprint index** forks the stock BMAD contract, via the supported customization
  mechanism. Revisit on the next BMAD upgrade (6.8.0, never updated since install).
- **`AC <story>.<n>`** applies to new stories only. The 23 historical story files are not
  rewritten; the collision simply stops growing.
- **Non-goals:** rewriting completed story files or retros (append-only history, correctly
  frozen); rewriting `docs/prototype/` (frozen stage); any product scope; changing the BMAD
  version.
