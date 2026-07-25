---
baseline_commit: acff648
surface:
  - packages/backend/src/http/routes/review-player.ts (the relay page)
  - packages/backend/src/app.ts (mounting it)
  - packages/extension/src/lib/review/embedded-player.ts (the bridge)
  - packages/extension/src/components/redesign/ReviewPlayer.vue (the media half)
  - packages/extension/src/components/redesign/ReviewSheet.vue (mediaAvailable gate)
  - packages/extension/src/entrypoints/content/App.vue, DashboardApp.vue (wiring, host pause)
  - packages/extension/src/lib/config.ts, wxt.config.ts (the relay URL)
  - packages/extension/e2e/{fixtures.ts,fake-backend/server.mjs,review-player.spec.ts}
---

# Story 12.4: The Review Card's Own Player

Status: review

> Last story of Epic 12. Branches off the epic integration branch and merges back into it.
> Gated on `docs/temp/review-embedded-player-feasibility.md`, whose verdict was
> **conditional-go**: the card can carry its own player, but only through a relay page
> served from an ordinary https origin.

## Story

As a language learner,
I want each review card to play its own moment right there in the panel,
so that one session can mix cards from different videos without ever reloading my YouTube page.

## Acceptance Criteria

**From the spec:** FR39; AC-16 (the playback half), AC-18, AC-95; DD-27; A-21; UX-DR-22;
SRS §4.17 "The card"; dd.md §5.3 (the relay route). Epic breakdown: `epics.md` Story 12.4.

### Story-local clarifications (AC 12.4.n)

- **AC 12.4.1** — The card frames the **relay**, and the relay frames the player. This is
  not indirection for its own sake: YouTube refuses to play its embed when the parent
  document is `youtube.com` (onError 152) or a `chrome-extension://` page (153). Measured
  in the feasibility note.
- **AC 12.4.2** — The relay accepts commands only from the YouTube origins and sets
  `frame-ancestors` to the same list; the extension accepts messages only from the relay's
  origin and addresses it by origin, never `'*'`.
- **AC 12.4.3** — The text-only floor is gated on an explicit `mediaAvailable` prop, not on
  slot presence: a slot that renders nothing still counts as "provided", and the floor has
  to be certain rather than incidental.
- **AC 12.4.4** — The verdict is **per card**. One video that refuses to play does not
  condemn the rest of the session.
- **AC 12.4.5** — Switching cards reuses the same relay frame (`load` again) rather than
  remounting it — that is what makes a cross-video session free of navigation.
- **AC 12.4.6** — On unmount the player is **stopped before** the listener is dropped, so
  closing the sheet can never leave audio playing in a detached frame.
- **AC 12.4.7** — `WXT_REVIEW_RELAY_URL` exists because the e2e harness must serve the
  relay over **https**: a page on `https://www.youtube.com` cannot frame an
  `http://localhost` origin (mixed content is blocked before the request). Production
  keeps the default `${WXT_BACKEND_URL}/review-player.html`.

## Tasks / Subtasks

- [x] `backend/src/http/routes/review-player.ts` — the static relay page + its script:
      builds the embed URL, relays play/pause/seek/state/error, validates origins both
      ways, and ships a CSP with `frame-ancestors` limited to the YouTube origins.
- [x] `backend/src/app.ts` — mounted at the root, unauthenticated.
- [x] `extension/src/lib/review/embedded-player.ts` — the bridge: typed commands, an
      origin-checked listener, the fatal-error set (including the undocumented 152/153),
      and `PLAYER_READY_TIMEOUT_MS`.
- [x] `components/redesign/ReviewPlayer.vue` — the media half: the relay frame, the
      "Playing the moment" chip, replay and loop, and the `unavailable` emit.
- [x] `components/redesign/ReviewSheet.vue` — the `mediaAvailable` gate (AC 12.4.3).
- [x] `content/App.vue` — fills the media slot, resets the verdict per card, and pauses the
      host page's own video for the duration of a session (AC-95). `DashboardApp.vue` does
      the same minus the pause (no player there).
- [x] `lib/config.ts` + `wxt.config.ts` — `REVIEW_RELAY_URL`, with the e2e override.
- [x] `e2e/fake-backend/server.mjs` — a stub relay speaking the same protocol, with
      `ok | error | never-ready | missing`.
- [x] `e2e/fixtures.ts` — serves the relay from `https://relay.sayagain.test`, proxied from
      the fake backend (AC 12.4.7).
- [x] Unit tests: `embedded-player.test.ts` (9) — commands, origin rejection, teardown,
      the fatal-code set.
- [x] `e2e/review-player.spec.ts` — 8 specs: load, cross-video with no navigation, host
      pause, replay, and four fallback paths.
- [x] `e2e/review-session.spec.ts` — the 12.2 "text-only" spec now provokes the floor via
      `reviewPlayer: 'error'`, since the card has a player from this story on
      (DEV_RULES §7.2 — the doc/test a change invalidates is fixed in the same branch).
- [x] `e2e/COVERAGE.md` — the story section, the harness notes, and what stays manual.
- [x] `entrypoints/background.ts` — the trailing sync pass from 12.3 now only runs when the
      outbox is non-empty (see Dev Notes).

## Dev Notes

### Scope fence — what this story is NOT

- **No scheduler, session or sync change** (12.1–12.3).
- **No real-YouTube test.** The harness drives a stub relay; YouTube's own behaviour stays
  manual/canary, as the feasibility note records.
- **No cram mode, no statistics, no library page** (T-8, T-63).

### The mixed-content lesson

The first harness attempt framed the fake backend directly and every player spec failed
with no visible error: Chrome blocks an `http` subframe inside an `https` page *before the
request*, so there is nothing in the network log to find. This is the same wall the
feasibility spike hit with `http://localhost`, and it is worth remembering the shape of the
symptom — a frame that simply never loads and never errors.

### A correction to story 12.3's trailing sync pass

12.3 made a request arriving mid-pass schedule a trailing pass. Run unconditionally, that
fires an extra authenticated pass for work the finished pass already covered — which
showed up here as an intermittent failure in `refresh.spec.ts` ("no second refresh"). The
first fix gated it on a non-empty outbox; that was still wrong, because a FAILED pass
leaves its ops queued. The final rule — gate on the finished pass having drained — was
settled during the forward-merge of main; see the note in the story 12.3 file.

### The suite has a drag-select flake worth naming

Across the full runs on this branch, exactly one spec failed per run and a different one
each time — `card-karaoke:63`, `strip:192`, `refresh:49`, `replay:15` — each passing on a
targeted re-run. Three of the four are drag-select based. The refresh one had a real cause
(fixed above); the rest look like pre-existing timing sensitivity under a loaded machine,
not anything this epic touches. Naming it here so the next person does not read a green
"187/188" as a mystery. Worth a dedicated stabilisation pass — recorded, not silently
re-run.

### Follow-up from Lev's live review: the moment is a SEGMENT

Reported 2026-07-25: the card just played on from the saved second and never stopped, Play
again only re-seeked (and still ran on), and Loop did nothing at all. The cause was that the
card had a start but no END — the first implementation looped on the player's `ENDED` state,
which fires at the end of the whole video, not of the moment.

Fixed by giving the embedded player the same narrow interface the host player exposes
(`getCurrentTime` / `seekTo` / `pause` / `play` / `getPlaybackRate`) and reusing **`useLoop`**
— the composable the capture popup, the strip pill and the deck already share. So the review
card's replay/loop is now the same behaviour by construction rather than a second
implementation: play once then pause, Play again once more then pause, Loop with a silent
gap, switching Loop off resumes.

Two supporting pieces: the relay now forwards the clock on every delivery that carries one
(state changes alone are far too rare to drive a segment), and `createPlayerClock`
interpolates between those bursts so `useLoop`'s per-frame poll has a position to read. The
segment END uses the project's existing `resolveLoopEnd` seam, which for a card from another
video resolves to the captionless fallback span — recorded as T-66, with storing the phrase's
real end at capture time as the proper fix.

### Second live-review finding: the card replayed the whole caption LINE

Reported 2026-07-25, straight after the segment fix landed: the moment now stopped, but it
played the entire caption line the phrase sat in rather than the phrase itself. Root cause:
the card stored only a START, so the segment end fell through to the shared captionless
span — which is, by construction, a line-sized window.

The card now carries `phrase_end_seconds`, computed at CAPTURE from the same per-word
timing the capture popup already uses (App.vue's `precisePhraseEndSec` was already drawing
exactly this distinction for cross-video deck replay — "a real phrase end vs the whole-line
fallback"). That is the only moment the phrase's extent is knowable: review replays inside
an embedded player with no transcript of its own.

Storage goes v2 -> v3 (additive, null for existing cards), the contract gains an optional
nullable field, and Supabase migration `008_cards_phrase_end_seconds` adds the column —
applied to the live project. Cards saved before this keep the fallback span; that residue
is what T-66 now records.

### Why the ready timeout is 6 s

It must outlast a cold embed on a slow line but not hold the learner up when the relay is
simply unreachable. The two "floor" specs bracket it: the `never-ready` case waits it out,
the `missing` case is decided by the 404 long before.

## File List

- `packages/backend/src/http/routes/review-player.ts` — new; `packages/backend/src/app.ts`
- `packages/extension/src/lib/review/embedded-player.ts`, `embedded-player.test.ts` — new
- `packages/extension/src/components/redesign/ReviewPlayer.vue` — new; `ReviewSheet.vue`
- `packages/extension/src/entrypoints/content/App.vue`, `DashboardApp.vue`
- `packages/extension/src/lib/config.ts`, `packages/extension/wxt.config.ts`
- `packages/extension/e2e/fixtures.ts`, `fake-backend/server.mjs`, `review-player.spec.ts` (new),
  `review-session.spec.ts`, `COVERAGE.md`

## Dev Agent Record

- Model: Claude (Opus 5), background session 2026-07-25, branch
  `story/12-4-review-embedded-player` (off the Epic 12 review branch tip).

## Change Log

- 2026-07-25 — Implemented. Extension unit 473, backend unit 226, typecheck clean; the 8 new
  e2e specs green and the full suite at 188 specs (187 green + one drag-select flake that
  passes on re-run — see Dev Notes). Status → review.
- 2026-07-25 (later) — Live-review fix: the saved moment is played as a segment via `useLoop`
  (play once then pause / Play again / Loop), with a relay clock and `createPlayerClock` to
  drive it. +9 unit tests (the clock) and +3 e2e specs (segment, Play again, Loop).
- 2026-07-25 (later still) — Second live-review fix: the segment is the saved PHRASE, not the
  caption line. `phrase_end_seconds` is captured at save time and stored on the card
  (contract, storage v3, Supabase 008); the review player uses it and falls back to the
  shared span only for cards that predate it. +4 unit tests, +2 e2e specs.
