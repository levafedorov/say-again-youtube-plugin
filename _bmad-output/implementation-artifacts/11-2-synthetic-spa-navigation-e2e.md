---
baseline_commit: d66a58d
surface:
  - packages/extension/e2e/helpers.ts (simulateYtNavigate / simulateUrlChangeOnly + timings)
  - packages/extension/e2e/spa-navigation.spec.ts (new)
  - packages/extension/e2e/deck-replay.spec.ts (false-green wait fixed)
  - packages/extension/e2e/navigation.spec.ts (stale header comment)
  - packages/extension/e2e/COVERAGE.md (Story 11.2 block; AC-86 out of "not automatable")
---

# Story 11.2: Synthetic SPA Navigation in E2E; Coverage Truth Restored

Status: review

> Second story of Epic 11, depends on 11.1 (the listener must exist for a synthetic
> event to do anything). Branches off the 11.1 tip, merges into
> `review/epic-11-native-navigation-trigger`.

## Story

As the team,
we want automated tests to drive real in-page navigation,
so that the no-blink and no-remount promises are proven by CI instead of by hand.

> Background: every "navigation" test in the suite was a full page load standing in for
> an SPA navigation, because the harness recorded in-page navigation as undrivable. That
> record was wrong on its stated reason (it blamed a WXT history patch; WXT actually
> polls the URL) and is obsolete on its substance: once routing keys on YouTube's own
> event (Story 11.1), a test can reproduce a navigation exactly — change the URL, then
> announce it the way YouTube does.

## Acceptance Criteria

**From the spec:** AC-89, AC-86, DD-22, FR33, T-61. Epic breakdown: `epics.md` Story 11.2.

### Story-local clarifications (AC 11.2.n)

- **AC 11.2.1** — `simulateYtNavigate(page, url)` drives a real in-page navigation:
  `history.pushState` plus a `yt-navigate-finish` `CustomEvent` (`bubbles`, `composed`)
  dispatched from the page's MAIN world, received by the isolated-world listener.
  `simulateUrlChangeOnly(page, url)` omits the event.
- **AC 11.2.2** — New `spa-navigation.spec.ts` covers, all without a page load: a
  different-video navigation rebuilds the app (new shadow host); a same-video
  re-announcement rebuilds nothing (same host); dashboard→dashboard keeps the right-edge
  tab mounted (**AC-86** — moved out of COVERAGE.md's "not automatable" list);
  dashboard→watch swaps the surface; and the **fallback drill** — a URL change with no
  event still remounts, through the watchdog.
- **AC 11.2.3** — `deck-replay.spec.ts`'s same-video churn test waited 600 ms, shorter
  than the 1 s URL poll, so it asserted "nothing rebuilt" before anything could have
  noticed the churn. It now waits past poll + grace (`WATCHDOG_ELAPSED_MS`).
- **AC 11.2.4** — The obsolete claims in `navigation.spec.ts`'s header and COVERAGE.md's
  "not automatable" list are corrected, and the new spec + helpers are registered in
  COVERAGE.md. The canary that would prove YouTube still *sends* the event is recorded
  there as out of scope (DW-58) rather than silently missing.

## Tasks / Subtasks

- [x] `e2e/helpers.ts` — `simulateYtNavigate`, `simulateUrlChangeOnly`,
      `WATCHDOG_ROUTE_TIMEOUT_MS` (8 s ceiling), `WATCHDOG_ELAPSED_MS` (3.8 s fixed wait).
- [x] `e2e/spa-navigation.spec.ts` — 5 tests (native remount, same-video no-op,
      dashboard no-blink, surface swap, fallback drill), each proving no page load via a
      `window` marker and detecting rebuilds by shadow-host DOM identity.
- [x] `e2e/deck-replay.spec.ts` — false-green wait fixed; churn comment corrected.
- [x] `e2e/navigation.spec.ts` — header rewritten (it covers FULL page loads; the SPA
      case now lives in its own spec).
- [x] `e2e/COVERAGE.md` — helper rows, Story 11.2 block, AC-86 removed from "not
      automatable" with a note on why, DW-58 recorded there instead.

## Dev Notes

### Why dispatch on `document` rather than `ytd-app`

Real YouTube dispatches on `<ytd-app>` with `bubbles` + `composed`. The fixtures are
hand-written snapshots with no `ytd-app` at all, and adding one would be inventing
markup the tests do not otherwise use. Dispatching on `document` reaches the same
capture-phase `window` listener over the same propagation path, so it exercises exactly
the code under test — this simulates YouTube's ROUTER, not its rendering.

### Scope fence — what this story IS NOT

- NOT changing any production code — Story 11.1 owns that; this story is tests + docs.
- NOT adding fixtures. The existing snapshots are reused; an SPA navigation changes the
  URL, not the page's DOM.
- NOT a canary. These tests prove our handling of the event, never that YouTube still
  fires it — that is DW-58 (deferred by Lev), recorded in COVERAGE.md.
- NOT touching the existing full-page-load navigation tests, which remain valid for the
  cross-video deck jump (DD-17).

## File List

- `packages/extension/e2e/helpers.ts` — navigation helpers + timing constants
- `packages/extension/e2e/spa-navigation.spec.ts` — new spec
- `packages/extension/e2e/deck-replay.spec.ts` — wait fixed, comment corrected
- `packages/extension/e2e/navigation.spec.ts` — header corrected
- `packages/extension/e2e/COVERAGE.md` — Story 11.2 block, helper rows, AC-86 moved

## Dev Agent Record

- Model: Claude (Fable 5), background session 2026-07-24, branch
  `story/11-2-synthetic-spa-navigation-e2e` (off the 11.1 tip).

## Change Log

- 2026-07-24 — Implemented; full e2e suite green at 164 (was 159), including all 5 new
  SPA tests. **The run times are themselves evidence the two paths are distinct and both
  live:** the announced different-video navigation completed in **1.7 s** (routed the
  instant the event landed), while the fallback drill — same assertion, event withheld —
  took **4.5 s**, i.e. it had to sit through the 1 s poll and the 2 s grace before the
  watchdog routed it. A native path that silently wasn't running would make the first
  test take as long as the second; a watchdog that wasn't running would make the second
  fail outright. Status → review.
