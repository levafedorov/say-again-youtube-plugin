# Project Context — Say Again YouTube Plugin

**Updated:** 2026-07-31

Read at the start of a track: `.claude/agents/story-dev.md` and
`.claude/agents/story-reviewer.md` both name this file as the first thing to open. Keep it
short — durable facts only, one screen. Details belong in the documents it points to.

## Process

- Three rulebooks: process law `docs/DEV_RULES.md`, documentation law `docs/DOC_RULES.md`,
  delivery law `docs/DELIVERY.md` (how merged work reaches users).
- **The default working mode is a batch** (`DEV_RULES.md` §13), and a track runs inside one:
  `main` → `batch/<slug>` (in the main worktree) → track branches cut **from the batch**, back
  into it, Lev checks a single build, and only then the batch merges into `main`. Started by
  `/batch`. The small road is `/fast-fix` (§13.11) — `main` → `fix/<slug>` → `main`, for a
  value and never for new logic; the moment logic is needed, stop and say so.
- Trunk: **`main`**. Branch namespaces: `story/<story_key>`, `fix/<slug>`, `spike/<slug>`,
  `docs/<slug>`, `chore/<slug>`, `batch/<slug>` — no others. `wt.mjs` accepts the first five;
  `batch/` is cut by hand in the main worktree and deliberately never gets a worktree of its
  own (§4.7).
- Worktrees are created and retired only via `node scripts/wt.mjs` (new / list / done).
- One story = one branch = one worktree = one `--no-ff` merge commit. The merge into
  `main` is what marks a story `done`.
- Status truth = the story file's own `Status:` line. `sprint-status.yaml` is a generated
  index, refreshed on `main` only — never edited on a track branch.
- **Committing on a branch is part of the process, not something to ask about**: `/fast-fix`
  makes the change in one commit and only then shows the diff, and `scripts/batches.mjs`
  commits by itself when a batch is opened, finished and closed. What needs Lev's explicit
  word is the **merge into `main`** — the git guard refuses it without `SAYAGAIN_MERGE_OK=1`
  written into the command itself (§13.9, §12.1).

## Where truth lives

- Requirements: `docs/mvp/urs.md` (UN-xx) and `docs/mvp/srs.md` (FR / NFR / A / AC) for the
  MVP · `docs/target/` (vision).
- Design decisions (DD-xx): `docs/mvp/dd.md`. UX requirements (UX-DR-xx): `docs/mvp/ux.md`.
- Trade-offs (T-xx): `docs/mvp/considerations.md`. Known issues (KI-xx):
  `docs/mvp/known-issues.md`. Deferred debt (DW-xx):
  `_bmad-output/implementation-artifacts/deferred-work.md`.
- Epic/story breakdown: `_bmad-output/planning-artifacts/epics.md` — it **cites** ids and
  defines none (`DEV_RULES.md` §2).
- Story files and retros: `_bmad-output/implementation-artifacts/`, which also holds the two
  batch journals — `open-batches.md` (on `main`: which batches are open) and
  `batch-journal.md` (on the batch branch: what is happening inside this one). Narrative
  history: `_bmad-output/decision-log.md`.
- E2E coverage map: `packages/extension/e2e/COVERAGE.md`.
- The full map of every document, and the ID-ownership table: `docs/README.md`.

## Product in one paragraph

Browser extension (WXT MV3, Vue 3 + Pinia) for language learners on YouTube: a rolling
subtitle strip under the player, select a phrase → replay/loop → save as a card with a
background translation. Cards persist locally (`chrome.storage.local`) and sync to the
cloud when signed in. Backend: Hono service (`packages/backend`) — the single boundary in
front of Supabase (auth + Postgres), Google Cloud Translate and Stripe. Shared Zod
contracts: `packages/shared` (consumed as built `dist/`). Free tier: 100 cards; Pro via
Stripe (Customer Portal handles billing UI).

## Working agreements with Lev

- Communication in Russian; all project artifacts in English (`CLAUDE.md` is Lev's own
  Russian-language exception).
- Feedback/findings follow the three-part plain-language format mandated in `CLAUDE.md`.
- Verify library/API behavior via MCP before writing code (`CLAUDE.md` MCP rules).
