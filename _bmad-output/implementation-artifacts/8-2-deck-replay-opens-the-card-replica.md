---
baseline_commit: 138bf9c1a94a3fce30f4a5a29fadbd0c8be264b6
surface:
  - packages/extension/src/entrypoints/content/App.vue (capture watcher, onCardsPlay, onMounted handoff)
  - packages/extension/src/lib/capture/use-subtitle-capture.ts (SelectedPhrase.preset type)
  - packages/extension/src/lib/translation/use-translation.ts (presetTranslation)
  - packages/extension/src/lib/storage/pending-card-replay-repository.ts (new)
  - packages/extension/e2e/deck-replay.spec.ts (new)
---

# Story 8.2: Deck Replay Opens the Card Replica

Status: review

## Story

As a language learner,
I want playing a saved card to bring back the full capture card at its moment,
so that I can re-practice a phrase with its translation without re-capturing or re-translating it.

> Before this story, clicking a card in the deck only replayed the fragment (same video) or hard-navigated with `?t=` (cross video) — the capture popup never reopened, so the phrase and its translation were invisible at the moment of practice. Now both paths reopen the popup as a **replica of the stored card**: prefilled phrase + stored translation + the saved (green-check) state, with **no translate request** (T-59 covers the language-mismatch case). Cross-video passes the intent through a **one-shot reload-surviving storage record** (`local:pendingCardReplay`, DD-17). The popup itself did not change — it is driven entirely by `selectedPhrase`, extended with an optional `preset` decided inside the single existing watcher (one enforcement boundary).

## Acceptance Criteria

**Verbatim from the epic (Story 8.2):** AC-76 (same video), AC-77 (cross video, one-shot), the normal-rules clause (UX-DR-15), the pending-translation fallback, and the T-59 language-mismatch clause — see `epics.md` Epic 8.

### Story-local clarifications (AC 8.2.n)

- **AC 8.2.1** — The same-video replay starts only after the `selectedPhrase` watcher's flush (`nextTick`): the watcher's `stopLoop()` must not kill the just-started playback.
- **AC 8.2.2** — The handoff consume is **clear-first**: the record is deleted before the videoId/TTL checks, so it can never fire twice even when the checks drop it. TTL = 2 minutes.
- **AC 8.2.3** — A failed handoff write still navigates (the pre-story behavior): the video opens at the moment, just without the auto-opened card.
- **AC 8.2.4** — On the destination page the one-time replay retries briefly (5 × 500 ms) while the player `<video>` appears, then gives up silently — the popup stays open and `?t=` already positioned the video.
- **AC 8.2.5** — A replica with a stored translation shows it even when **no native language is set at all** (the "Choose language" chip must not mask a stored translation).

## Tasks / Subtasks

- [x] `SelectedPhrase.preset` field (type-only) in `use-subtitle-capture.ts`.
- [x] `presetTranslation(text)` on `useTranslation` — token-bumped preset to `{status:'done'}`, discards late in-flight responses.
- [x] `pending-card-replay-repository.ts` — one-shot clear-first consume with videoId + TTL guards + unit tests (6).
- [x] `App.vue`: `openCardReplica`, async `onCardsPlay` (same-video replica + replay; cross-video awaited handoff write → navigate), watcher preset branch (`cardSaved = !!preset`, preset translation, first-capture hint untouched by replicas), `captureTranslationState` no-language guard, `onMounted` consume + `replayPendingCard` bounded retry.
- [x] E2E `deck-replay.spec.ts`: same-video replica + no `/translate`; T-59 language mismatch; cross-video reload + auto-open + one-shot (reload does not reopen); pending-translation fallback to the live pipeline.
- [x] Verify: typecheck ✓, unit 362/362 ✓, deck-replay spec 4/4 ✓, full e2e suite 131/131 ✓.

## Dev Notes

### Scope fence — what this story IS NOT (defer, do not build)

- No SPA (non-reload) cross-video navigation — T-10 stands; `navigateTo` untouched.
- No re-translate on language mismatch (T-59 records the decision + rejected alternative).
- No dedup/"jump to existing card" work; no deck/CardsPanel UI changes; no CapturePopup.vue changes.
- No cloud sync of the handoff record (device-local by nature).
- No changes to the background pending-translation retry.

### Design (DD-17 — recorded in dd.md)

- The intent rides ON the phrase (`SelectedPhrase.preset`) so the watcher's reset cascade and the intent are atomic — a separate ref was rejected (second piece of state to keep in lockstep).
- The watcher remains the ONLY place deciding translate-vs-preset; `CapturePopup` stays presentational and never learns about cards.
- In-memory `pending-upgrade` does not survive the full reload; `?t=` positions video but cannot open UI — hence the storage one-shot.

### Testing standards

- Unit: repository (one-shot, mismatch, TTL, no-videoId) + `presetTranslation` (immediate done, stale-guard).
- E2E: fake backend counts `/translate` (`backendState().counts.translate`) — the no-call assertions are direct; the `&fixture=` param rides through `navigateTo`, so the cross-video full reload is served from the local snapshot.
- The pending-translation e2e asserts the LIVE pipeline result (echoed translation) rather than an exact request count — the background pending-retry legitimately races the popup's own request.

## File List

- `packages/extension/src/lib/capture/use-subtitle-capture.ts` — `SelectedPhrase.preset`
- `packages/extension/src/lib/translation/use-translation.ts` (+ `.test.ts`) — `presetTranslation`
- `packages/extension/src/lib/storage/pending-card-replay-repository.ts` (+ `.test.ts`) — new
- `packages/extension/src/entrypoints/content/App.vue` — wiring
- `packages/extension/e2e/deck-replay.spec.ts` — new

## Dev Agent Record

- Model: Claude (Opus 4.8), background bmad session 2026-07-23.
- Verification: typecheck ✓; unit 362/362 ✓; `deck-replay.spec.ts` 4/4 ✓; full e2e suite 131/131 ✓.
- One e2e iteration: the pending-translation test raced the background retry (echoed translation substring-matched the row) — fixed with `exact: true` + race-tolerant assertions.

## Post-review fix — hydration/ad resilience (2026-07-23)

Manual testing (Lev) surfaced that on a real watch page the cross-video replica **flashed and vanished**: it appeared, then YouTube's hydration (URL churn dropping `?t=`, adding params) and the pre-roll ad each rebuilt the whole content-script app (`wxt:locationchange` → remount), tearing the just-opened card down with the one-shot record already consumed. Two-layer fix (DD-17 updated):

- **`pending-card-replay-latch.ts` (new)** — an in-memory `ReplayLatch` that survives app re-mounts within one document (gone after a full reload). The first mount consumes the storage record and sets the latch; every later remount re-opens the replica from the latch until the user dismisses it. One-shot on a plain reload still holds (latch gone + record consumed).
- **Ad-aware opener** — `resolvePendingReplay` → `armPendingReplay` polls (`PENDING_REPLAY_POLL_MS`) and opens the card only once the real target video is on screen: `adapter.getCurrentVideoId()` matches, `!adapter.isAdPlaying()`, player present, `document.readyState === 'complete'`. So the card appears **after** the ad, not over it. The one-time replay fires only on the first open (`latch.opened`), so a later remount never yanks playback back.
- **Latch retirement** — the `selectedPhrase` watcher clears the latch the moment the user dismisses the card (→ null) or captures a different phrase, so it never fights the user.
- Tests: `pending-card-replay-latch.test.ts` (unit); `deck-replay.spec.ts` gains "the replica survives a hydration remount and appears only AFTER the ad" (simulates the ad via the `ad-showing` class + a `history.replaceState` remount). typecheck ✓, unit 366 ✓, deck-replay 5/5 ✓.

## Post-review fix — cross-video replay covers the PHRASE, not the whole line (2026-07-23)

Manual testing found that on a cross-video "play again" the arrival replay spoke the **whole caption line** instead of the saved phrase. Cause: on the destination page the transcript loads *after* the video is ready, so `replayPendingCard` fired before `transcriptStore.words` existed → `resolveLoopEnd` fell back to the cue (line) boundary. Fix: `replayPendingCard` now waits (bounded, ~8s) for the phrase to resolve to a **precise per-word end** (`precisePhraseEndSec`, surfacing `findSelectionEndMs`) before replaying, so it covers exactly the phrase and pauses — like Loop / Play again. The card is open meanwhile (video force-paused), so the wait is invisible. A manual / line-level track never resolves precisely → after the deadline it replays with the existing fallback. E2E: `deck-replay.spec.ts` gains "the auto-replay covers the saved PHRASE and pauses, not the whole line".

## Change Log

- 2026-07-23 — Story implemented on `story/8-2-deck-replay-opens-card` (stacked on 8.1); Status → review.
- 2026-07-23 — Post-review fix: hydration/ad-remount resilience (in-memory latch + ad-aware opener); DD-17/AC-77 updated.
- 2026-07-23 — Post-review fix: cross-video arrival replay waits for per-word timing so it replays the PHRASE, not the whole caption line.
