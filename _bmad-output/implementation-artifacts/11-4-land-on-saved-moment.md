---
baseline_commit: 9f927e3
surface:
  - packages/extension/src/lib/navigation/land-on-moment.ts (new — pure landing poll)
  - packages/extension/src/lib/adapters/youtube-player-adapter.ts (media-swap detection, wiring)
---

# Story 11.4: The Deck Jump Begins At The Saved Moment

Status: review

> Follow-up to Story 11.3, opened by Lev's live report. Branches off the
> `review/epic-11-native-navigation-trigger` tip.

## Story

As a language learner,
I want the destination video to start at my saved moment,
so that a deck jump lands me where I saved instead of showing me the opening first.

> Lev: "когда я нажимаю на карточку в колоде я переношусь сначало видео начинает играть
> с самого начала а потом переносит меня на место сохранения. Хотелось бы сразу попадать
> на место сохранения." Removing the reload (11.3) exposed this: YouTube starts every
> video at 0, and the DD-17 opener only places the position once the whole page has
> settled (`document.readyState === 'complete'`, no ad, player present) — seconds later.

## Acceptance Criteria

**From the spec:** AC-90 (extended), DD-23 (extended), FR34. Holds AC-77, AC-87.
Epic breakdown: `epics.md` Story 11.4.

### Story-local clarifications (AC 11.4.n)

- **AC 11.4.1** — The saved moment is placed at the earliest instant a seek can stick —
  when the destination media reports `readyState >= HAVE_METADATA` — not after the page
  has settled.
- **AC 11.4.2** — Nothing is seeked while the player still holds the video we navigated
  away from. The URL changes synchronously; the media swaps later, and the gap is
  detected by comparing `currentSrc` against the value captured before navigating.
- **AC 11.4.3** — An ad is never paused or scrubbed; the landing waits it out and places
  the moment when the real video starts (AC-87, DD-21).
- **AC 11.4.4** — The moment is held (paused) the instant it is placed, so it is played
  ONCE — by whoever opens the card — instead of twice: once by our arrival and again by
  the card's replay. If nothing claims the hold within `HOLD_FOR_CARD_MS`, playback is
  handed back rather than leaving the user on a frozen frame.
- **AC 11.4.5** — The moment is placed only while the destination is still at its
  beginning (≤5 s). Past that the position belongs to the user or to the DD-17 opener.
- **AC 11.4.6** — A target within `END_MARGIN_S` of the video's end is refused outright.

## Tasks / Subtasks

- [x] `lib/navigation/land-on-moment.ts` — pure injectable landing poll + its constants.
- [x] `lib/navigation/land-on-moment.test.ts` — 10 fake-timer cases, one per constraint.
- [x] `youtube-player-adapter.ts` — capture `currentSrc` before navigating; wire
      `landOnMoment` into the in-page branch of `navigateTo`.
- [x] Docs: DD-23 extended with the four constraints and why each exists; AC-90 extended;
      epics.md Story 11.4.

## Dev Notes

### Every constraint here is a live failure, not a design instinct

Each rule in `land-on-moment.ts` was written after watching it break on real YouTube:

1. **Seeking on URL change scrubbed the PREVIOUS video.** The router flips the URL
   synchronously and swaps the media a beat later. The trace showed the seek landing on
   the source video's timeline (`t=120 dur=1251` — the duration of the video being left).
   Fixed by comparing `currentSrc` with the value captured before navigating.
2. **Holding the video paused wedged the player.** The first cut paused repeatedly while
   waiting for metadata, to suppress the unwanted opening. Live, the destination then sat
   at `readyState=0, duration=NaN` and never started at all. Reverted entirely: YouTube
   owns play/pause during a navigation.
3. **A 30-second ceiling was too short.** A live run hit a 193-second unskippable
   pre-roll; the landing timed out and the old late path did the work. The ceiling is now
   minutes.
4. **Which is only safe because of the start-window guard.** With a ceiling that long, a
   late tick could otherwise yank a user who had settled in. The moment is placed only
   while the destination is still within its first few seconds.

### Scope fence — what this story IS NOT

- NOT changing the DD-17 replay opener; it remains the backstop when the early landing
  does not get there first (a very long ad, or a slow destination).
- NOT touching the dashboard deck, which still reloads by design (DD-23, Story 11.3).
- NOT changing playback state anywhere — position only.
- NO new e2e: the fixtures have no YouTube router, so the in-page branch this hangs off
  cannot be exercised there. Covered by unit tests plus live verification.

## File List

- `packages/extension/src/lib/navigation/land-on-moment.ts` — new
- `packages/extension/src/lib/navigation/land-on-moment.test.ts` — new
- `packages/extension/src/lib/adapters/youtube-player-adapter.ts` — media-swap detection + wiring
- `docs/mvp/dd.md`, `docs/mvp/srs.md`, `_bmad-output/planning-artifacts/epics.md`

## Dev Agent Record

- Model: Claude (Fable 5), background session 2026-07-25, branch
  `story/11-4-land-on-saved-moment` (off the Epic 11 review branch tip).

## Change Log

- 2026-07-25 — **Live verification, real extension on real youtube.com** (Playwright,
  loaded dev build, muted). Watch page → deck → Play on a card saved at 2:00 of another
  video: the destination media's **very first observed sample is already at t=120**, with
  no sample showing playback from 0 at 200 ms trace granularity — the reported artefact is
  gone. `noReload: true`, card replica reopened. A second run against an ad-heavy pair
  produced the 193-second pre-roll that drove the ceiling change.
- 2026-07-25 — **Second report from Lev, same session:** the landing worked, but "сначало
  это место проигрвается само посебе а только потом карточка его ловит и проигрвает
  снова" — the moment played twice, because two mechanisms now arrive at it: this landing
  (fast, position only, playback continues) and the DD-17 opener a beat later (opens the
  card and replays the fragment). Fixed by holding the moment on landing: the video is
  paused the instant the position is placed, so playback is started once, by whoever
  opens the card. A safety timer hands playback back if nothing claims the hold.
  **Live-verified:** the destination lands at the saved second and reports `PAUSED`, the
  card replica opens, and the safety release fires when the card does not claim it.
  **Not verified live:** the exact card-open latency, and therefore that the hold window
  is comfortably longer than it — every attempt drew a long unskippable pre-roll (20 s,
  113 s, 193 s across runs) that ended the observation window first. Lev tests on a video
  without ads and is better placed to confirm the end-to-end feel.
- 2026-07-25 — **Third report from Lev:** "вконце проигрывания фразы происходит пауза пару
  секунд и потом проигрывание идёт дальше. хотелось бы чтоб оставалось на паузе". The
  safety valve was the culprit, and the bug was in how it judged: it asked "is the video
  playing *right now*?" at its deadline. The card's replay plays the phrase and then
  **pauses at its end by design**, so a deadline landing inside that pause read as "nobody
  claimed the hold" and started the video underneath the user. Fixed by latching whether
  playback ever started at all during the hold window; a deliberate pause after that is
  the card's business. Unit test reproduces the exact sequence (card plays → card pauses
  → deadline passes → nothing restarts).
  **Live-verified:** the destination lands at the saved second, PAUSED, with the card
  replica already open. **Not verified live:** the full play-then-stay-paused sequence —
  the ad-free test videos available stalled at `readyState` 1 and never advanced their
  position, so the phrase never actually played. Lev's own ad-free video is the reliable
  check here.
- 2026-07-25 — Implemented; typecheck clean, unit 428 green (414 + 14 new). Status → review.
