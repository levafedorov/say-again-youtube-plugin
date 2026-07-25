---
baseline_commit: 06fcf86
surface:
  - packages/extension/src/lib/adapters/youtube-player-adapter.ts (in-page navigateTo)
  - packages/extension/src/lib/adapters/youtube-player-adapter.test.ts (endpoint shape)
---

# Story 11.3: Cross-Video Deck Replay Navigates In-Page

Status: review

> Follow-up inside Epic 11, opened by Lev's review of the epic: deck navigation still
> refreshed the page. Branches off the `review/epic-11-native-navigation-trigger` tip.

## Story

As a language learner,
I want playing a card for another video to take me straight there,
so that jumping to a saved moment feels like moving inside YouTube instead of restarting
the page.

> Lev, reviewing Epic 11: "я не вижу чтоб навигация через колоду триггерила нативную спа
> навигацию. Вижу всё тот же рефреш." Correct, and by design at the time — Epic 11 changed
> how the extension NOTICES a navigation, not how it TRIGGERS one; T-10 recorded the deck
> jump as unavoidably a reload. Re-testing that premise is what this story is.

## Acceptance Criteria

**From the spec:** new FR34, AC-90, DD-23; T-10 resolved for the watch page. Holds AC-77
and AC-83 unchanged. Epic breakdown: `epics.md` Story 11.3.

### Story-local clarifications (AC 11.3.n)

- **AC 11.3.1** — From a watch page, a cross-video deck jump navigates **in-page**: the
  document is not reloaded, and the destination's card reopens at its moment as before.
- **AC 11.3.2** — The request is a `yt-navigate` CustomEvent carrying a watch navigation
  endpoint, dispatched on `ytd-app`. Acceptance is verified synchronously (the router's
  handler is synchronous, so the URL has already changed if it landed); a router that
  does not accept it falls straight back to `window.location.href`.
- **AC 11.3.3** — From a page with **no player** (the dashboard deck), the full page load
  is kept deliberately: an in-page navigation carries no timestamp, and there is no replay
  opener there to apply one.
- **AC 11.3.4** — Nothing downstream is special-cased. Because the navigation is YouTube's
  own, it fires YouTube's own event and is routed by the DD-22 trigger like any other.

## Tasks / Subtasks

- [x] `youtube-player-adapter.ts` — `navigateTo` asks YouTube's router to navigate when a
      player is present; `requestInPageNavigation` + exported `watchNavigationEndpoint`.
- [x] `youtube-player-adapter.test.ts` — endpoint shape pinned (a wrong shape is a silent
      no-op navigation), including that it does NOT claim a start time.
- [x] Docs: DD-23; T-10 resolved-for-watch with the reason the old conclusion was wrong;
      FR34 + AC-90; epics.md Story 11.3.

## Dev Notes

### What made T-10 wrong

T-10 said a content script cannot navigate YouTube "behind the isTrusted gate". The
evidence behind it (`docs/temp/cross-video-navigation.md`) tested synthetic `popstate`
and `pushState` — and those genuinely do nothing, because **YouTube's router does not
listen to history at all**. It listens for a `yt-navigate` event carrying a navigation
endpoint. Verified live 2026-07-25 from an extension's isolated world: URL, player and
page all change, the document is never reloaded, and YouTube fires its own
`yt-navigate-start`/`finish`. There is no trusted-event requirement on this path.

### The seek that was built and rejected

An earlier cut of this story ALSO applied the timestamp itself (YouTube ignores
`startTimeSeconds` on an in-page navigation — it writes `&t=` and starts at 0 anyway),
with a bounded, self-verifying "seek until it holds" module. It was removed. Two reasons,
both from live traces:

1. It is unnecessary on the watch page. The DD-17 replay opener already places playback
   on the saved moment after the ads, and has since Story 8.2 — verified in this story's
   live run (`cardReplicaOpen: true`, playback holding at the card's second).
2. It is actively dangerous when it guesses wrong. A seek cannot reliably tell the
   destination's media from the transitional media around it; aimed near the end of a
   short video it runs the video out and autoplay carries the user to a different video
   entirely. Observed live before the code was removed.

The honest sequence is worth keeping: the first live trace looked like "an ad wiped our
seek", and a whole retry mechanism was built for that reading. It was a misreading — the
`duration` in the trace belonged to the PREVIOUS video, and the test card's timestamp was
one second short of the destination's end. Bad test data, not an ad bug.

### Scope fence — what this story IS NOT

- NOT changing the dashboard deck (it keeps the reload, deliberately — AC 11.3.3).
- NOT changing DD-17's replay handoff, the readiness gate, or the DD-22 trigger.
- NOT removing the storage-based replay record: it is still what survives the reload on
  the paths that still reload, and it is harmless on the in-page path.
- NO new e2e: the fixtures have no `ytd-app` and no YouTube router, so the in-page branch
  cannot be exercised there. The existing cross-video deck tests keep covering the
  fallback branch (no `ytd-app` present → reload), which is what they already asserted.

## File List

- `packages/extension/src/lib/adapters/youtube-player-adapter.ts` — in-page `navigateTo`
- `packages/extension/src/lib/adapters/youtube-player-adapter.test.ts` — endpoint shape
- `docs/mvp/dd.md`, `docs/mvp/considerations.md`, `docs/mvp/srs.md`,
  `_bmad-output/planning-artifacts/epics.md`

## Dev Agent Record

- Model: Claude (Fable 5), background session 2026-07-25, branch
  `story/11-3-native-deck-navigation` (off the Epic 11 review branch tip).

## Change Log

- 2026-07-25 — **Live verification, real extension on real youtube.com** (Playwright,
  loaded dev build). Watch page → deck → Play on a card for another video:
  `noReload: true` (the document survived — an in-page navigation), URL became the
  destination with `&t=`, `cardReplicaOpen: true`, playback observed holding at the card's
  second, exactly one `say-again-ui` mounted, and the extension's own console showed
  `navigation via native` for the destination — i.e. the DD-22 trigger routed the deck
  jump through the ordinary path with no special casing.
- 2026-07-25 — Implemented; typecheck clean, unit 414 green. Status → review.
