# Sprint Change Proposal — Capture timing: json3 timedtext via main-world sniffer

**Date:** 2026-06-19
**Author:** Dev (correct-course, resumed)
**Change scope classification:** Moderate (direct adjustment — Option 1)
**Status:** Approved 2026-06-19 — decision (1) = add `timedtext.test.ts`; decision (2) = keep Stories 1.2/1.3 at `review`, re-verify against AC-02. — **EXECUTED.** Approval is not delivery, and this file listed an edit set across seven documents with no record that it was ever applied; it was. The `world:MAIN` json3 sniffer (`packages/extension/src/entrypoints/timedtext-sniffer.content.ts`) is the capture path that ships today, Stories 1.2 and 1.3 are `done`, and `epic-1-retro-2026-06-21.md:48` records the correct-course as complete.

> **One consequence of this change is still open — DW-9.** A `world:MAIN` content script needs **Firefox 128**, and `packages/extension/wxt.config.ts:60` still declares `strict_min_version: '109.0'`. On Chrome this is a non-issue; before any Firefox release the minimum must be raised to 128 or a Firefox-compatible capture path provided. Tracked in `_bmad-output/implementation-artifacts/deferred-work.md` as **DW-9**, which is where it stays — this file is a record, not a task list.

---

## 1. Issue Summary

Replay (Story 1.3) lands **late** — it jumps to a point where the phrase has already been spoken. Root cause is the timestamp mechanism specified in **DD §4.3** and **epics A-11**: it records the time a caption **appears in the DOM** (via a `MutationObserver` + `WeakMap`), but YouTube auto-captions appear ~1–2 s after the words are spoken, so the recorded time is systematically late. The head-start offset only partially compensates.

Consequence: **SRS 4.2 / AC-02** ("seek to the phrase timestamp within ±1 second") is **not met**.

This was investigated during a capture-timing spike (`_bmad-output/implementation-artifacts/capture-timing-spike.md`). The spike confirmed (in the live page console) that:
- Native `video.textTracks` is empty (YouTube renders captions itself).
- The real timing source is YouTube's `/api/timedtext` track in `fmt=json3`, which carries each word's **real spoken** start time (`tStartMs` / per-word `tOffsetMs`) — not display time.
- A bare re-fetch of the track URL fails (missing `pot` token), so we must read the body of the player's own request.

We are **fixing the implementation, not changing the requirement** — AC-02's ±1 s target is unchanged.

## 2. Impact Analysis

**Epic impact:** Epic 1 only. No change to Epics 2–4.

**Story impact:**
- **Story 1.2** (Subtitle Detection & Phrase Card) — status `review`. Capture mechanism changes substantially (ACs, tasks, dev notes, file list). Re-open for re-verification against AC-02.
- **Story 1.3** (Replay from Phrase Card) — status `review`. Minor: dev-note references to the old timestamp module; `seekTo: boolean` already correct.

**Artifact conflicts (documents describing the now-removed mechanism):**
- DD §4.3 — capture timestamp mechanism.
- DD §4.2 — `VideoPlayerAdapter` interface (also has drift from Story 1.3).
- epics.md A-11 — additional requirement restating the mechanism.
- considerations.md — T-23 describes the deleted mechanism; T-24 (new) already records the json3 trade-off.
- capture-timing-spike.md — working notes; offsets stale.

**Not impacted:** SRS (the ±1 s requirement holds). Epics FR6 / NFR3 unchanged.

**Technical impact (already on `mvp-code-qa`):** the chosen variant is implemented and merged. New modules: `timedtext-sniffer.content.ts` (world:MAIN), `timedtext.ts` (parse + match), `transcript-source-mainworld-body.ts` (CaptionTimingSource), `timing-source.ts` (interface). Removed: `caption-timestamps.ts`, `resolve-timestamp.ts` (+test), `adapter.getSubtitleContainer`. No new browser permission (manifest unchanged: `host_permissions: youtube` only).

## 3. Recommended Approach

**Direct adjustment (Option 1).** The fix is a like-for-like replacement of the timing source behind the existing `CaptionTimingSource` seam; requirements and epic scope are unchanged. No rollback (the new code is already validated at ~90% accuracy in user testing), no MVP scope change.

- **Effort:** documentation alignment only (code already merged). Re-verify Stories 1.2/1.3 against AC-02.
- **Risk:** dependency on YouTube's internal json3 format and the player fetching it — inherent fragility for any YouTube extension; mitigated by graceful degradation (fall back to `currentTime − offset`, never crash — DD §4.9). `world:MAIN` content scripts need Firefox ≥128 (manifest currently `strict_min_version: 109`) — tracked as a follow-up, not part of this proposal.
- **Accuracy:** ~90% in user testing; tightening the matcher to ~95%+ is explicitly deferred for MVP.

## 4. Detailed Change Proposals

### 4.1 — DD §4.2 (VideoPlayerAdapter)

**OLD (interface block + note):**
```ts
interface VideoPlayerAdapter {
  getCurrentTime(): number
  seekTo(timestamp: number): void
  getCurrentVideoInfo(): { platform: string; videoId: string; videoTitle: string; videoUrl: string }
  navigateTo(videoUrl: string, timestamp: number): void
  getSubtitleContainer(): Element | null
}
```

**NEW:**
```ts
interface VideoPlayerAdapter {
  getCurrentTime(): number
  seekTo(timestamp: number): boolean   // typed failure: false = player element absent
  getCurrentVideoInfo(): { platform: string; videoId: string; videoTitle: string; videoUrl: string }
  navigateTo(videoUrl: string, timestamp: number): void

  // Caption DOM capabilities — all knowledge of the platform's caption markup
  // lives behind these, so capture/observer code stays platform-agnostic.
  getPlayerRoot(): Element | null
  isWithinSubtitle(node: Node | null): boolean
  getCaptionSegment(node: Node | null): Element | null
  isCaptionSegment(node: Node): boolean
  findCaptionSegments(root: ParentNode): Element[]
  getSubtitleSelectableCss(): string
}
```
*Rationale:* `seekTo` returns `boolean` (the typed-failure contract from Story 1.3). `getSubtitleContainer` is removed — subtitle-area tests now go through `isWithinSubtitle` / `getPlayerRoot`. The caption-DOM methods are the seam used by the capture subsystem and the deferred DOM word-index fallback (§4.3, considerations T-24).

### 4.2 — DD §4.3 (Capture subsystem)

**OLD (second bullet — "Timestamps — indexed per caption line"):**
> a `MutationObserver` records `video.currentTime` in a `WeakMap` keyed by each caption line (`.ytp-caption-segment`) as it appears in the DOM. The card timestamp is the appearance time of the line containing the **first selected word**, **minus a small head-start** (~0.5–1 s) … If no indexed entry exists, fall back to `currentTime − offset`.

**NEW:**
> **Timestamps — real spoken time from the json3 caption track:** YouTube's player fetches its caption track as a timedtext `json3` payload carrying each word's *real spoken* start time (`tStartMs` / per-word `tOffsetMs`) — unlike DOM appearance time, which lags the audio by ~1–2 s. A `world:MAIN` content script sniffs the player's own timedtext **response body** and forwards it (via `postMessage`) to the isolated content script, which parses it (`timedtext.ts`) and, on selection, matches the selected phrase to its words and returns the spoken start time **minus a small head-start (~0.3 s)**. No extra browser permission is needed (we piggyback on the player's own request — no re-fetch). This is a `CaptionTimingSource` (`timing-source.ts`) behind a stable seam so additional sources can be chained later. **Graceful degradation:** if the track was missed (fetched before the sniffer installed, served from cache, or non-json3) the source yields no answer and capture falls back to `currentTime − 0.75 s`, never crashing or blocking (§4.9). A DOM word-index source (caption appearance time) is the documented future fallback (considerations T-24), not in the MVP.

*(The drag-fix bullet is unchanged.)*

### 4.3 — epics.md A-11

**OLD:**
> A-11: The `MutationObserver` in the capture subsystem records `video.currentTime` per caption line in a WeakMap; timestamp = caption appearance time minus ~0.5–1 s head-start. Drag conflict resolution: …

**NEW:**
> A-11: The capture subsystem derives the phrase timestamp from the **real spoken time** in YouTube's json3 timedtext track: a `world:MAIN` sniffer forwards the player's timedtext response body to the content script, which parses it and matches the selection to its words, then seeks to the spoken start minus a ~0.3 s head-start (no extra permission; falls back to `currentTime − 0.75 s` if the track is unavailable). Drag conflict resolution: block `mousemove` propagation in capture phase and `preventDefault` on `dragstart` inside the caption area; CSS overrides `user-select`/`cursor` on caption selectors.

### 4.4 — Story 1.2 (Subtitle Detection & Phrase Card)

**AC 5 — OLD:**
> **Given** a new caption line appears in the YouTube subtitle DOM, **When** the MutationObserver fires, **Then** `video.currentTime` is recorded in a WeakMap keyed by that caption element.

**AC 5 — NEW:**
> **Given** the YouTube player fetches its caption track (json3 timedtext), **When** a `world:MAIN` sniffer observes the request, **Then** the raw timedtext body is forwarded to the content script and parsed into an ordered list of words with their real spoken start times (`tStartMs`/`tOffsetMs`).

**AC 6 — OLD:**
> **Then** the timestamp is the recorded appearance time of the caption line containing the first selected word, minus a head-start offset of approximately 0.5–1 second; if no recorded time exists, the fallback is `currentTime − offset`.

**AC 6 — NEW:**
> **Then** the timestamp is the **real spoken start time** of the first selected word (matched against the parsed json3 words), minus a ~0.3 s head-start; if the timedtext track is unavailable, the fallback is `currentTime − 0.75 s`. The ±1 s replay accuracy of AC-02 is the acceptance target.

**Tasks / File list / Dev Notes — change summary** (replace the appearance-time machinery with the json3 modules):
- Task 1: drop the `getSubtitleContainer` bullet; the adapter exposes the caption-DOM methods (`getPlayerRoot`/`isWithinSubtitle`/`getCaptionSegment`/`isCaptionSegment`/`findCaptionSegments`/`getSubtitleSelectableCss`) and `seekTo(): boolean`.
- Task 2: **replace** "caption-timestamps.ts (MutationObserver + WeakMap)" and "resolve-timestamp.ts (+ `CAPTION_HEAD_START_SEC = 0.75`)" with: `timedtext-sniffer.content.ts` (world:MAIN body sniffer), `timedtext.ts` (parse json3 + match selection→spoken time), `transcript-source-mainworld-body.ts` (`CaptionTimingSource`, `HEAD_START_SEC = 0.3`), `timing-source.ts` (interface). The `currentTime − 0.75 s` no-answer fallback lives in `use-subtitle-capture.ts`.
- Task 6 (unit tests): the pure unit under test is now `timedtext.ts` (parse + selection match), not `resolve-timestamp.ts`. *(Decision point — see §6.)*
- Dev Notes "Timestamp design": rewrite to the json3 mechanism; remove the WeakMap/`resolveTimestamp`/`REPLAY_OFFSET_SEC = 7` narrative. Keep T-12 (per-line vs per-word precision) note.
- File-structure block: swap the removed files for the new ones above.

### 4.5 — Story 1.3 (Replay from Phrase Card)

**Dev Notes (`use-subtitle-capture.ts`) — OLD:**
> The timestamp is already `resolveTimestamp(...)`'d with the ~0.75 s head-start, so replay lands just *before* the phrase …

**NEW:**
> The timestamp is already resolved by the json3 `CaptionTimingSource` (spoken time − ~0.3 s head-start; or the `currentTime − 0.75 s` fallback when the track is unavailable), so replay lands just *before* the phrase. The replay path passes it through verbatim — do not re-apply any offset.

*(`seekTo: boolean` and the replay-error wiring are unchanged and already correct.)*

### 4.6 — considerations.md (T-23 rewrite; T-24 already added)

**T-23 — OLD** describes the deleted appearance-time mechanism (`resolveTimestamp`, "subtitle display timestamp minus 0.75 s").

**T-23 — NEW** (forward-looking; no removed-code references):

| Col | Content |
|---|---|
| MVP choice | A fixed head-start offset, no dynamic calibration: 0.3 s on the json3 spoken-time source and 0.75 s on the no-answer fallback. No per-video / audio-onset measurement. |
| What we give up | Replay can land slightly early or late — a constant can't fit every video. Most felt on the crude no-answer fallback and on very long auto-caption lines. |
| Full / target | Measure the real gap between caption time and audio onset (Web Audio API / heuristic) and adjust the offset dynamically, or let the user calibrate. |
| Revisit when | Timing feel is consistently off in user testing; ties to per-word timestamps (T-12). |

### 4.7 — capture-timing-spike.md

Add a top banner: **RESOLVED 2026-06-19** via this proposal. Variant chosen: `timedtext-mainworld-body` (json3), merged to `mvp-code-qa`. Offsets in the doc (2.2 / 2.0) are superseded by 0.3 (json3) / 0.75 (no-answer fallback). Retained for history only.

## 5. Implementation Handoff

**Scope:** Moderate → apply edits (Dev) with the doc set re-aligned, then re-verify.

**Deliverables / edit set:** DD §4.2, DD §4.3, epics.md A-11, Story 1.2 (ACs 5–6 + tasks/file-list/dev-notes), Story 1.3 (dev-note), considerations T-23, capture-timing-spike.md banner.

**Success criteria:**
- All artifacts describe the json3 main-world-body mechanism; no document references `caption-timestamps`, `resolve-timestamp`/`resolveTimestamp`, the appearance-time WeakMap, or `getSubtitleContainer`.
- Stories 1.2 and 1.3 re-verified against **AC-02 (±1 s)** on real videos before moving from `review` to `done`.

## 6. Open decisions for approval

1. **Story 1.2 unit-test task (Task 6):** the old test (`resolve-timestamp.test.ts`) was deleted with the module, so the package currently has **no capture tests**. Options: (a) add a `timedtext.test.ts` covering json3 parse + selection→time match (pure, no DOM — fits DD-11), or (b) accept no capture unit tests for MVP and note it. *Recommend (a)* — it is pure logic and is exactly the ~10% miss area.
2. **Story status:** keep 1.2 / 1.3 at `review` and re-verify against AC-02, or re-open 1.2 to `in-progress`? *Recommend keep at `review`* (code is already merged; only doc alignment + manual re-verification remain).
