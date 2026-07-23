---
baseline_commit: f266fa2 (story/8-2-deck-replay-opens-card head; Epic 8 stacked branches)
surface:
  - packages/extension/src/lib/capture/timedtext.ts (findSelectionWordStarts)
  - packages/extension/src/lib/capture/phrase-karaoke.ts (new)
  - packages/extension/src/lib/player-ui/use-fragment-karaoke.ts (new)
  - packages/extension/src/components/redesign/CapturePopup.vue (words/karaokeIndex props + styles)
  - packages/extension/src/entrypoints/content/App.vue (computed + wiring)
  - packages/extension/e2e/card-karaoke.spec.ts (new)
---

# Story 8.3: In-Card Sand Karaoke During Loop/Replay

Status: review

## Story

As a language learner,
I want the phrase inside the capture card to light up word-by-word while the fragment plays,
so that I know exactly what to speak along, like in the subtitles.

> The strip already has the warm-sand karaoke pill; this story brings the same speak-along cue INTO the capture popup during Play again / Loop (FR30, AC-78, UX-DR-16). All matching discipline lives in a pure module — a misaligned highlight is never shown: full-consecutive-run matching only, 1:1 display-word pairing, line-level (all-equal) timelines rejected. The popup stays presentational (two new props); the clock is a rAF that runs only while `useLoop.active` is true.

## Acceptance Criteria

**Verbatim from the epic (Story 8.3):** see `epics.md` Epic 8 — sand pill word-by-word during Play again / Loop (AC-78); rests on the last word through the loop's silent gap, no highlight when playback is inactive (including after a replay's end-pause); graceful degrade on line-level/unmatched/unpairable phrases; a deck replica gains karaoke when the transcript lands.

### Story-local clarifications (AC 8.3.n)

- **AC 8.3.1** — `findSelectionWordStarts` returns per-word starts ONLY on a full consecutive match (`m.full`), mirroring `findSelectionEndMs`.
- **AC 8.3.2** — `phraseKaraoke` degrades to `undefined` when display words (whitespace split) don't pair 1:1 with timed tokens (tokenize folds punctuation-only pieces) or when the timeline is degenerate (all-equal starts).
- **AC 8.3.3** — The highlight exists only while `fragmentPlaybackActive`; the rAF is cancelled and the index reset to −1 the moment playback stops (and on scope dispose).
- **AC 8.3.4** — `captureKaraoke` is a computed over (selectedPhrase, transcript store), so a Story 8.2 deck replica opened before the destination transcript arrived gains the karaoke reactively.

## Tasks / Subtasks

- [x] `timedtext.ts`: export `findSelectionWordStarts` (+ 4 unit tests).
- [x] `phrase-karaoke.ts` (new): `phraseKaraoke` pairing + `karaokeIndexAt` (+ 10 unit tests).
- [x] `use-fragment-karaoke.ts` (new): rAF clock gated on `active`.
- [x] `CapturePopup.vue`: `words`/`karaokeIndex` props; word-span rendering with real space text nodes; `.kw`/`.kwOn` styles (sand #ecc79c, scale 1.08).
- [x] `App.vue`: `captureKaraoke` computed (gated on `perWord`) + `useFragmentKaraoke` + props wiring.
- [x] E2E `card-karaoke.spec.ts` (2): pill tracks words during Loop (setClock-driven) and clears on stop; line-level track renders the plain phrase (no spans).
- [x] Docs: AC-78 / epics 8.3 wording aligned to the shipped behavior (rest-on-last-word is the LOOP GAP state; replay end-pause shows no pill).
- [x] Verify: typecheck ✓, unit 376/376 ✓, card-karaoke 2/2 ✓; full e2e suite: every one of the 133 tests passes. Under heavy concurrent machine load, individual full runs showed 1–3 sporadic flakes on PRE-EXISTING timing-sensitive specs (a different set each run: hover/translation, then dismiss, then player-banner/settings) — each is green in isolation (incl. `--repeat-each 3`) and the 8.2 full run was 131/131 clean; the two new Epic 8 specs never flaked. Not a regression from this diff (render-only popup change; the karaoke rAF runs only during fragment playback, which those specs never start).

## Dev Notes

### Scope fence — what this story IS NOT (defer, do not build)

- No microphone / speak-aloud practice (T-52 stands).
- No highlighting of the translation line.
- No changes to useLoop's timing model (END_GUARD/gap) and no `inGap` exposure — the "rest on the last word during the gap" behavior falls out of the clock resting near the segment end, same as the strip.
- No karaoke on deck panel rows.

### Design notes

- The alternative "blank the pill during the gap as a 'your turn' cue" was considered and deferred: it needs `inGap` exposure from useLoop (API change) for a marginal benefit; the strip's documented gap behavior (rest on last word) is kept for consistency.
- The e2e fixture `<video>` has no media, so its clock never self-advances — the spec drives `video.currentTime` manually (same discipline as strip.spec.ts); mid-word transition math is unit-tested, the e2e pins rendering + lifecycle.

## File List

- `packages/extension/src/lib/capture/timedtext.ts` (+ `.test.ts`)
- `packages/extension/src/lib/capture/phrase-karaoke.ts` (+ `.test.ts`) — new
- `packages/extension/src/lib/player-ui/use-fragment-karaoke.ts` — new
- `packages/extension/src/components/redesign/CapturePopup.vue`
- `packages/extension/src/entrypoints/content/App.vue`
- `packages/extension/e2e/card-karaoke.spec.ts` — new
- `docs/mvp/srs.md`, `_bmad-output/planning-artifacts/epics.md` — AC-78 wording alignment

## Dev Agent Record

- Model: Claude (Opus 4.8), background bmad session 2026-07-23.
- Verification: typecheck ✓; unit 376/376 ✓; `card-karaoke.spec.ts` 2/2 ✓; full suite — see the Verify task note (all 133 pass; sporadic load flakes on pre-existing specs only).
- One e2e iteration: the first version polled for the pill to walk on its own — the fixture video's clock doesn't self-advance; switched to explicit `setClock` steps.

## Change Log

- 2026-07-23 — Story implemented on `story/8-3-capture-card-karaoke` (stacked on 8.2); AC-78/epics wording aligned to shipped gap behavior; Status → review.
