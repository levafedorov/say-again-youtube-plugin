---
baseline_commit: 7ec0baf3792e4bd4de1d9b83814812464d9f45c2
surface:
  - packages/extension/src/lib/theme/theme-tokens.css (new)
  - packages/extension/src/lib/theme/use-youtube-theme.ts (new, + .test.ts)
  - packages/extension/src/components/redesign/CardsPanel.vue (styles only)
  - packages/extension/src/components/redesign/SettingsWindow.vue (styles only)
  - packages/extension/src/entrypoints/content/App.vue (theme binding + css import)
  - packages/extension/e2e/theme.spec.ts (new)
---

# Story 9.1: Theme Follows YouTube

Status: review

## Story

As a language learner,
I want the extension's page-level surfaces to match the light/dark theme I use on YouTube,
so that the plugin looks native instead of clashing with the page.

> Before this story every surface was hardcoded dark with per-component palette
> copies. Now one shared token block (`--sa-*`, DD-18) drives the page-level
> surfaces, and a composable observes YouTube's own `html[dark]` mark — the theme
> strictly follows YouTube, live, with no toggle and no stored preference
> (Lev's decision, 2026-07-23).

## Acceptance Criteria

**From the spec:** AC-79 (page-level surfaces follow `html[dark]` live, no setting), AC-80 (over-video surfaces + auth/upgrade tabs stay dark) — `srs.md` §6; SRS §4.15; UX-DR-17; DD-18. Epic breakdown: `epics.md` Story 9.1.

### Story-local clarifications (AC 9.1.n)

- **AC 9.1.1** — `isDark` is read synchronously at setup, so the first paint is already in the right theme (no light→dark flash).
- **AC 9.1.2** — The bound `data-sa-theme` is always an explicit `'dark' | 'light'`, never absent; the tokens' `:host` block keeps un-bound surfaces (over-video, previews) dark.
- **AC 9.1.3** — The watch-page settings window binds a hard `"dark"` (it sits over the player); only the dashboard (Story 9.2) binds it to the live theme.
- **AC 9.1.4** — State colors stay theme-invariant (UX-DR-11) except the amber text tint (`--sa-amber-text`), darkened in light for contrast.

## Tasks / Subtasks

- [x] `src/lib/theme/use-youtube-theme.ts` + unit tests (5): sync initial read, `attributeFilter: ['dark']` observer, live flip both ways, disconnect on scope dispose.
- [x] `src/lib/theme/theme-tokens.css`: single `--sa-*` definition site — `:host` + `[data-sa-theme]` dark defaults, `[data-sa-theme='light']` overrides (mockup values + derived greys).
- [x] `CardsPanel.vue`: local palette block deleted; every color literal → token (styles only, no template/script change).
- [x] `SettingsWindow.vue`: raw-hex style block → tokens (styles only).
- [x] `content/App.vue`: token css import; `useYouTubeTheme()`; `:data-sa-theme` on the cards-panel slide wrapper; hard `data-sa-theme="dark"` on the teleported settings window.
- [x] `e2e/theme.spec.ts` (4): light default, dark before open, live flip with the panel open (both ways), settings-over-player stays dark.
- [x] COVERAGE.md section.

## Dev Notes

### Scope fence — what this story IS NOT

- No theming of over-video surfaces: SubtitleReel, CapturePopup, ControlBarPill, InPlayerDeck, PlayerBanner, FirstCaptureHint, PlayerCardsControl, FirstRunLanguageWindow keep their local styles untouched (their duplicated `--accent` literals included — consolidation is optional cleanup, not this story).
- No theming of the auth/upgrade tab pages (stay dark — Lev's decision).
- No user-facing theme setting, no storage field, no schema change.
- No dashboard surfaces (Story 9.2).

### Design (DD-18)

- Tokens are plain CSS (not a CSS module — attribute selectors must survive verbatim), imported once from the content entry; WXT injects them into the `say-again-ui` shadow root and `use-caption-layer-host.ts` copies the same CSS into every teleported host — one definition site, all roots.
- Per-root attribute binding (not an ancestor selector): ancestor selectors can't cross shadow/teleport boundaries; the copied stylesheet + a `data-sa-theme` on each themed surface's own root can.
- Light values beyond the mockups' five (`#fff/#e5e5e5/#f2f2f2/#0f0f0f/#606060`): derived, pending Lev's live visual review — the one open visual item.

## File List

- `packages/extension/src/lib/theme/theme-tokens.css` — new
- `packages/extension/src/lib/theme/use-youtube-theme.ts` (+ `.test.ts`) — new
- `packages/extension/src/components/redesign/CardsPanel.vue` — tokenized styles
- `packages/extension/src/components/redesign/SettingsWindow.vue` — tokenized styles
- `packages/extension/src/entrypoints/content/App.vue` — theme wiring
- `packages/extension/e2e/theme.spec.ts` — new

## Dev Agent Record

- Model: Claude (Opus 4.8), background session 2026-07-23, branch `epic-9-theme-dashboard` (Lev's instruction: one worktree branch off main for the whole Epic 9 pass).
- Renumbered 8.x → 9.x mid-flight: the parallel subtitle-polish track claimed Epic 8 / AC-75…78 / DD-17 / UX-DR-14…16 first.

## Change Log

- 2026-07-23 — Implemented on `epic-9-theme-dashboard`; Status → review.
