---
baseline_commit: 7ec0baf3792e4bd4de1d9b83814812464d9f45c2
surface:
  - packages/extension/src/entrypoints/content/index.ts (surface routing)
  - packages/extension/src/entrypoints/content/DashboardApp.vue (new)
  - packages/extension/src/components/redesign/DashboardTab.vue (new)
  - packages/extension/src/components/redesign/CardsPanel.vue (filterAvailable prop)
  - packages/extension/src/lib/format-count.ts (new, + .test.ts)
  - packages/extension/src/lib/cards/use-account-actions.ts (new — extraction shared with App.vue)
  - packages/extension/src/lib/storage/ui-state.ts / ui-state-repository.ts (v5, dashboard_open)
  - packages/extension/src/stores/ui.ts (+ ui.test.ts)
  - packages/extension/src/entrypoints/content/App.vue (account-actions extraction consumer)
  - packages/extension/e2e/{pages/youtube-home.html,fixtures.ts,dashboard.spec.ts} (new page/route/spec)
---

# Story 9.2: Dashboard — Cards Deck from No-Video Pages

Status: review

## Story

As a language learner,
I want a visible way into my saved cards on YouTube pages where no video is open,
so that I can review my collection without first opening some video.

> Before this story the extension mounted UI only on `/watch` — the home feed had
> nothing. Now the content script routes its mount by surface (DD-19): the watch
> app on `/watch`, a thin DashboardApp on other `www.youtube.com` pages (home,
> search, channels, feeds; excluded: `/shorts`, `/embed`, `/live`, non-www
> subdomains). The dashboard = a right-edge accent-blue tab (compact count) + the
> SAME presentational CardsPanel minus the "this video" filter + the settings
> window in a plain fixed host. Reference: `minimal-design-dashboard.html`.

## Acceptance Criteria

**From the spec:** AC-81 (tab on no-video pages, blue in both themes, shown at 0), AC-82 (compact count, tab-only), AC-83 (panel minus filter; card click navigates; gear works playerless; own persisted open state) — `srs.md` §6; SRS §4.14; UX-DR-18; DD-19; UN-60. Epic breakdown: `epics.md` Story 9.2.

### Story-local clarifications (AC 9.2.n)

- **AC 9.2.1** — Play from the dashboard is ALWAYS the cross-video full-reload path (`navigateTo` → `watch?v=…&t=…`, T-10); with no `v` param in the current URL the adapter always takes the navigation branch.
- **AC 9.2.2** — The dashboard footer is `limit → auto` only: no transcript exists off-watch (no "No subtitles here") and no translate-derived connectivity signal exists there.
- **AC 9.2.3** — Account actions (Sign in / Go Pro / Manage subscription / Sign out + activation poll + foreground re-pull + pending-upgrade re-issue) go through the ONE shared seam `use-account-actions.ts`, consumed by both containers — flows and failure copy cannot drift.
- **AC 9.2.4** — The tab renders no number at 0 cards (icon only), per the "count only when > 0" reading of the mockup.

## Tasks / Subtasks

- [x] `format-count.ts` + boundary unit tests (999/1000/1234/9999/10000/999499/1e6…).
- [x] ui-state **v5**: `dashboard_open` + migration + store `dashboardOpen`/`setDashboardOpen`/`toggleDashboard` + extended `ui.test.ts` (independence from `cards_panel_open` asserted).
- [x] `CardsPanel.vue`: additive `filterAvailable` prop (default true) gating the filter button.
- [x] `DashboardTab.vue`: fixed right-edge tab, accent-blue literals (deliberately not tokenized), compact count, `aria-label="Open cards"`.
- [x] `use-account-actions.ts`: extraction of the account flows from App.vue (verbatim behavior); App.vue re-wired to consume it (template handler names kept).
- [x] `DashboardApp.vue`: tab + themed slide-in CardsPanel + settings in a fixed host + flash notice + hydration/watchers/session-changed listener; no player wiring.
- [x] `content/index.ts`: `surfaceFor()` routing (watch / dashboard / null), same shadow host, post-await surface recheck replaces the watch-only check.
- [x] e2e: `youtube-home.html` snapshot + home routes + `openHome` fixture + `dashboard.spec.ts` (9) + COVERAGE.md.
- [x] Verify: typecheck ✓, unit 364/364 ✓, **full e2e suite 139/139 ✓** (one flaky re-run of pre-existing player-banner timing tests — unrelated to this story, passed clean on the full re-run).

## Dev Notes

### Scope fence — what this story IS NOT

- No SPA (non-reload) cross-video navigation (T-10 stands); `navigateTo` untouched.
- No dashboard on `/shorts`, embeds, live frames, or non-www subdomains (Music/Studio).
- No transcript/capture/strip/banner/first-run surfaces on the dashboard.
- No new backend calls, no data-model or sync changes, no schema changes beyond ui-state v5.
- No compact count anywhere but the tab (the control-bar badge and panel keep full numbers).

### Design (DD-19 — recorded in dd.md)

- One content script, mount routed by surface; every navigation stays a full teardown + remount (the load-bearing per-video re-mount design).
- `dashboard_open` is its own persisted key: a deck left open on a watch page must not surprise-open over the home feed (and vice versa).
- The tab is the one deliberately non-theming surface on the page (brand entry point; mockup keeps it blue in both themes).

## Dev Agent Record

- Model: Claude (Opus 4.8), background session 2026-07-23, branch `epic-9-theme-dashboard` (stacked after Story 9.1 on the same branch per Lev's one-branch instruction).
- Verification: typecheck ✓; unit 364/364 ✓; dashboard spec 9/9 ✓; full e2e 139/139 ✓.

## Change Log

- 2026-07-23 — Story implemented on `epic-9-theme-dashboard`; Status → review.
