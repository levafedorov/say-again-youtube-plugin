---
baseline_commit: 830f1f45cc9351cbc4e8041db74c1721c8021f5c
surface:
  - packages/extension/src/lib/navigation/navigation-source.ts (new — the seam)
  - packages/extension/src/lib/adapters/youtube-navigation-source.ts (new — the YouTube listener)
  - packages/extension/src/lib/navigation/navigation-trigger.ts (new — pure arbitration core)
  - packages/extension/src/entrypoints/content/index.ts (trigger wiring, telemetry)
  - packages/extension/src/lib/config.ts (IS_DEV)
---

# Story 11.1: Navigation Trigger Seam — Native Event with Watchdog Fallback

Status: review

> First story of Epic 11. Branches off the `review/epic-11-native-navigation-trigger` tip
> (baseline above), merges back into it. Story 11.2 (e2e) depends on this one.

## Story

As a language learner,
I want the extension to notice instantly and exactly once when I switch to another video,
so that it never lags behind the page and never flickers while a page finishes loading.

> Background: the extension has always inferred navigation from WXT's `wxt:locationchange`,
> which is a `setInterval(1000)` comparison of `location.href` — not a navigation signal but a
> proxy for one. It fires on every cosmetic URL rewrite YouTube performs while hydrating a watch
> page, and up to a second late. That is the root cause the Epic 10 guards were built to absorb.
> A spike on live YouTube (2026-07-24) established that YouTube's own `yt-navigate-finish` is
> catchable from an isolated-world content script, fires exactly once per real navigation, and
> is silent on churn.

## Acceptance Criteria

**From the spec:** new FR33, AC-89, DD-22, T-61; revised UN-62, SRS §4.16, DD-11/DD-17/DD-19/DD-20.
Also holds AC-84, AC-86 unchanged (readiness and remount semantics must not move).
Epic breakdown: `epics.md` Story 11.1.

### Story-local clarifications (AC 11.1.n)

- **AC 11.1.1** — A real navigation with the native event healthy routes exactly once, sourced
  `'native'`, at `yt-navigate-finish`. The watchdog echoing the same URL afterwards is swallowed.
- **AC 11.1.2** — With no native event, a URL change observed by the poll routes as `'fallback'`
  after `NATIVE_NAV_GRACE_MS`. A native event arriving inside the grace cancels the pending
  watchdog — including when it carries a *different* URL (newest navigation wins; a stale
  watchdog must never route a page already left).
- **AC 11.1.3** — Routing guards and remount semantics are preserved verbatim: dashboard→dashboard
  no-op, same-`?v=` no-op, different-`?v=` full remount. The guards are retained specifically
  because they are what keeps the watchdog path churn-safe.
- **AC 11.1.4** — Dev builds `console.debug` the source of every routed navigation. Production
  emits one `console.warn` per document, and only when a watchdog-routed navigation passes the
  guards, changes what is mounted, and a surface was already mounted (churn must stay silent,
  and cold-load churn must not be mistaken for a missed navigation — see Dev Notes).
- **AC 11.1.5** — The native listener is isolated-world, capture-phase, on `window`, and never
  reads `event.detail` (Firefox Xray + unowned-internal reasons). Firefox parity is preserved:
  no main-world dependency, and the MV2 build compiles.
- **AC 11.1.6** — The event's live behavior is re-verified on real YouTube (Playwright) and the
  measurements recorded in the Change Log below.

## Tasks / Subtasks

- [x] `lib/navigation/navigation-source.ts` — `NavigationSource` seam (subscribe → unsubscribe).
- [x] `lib/adapters/youtube-navigation-source.ts` — `YouTubeNativeNavigationSource`; the only
      file that names the event.
- [x] `lib/navigation/navigation-trigger.ts` — `createNavigationTrigger`: native wins and cancels
      pending, poll dedups against the last emission, otherwise arms a `NATIVE_NAV_GRACE_MS`
      watchdog; `dispose()` for teardown.
- [x] `entrypoints/content/index.ts` — handler body extracted to `onNavigate(url, source)`
      (guards verbatim), trigger wired to both feeds, unsubscribe + dispose on `ctx.onInvalidated`,
      once-per-document watchdog warning, initial mount left unconditional.
- [x] `lib/config.ts` — `IS_DEV` (single-accessor rule).
- [x] `lib/navigation/navigation-trigger.test.ts` — 9 fake-timer cases.
- [x] Docs: new DD-22 + T-61 + FR33 + AC-89; revised DD-11 (second canary), DD-17, DD-19, DD-20,
      DD-21 (stale `document_start` claim), T-60, SRS §4.16, UN-62; DW-58 (deferred canary).

## Dev Notes

### Why the grace period exists (measured, not guessed)

Live on youtube.com 2026-07-24, across search→watch, watch→watch, and the back button: YouTube
changes the URL **0.3–1.1 s before** it fires `yt-navigate-finish`. So the poll routinely sees a
navigation FIRST, and without a grace every healthy navigation would route twice. 2 s ≈ twice the
observed worst case; degraded ceiling is poll (≤1 s) + grace ≈ 3 s. Tuning it too short degrades
to the pre-story behavior (one extra teardown+remount, absorbed by `mountSeq`), never to breakage.

### Why the watchdog warning also requires something to be mounted

Found in self-review: on a cold load the initial mount is `await`ing the readiness gate, so
`mountedSurface` is still `null` and `activeUi` still `undefined` when YouTube's hydration churn
arrives. Both no-remount guards test `activeUi`, so churn falls straight through them — and would
have raised the "YouTube did not announce this navigation" warning on a perfectly healthy page.
Requiring `mountedSurface !== null` scopes the warning to the situation it is actually about: a
navigation *between* pages that the native event did not announce. The cost is a missed warning if
the very first navigation of a document is also the one that fails — acceptable, since the warning
is a diagnostic hint, not a control path.

### Scope fence — what this story IS NOT

- NOT changing `whenYouTubeSettled` or the settle latch. The native event means "YouTube settled
  the page", NOT "the new player DOM is usable" — the readiness gate stays exactly where it is.
  (With the native trigger the mount happens no earlier than it does today, so the latch
  interaction is unchanged; per-video latch invalidation, if ever wanted, is separate work.)
- NOT adding a `document_start` entrypoint. On a cold load the event fires before a
  `document_idle` script can subscribe — irrelevant, because the initial mount has never been
  event-driven and stays unconditional.
- NOT removing `wxt:locationchange`. It is the watchdog, permanently armed. No build flag and no
  runtime switch: a flag cannot help someone already running a shipped build, and the project
  deliberately ships no production escape hatches.
- NO e2e work — that is Story 11.2. NO canary test — deferred as DW-58 (Lev's call).
- NO backend, storage, schema, or manifest change.

## File List

- `packages/extension/src/lib/navigation/navigation-source.ts` — new seam
- `packages/extension/src/lib/navigation/navigation-trigger.ts` — new pure core
- `packages/extension/src/lib/navigation/navigation-trigger.test.ts` — new unit suite
- `packages/extension/src/lib/adapters/youtube-navigation-source.ts` — new YouTube source
- `packages/extension/src/entrypoints/content/index.ts` — trigger wiring + telemetry
- `packages/extension/src/lib/config.ts` — `IS_DEV`
- `docs/mvp/dd.md`, `docs/mvp/considerations.md`, `docs/mvp/srs.md`, `docs/mvp/urs.md`,
  `_bmad-output/planning-artifacts/epics.md`,
  `_bmad-output/implementation-artifacts/deferred-work.md`

## Dev Agent Record

- Model: Claude (Fable 5), background session 2026-07-24, branch
  `story/11-1-native-navigation-trigger` (off the Epic 11 review branch tip).

## Change Log

- 2026-07-24 — **Live measurement (AC 11.1.6), Playwright against real youtube.com, extension not
  loaded.** Sequence per real navigation: `yt-navigate-start` → URL changes → `yt-navigate-finish`
  → `yt-page-data-updated`, caught by a plain capture-phase `window` listener. search→watch: URL
  at +86 ms after start, finish at +1049 ms after the URL change. watch→watch (recommendation):
  URL at +186 ms, finish at +696 ms after the URL change. Back button: URL changes first (the
  browser owns it), finish ~280 ms later. Exactly one `yt-navigate-finish` per navigation in all
  three; none observed for anything else. `#movie_player` and `readyState === 'complete'` were
  already true at finish on the SPA transitions — the readiness gate still stays, since that is
  not guaranteed on a slow load.
- 2026-07-24 — Implemented; typecheck clean, unit 411 green (402 + 9 new). Status → review.
