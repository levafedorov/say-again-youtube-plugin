---
baseline_commit: d2d9ac9542b76a4145ea0e03a1c03451a4de1bd5
surface:
  - packages/extension/src/lib/youtube/youtube-settled.ts (new, + .test.ts)
  - packages/extension/src/lib/adapters/youtube-player-adapter.ts (add isMastheadRendered)
  - packages/extension/src/entrypoints/content/index.ts (mount gate + dashboard no-blink)
  - packages/extension/src/entrypoints/content/App.vue (degraded settle grace + self-heal only)
  - packages/extension/e2e/pages/youtube-watch-delayed.html (new)
  - packages/extension/e2e/settle.spec.ts (new)
  - packages/extension/e2e/COVERAGE.md (row)
---

# Story 10.1: YouTube-Settled Mount Boundary

Status: review

## Story

As a language learner,
I want the extension's on-screen parts to appear only after YouTube's page has loaded and settled,
so that the plugin feels like part of the page instead of flashing in early and then jumping or disappearing.

> Today the content script mounts its shadow UI immediately at `document_idle` and
> again on every `wxt:locationchange`, with no wait for YouTube. Player-anchored
> surfaces already self-gate (`use-caption-layer-host`, `use-control-bar-host`, the
> strip's `active` computed), but the mount itself does not — so surfaces can paint
> before the page settles, the "Subtitles not detected." notice can stick from a
> one-shot check that never resets, and the dashboard tab blinks on every no-video
> navigation. This story adds one readiness boundary at the mount point (DD-20).

## Acceptance Criteria

**From the spec:** AC-84 (no surface before the per-surface settle signal / readyState / 5 s ceiling; always ≤ 5 s), AC-85 ("Subtitles not detected." only after a settle grace, self-clears), AC-86 (dashboard tab stays mounted across no-video navs; watch keeps full remount) — `srs.md` §6; SRS §4.16; FR31; DD-20; UX-DR-19; T-60. Epic breakdown: `epics.md` Story 10.1.

### Story-local clarifications (AC 10.1.n)

- **AC 10.1.1** — The gate lives in `mountUi` (`entrypoints/content/index.ts`), not in any app template — one boundary, every surface inherits it (the alternative `v-if="settled"` per app is rejected as a policy leak). The existing `mountSeq` supersession guard is extended with one early bail right after the settle `await`.
- **AC 10.1.2** — `whenYouTubeSettled(surface, adapter)` resolves on the first of: signal (watch → `getPlayerRoot()`; dashboard → `isMastheadRendered()`), the per-surface in-memory latch, `document.readyState === 'complete'`, or `SETTLE_TIMEOUT_MS = 5000`. Poll `SETTLE_POLL_MS = 100`. Signal is checked synchronously before any timer is scheduled.
- **AC 10.1.3** — The settle latch is a module-level `Set<Surface>` (DD-17 latch lineage: survives Vue remounts within one document, gone on full reload). **Per surface, not per document** — so the home→first-watch transition still waits for the player. Expose `resetSettleLatchForTests()`.
- **AC 10.1.4** — `isMastheadRendered()` is true only when `ytd-masthead`/`#masthead-container` exists **and** has child elements (a hydrated masthead, not a bare stub). It lives on the concrete `YouTubePlayerAdapter`, not the platform-agnostic `VideoPlayerAdapter` interface.
- **AC 10.1.5** — `App.vue` degraded fix: replace the instant one-shot in `onMounted` with a `DEGRADED_SETTLE_MS = 4000` grace timer (re-check player at fire) plus a 400 ms self-heal poll that clears `degraded` when a player appears; both timers cleared in `onUnmounted`.
- **AC 10.1.6** — Dashboard no-blink: the `wxt:locationchange` handler tracks the current surface and, when both previous and next are `dashboard`, leaves the mounted app in place (no `removeUi()`/remount). Watch→watch and any surface change keep the full teardown+remount.

## Tasks / Subtasks

- [x] `src/lib/youtube/youtube-settled.ts` — `whenYouTubeSettled` + injectable `createSettleGate({ signal, isComplete, pollMs, timeoutMs })`; per-surface latch `Set`; `resetSettleLatchForTests()`.
- [x] `youtube-settled.test.ts` (vitest, fake timers, 8): sync-signal (no timer), sync page-complete, late-signal poll, `timeout`, signal-beats-complete, latch reuse same surface, latch NOT shared across surfaces, dashboard-on-masthead.
- [x] `youtube-player-adapter.ts` — `MASTHEAD_SELECTORS` consts + `isMastheadRendered()`.
- [x] `entrypoints/content/index.ts` — module-level `adapter`; `await whenYouTubeSettled(surface, adapter)` in `mountUi` + early `seq !== mountSeq` bail; current-surface tracking + dashboard→dashboard skip in the locationchange handler.
- [x] `entrypoints/content/App.vue` — degraded settle grace + self-heal poll + `onUnmounted` cleanup (degraded block only; nothing else in App.vue).
- [x] `e2e/pages/youtube-watch-delayed.html` — no `#movie_player`, plus a withheld subresource so `readyState` stays `interactive`.
- [x] `e2e/settle.spec.ts` — no-early-paint (quiet window + inject player), hard-timeout fallback + degraded self-heal. (Dashboard no-blink is MANUAL — WXT patches history in the isolated world, so Playwright can't drive in-page SPA nav; noted in COVERAGE.md.)
- [x] `smoke.spec.ts` — degraded-banner assertion timeout bumped to 10 s (now behind the ~4 s grace).
- [x] `e2e/COVERAGE.md` — row + section for `settle.spec.ts`; manual no-blink note.

## Dev Notes

### Scope fence — what this story IS NOT

- NOT the ad-quiescence work (Story 10.2 — `isAdPlaying` guards, ad-scoped selectable CSS). Readiness is DOM-presence, not ad-state; the player root exists during a pre-roll and settle intentionally passes.
- NOT a change to the player-anchored hosts (`use-caption-layer-host`, `use-control-bar-host`, strip `active`) — they already self-gate and stay untouched.
- NOT a change to the watch-page per-video full remount (the load-bearing store reset, DD-19) — only dashboard→dashboard is made persistent.
- NOT a loading skeleton/spinner — the fix is to withhold the mount, not to show a placeholder.
- NO backend, storage, schema, or manifest/permission change.

### Design (DD-20)

- Single boundary: the settle `await` is one more step before `createShadowRootUi`; the existing post-await guard (`seq !== mountSeq || ctx.isInvalid || surfaceFor(...) !== surface`) already covers supersession/invalidation, plus one early `if (seq !== mountSeq) return` after the settle await so a nav storm doesn't build a needless shadow host.
- Why safe to delay the watch mount: the MAIN-world timedtext sniffer (`document_start`) keeps buffering during the wait, and `App.vue` `onMounted` replays the buffered transcript — nothing to capture before the player exists, so no capability is delayed.
- e2e limitation: existing `pages/*.html` render YouTube's DOM synchronously, so they settle instantly (signal or `page-complete`). The new delayed fixture withholds a subresource to keep `readyState = 'interactive'` and omits `#movie_player`, making "before settle" observable.

## File List

- `packages/extension/src/lib/youtube/youtube-settled.ts` (+ `.test.ts`) — new
- `packages/extension/src/lib/adapters/youtube-player-adapter.ts` — `isMastheadRendered()`
- `packages/extension/src/entrypoints/content/index.ts` — mount gate + dashboard no-blink
- `packages/extension/src/entrypoints/content/App.vue` — degraded settle grace + self-heal
- `packages/extension/e2e/pages/youtube-watch-delayed.html` — new
- `packages/extension/e2e/settle.spec.ts` — new
- `packages/extension/e2e/COVERAGE.md` — row

## Dev Agent Record

- Model: Claude (Fable 5), background session 2026-07-24, branch `story/10-1-flicker-free-mount-readiness-gate` (wt.mjs worktree off main).

## Change Log

- 2026-07-24 — Story drafted (planning docs pass, Epic 10).
- 2026-07-24 — Implemented on `story/10-1-flicker-free-mount-readiness-gate`; unit (8) + full e2e (157) green; typecheck clean. Status → review. Dashboard no-blink verified path is manual (documented WXT SPA-nav limitation).
