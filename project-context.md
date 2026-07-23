# Project Context — Say Again YouTube Plugin

Loaded automatically by every BMAD workflow (`persistent_facts`). Keep this file short:
durable facts only, one screen. Details belong in the documents it points to.

## Process

- Process law: `docs/DEV_RULES.md`. Documentation law: `docs/DOC_RULES.md`.
- Trunk: **`main`**. Branch namespaces: `story/<story_key>`, `spike/<slug>`,
  `docs/<slug>`, `chore/<slug>` — no others.
- Worktrees are created and retired only via `node scripts/wt.mjs` (new / list / done).
- One story = one branch = one worktree = one `--no-ff` merge commit. The merge into
  `main` is what marks a story `done`.
- Status truth = the story file's own `Status:` line. `sprint-status.yaml` is an index,
  maintained on `main` only — never edited on a story branch.
- Commit / push only when Lev explicitly asks; branching is automatic.

## Where truth lives

- Requirements: `docs/mvp/urs.md`, `docs/mvp/srs.md` (MVP) · `docs/target/` (vision).
- Design decisions (DD-xx): `docs/mvp/dd.md`. Trade-offs (T-xx) and known issues:
  `docs/mvp/considerations.md`.
- Epic/story breakdown: `_bmad-output/planning-artifacts/epics.md`. FR/NFR/A/UX-DR ids
  are defined there until the phase-4 doc consolidation moves them into `srs.md`.
- Story files, retros, deferred work: `_bmad-output/implementation-artifacts/`.
- E2E coverage map: `packages/extension/e2e/COVERAGE.md`.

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
