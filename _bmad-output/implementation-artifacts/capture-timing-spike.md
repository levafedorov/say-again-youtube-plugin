# Capture-timing spike — handoff notes

> **RESOLVED 2026-06-19** via `planning-artifacts/sprint-change-proposal-2026-06-19.md`.
> Variant chosen: `timedtext-mainworld-body` (json3 response-body sniffer), merged to
> `mvp-code-qa`. DD §4.2/§4.3, epics A-11, Stories 1.2/1.3 and considerations (T-23 rewrite,
> T-24 added) are updated. The offset figures below (2.2 / 2.0) are **superseded** by
> 0.3 s (json3 spoken time) / 0.75 s (no-answer fallback). Retained for history only.

> Working notes for continuing in a fresh context. **Not** the formal decision
> doc — DD §4.3 / considerations.md / story edits are deliberately deferred
> until a variant is chosen (see "BMAD state" below). Baseline commit: `45c2d59`
> on branch `mvp-code-qa`.

## Problem

Replay (story 1.3) lands **late** — it jumps to a point where the phrase was
already spoken. Root cause is the timestamp mechanism in **DD §4.3**: it records
the time a caption **appears in the DOM**, but YouTube auto-captions appear
~1–2 s after the words are spoken, so the recorded time is systematically late.
The head-start offset only partially compensates. SRS 4.2 / AC-02 ("seek within
±1 s") is therefore **not met** — we are fixing the implementation, not changing
the requirement.

## Investigation conclusions (verified in the live page console)

- Native `video.textTracks` is **empty** — YouTube renders captions itself, so
  the clean browser path is unavailable.
- The real timing source is YouTube's **`/api/timedtext` file in `fmt=json3`**:
  per word it has `tStartMs` (+ per-word `tOffsetMs`) = the **real spoken time**,
  not the display time. Whole video, one file, fetched when captions load.
- A bare fetch of the track's `baseUrl` returns **empty** — it lacks the `pot`
  (proof-of-origin) token the player adds. So we must piggyback on the player's
  own request.
- The player's **signed URL re-fetches fine** from our context (confirmed: 74 KB
  json). `fmt` is **not** in the signed params, so we can force `&fmt=json3`.
- Word-by-word DOM indexing is possible but only ever yields **appearance time**,
  not spoken time — it needs a fudge offset and can't be frame-accurate.

## Prototype branches (all build green; off `mvp-code-qa`)

| Branch | Approach | Extra permission | Notes |
|---|---|---|---|
| `proto/word-index-dom` | DOM word indexing: stamp each `.ytp-caption-segment` word at its appearance, once (by element identity). | — | Has **debug logs**. Offset `HEAD_START_SEC = 2.0` in `word-timings.ts`. Appearance time → inherently a bit late; needs the offset. |
| `proto/timedtext-webrequest` | json3 via `webRequest` (background captures URL → re-fetch → parse). | **`webRequest`** | **Dropped** from consideration — no advantage over main-world, costs a permission. |
| `proto/timedtext-mainworld-url` | json3 via `world:MAIN` sniffer that forwards the request **URL**; isolated side re-fetches as json3. | — | Real spoken time. |
| `proto/timedtext-mainworld-body` | json3 via `world:MAIN` sniffer that forwards the response **body**; parsed directly, no re-fetch. | — | Real spoken time. Offset `HEAD_START_SEC = 2.2`. Most network-independent. |

Shared json3 code: `lib/capture/timedtext.ts` (parse + selection→time match).
Common contract: `lib/capture/timing-source.ts` (`CaptionTimingSource`);
`use-subtitle-capture.ts` calls it, falls back to `currentTime − 0.75` if no answer.

## Evaluation so far (user testing on real videos)

- **body and url: ~90% accurate**, identical (same json3 times). `webRequest`
  not tested (dropped).
- The ~10% misses are two shapes:
  1. **whole sentence skipped** → almost certainly our matcher picking a *later*
     repeat of the phrase/word (it prefers latest occurrence ≤ currentTime, but
     the on-screen word was spoken ~1.5 s earlier). **Fixable in `timedtext.ts`.**
  2. **first word dropped** → first selected word likely failed to tokenize/match
     (punctuation/number/line-break), so the match starts at word 2. Note: with a
     2.2 s head-start a true first-word match can't land late → points to matching,
     not timing. **Fixable.**
- Inherent floor: ASR word boundaries aren't perfect, so 100% isn't realistic,
  but ~95 %+ looks reachable by tightening the matcher (anchor on the longest
  matched word-run instead of dropping to one word; bias disambiguation to the
  "now − 1..3 s" window).

## Open decisions (for the user)

1. **body vs url** as the final json3 mechanism (accuracy identical; body =
   no re-fetch / takes player's format; url = lighter page footprint / re-fetches).
2. **Tighten the matcher now** (claw back part of the 10%) or accept ~90% for MVP.
3. Remove the debug logs (currently in `proto/word-index-dom`).

## Known caveats / risks

- Depends on YouTube's internal json3 format + the player fetching it — inherent
  fragility for any YouTube extension; mitigation is **graceful degradation**
  (already: fall back to `currentTime − offset`, never crash/block — DD §4.9).
- `world:MAIN` content scripts: Chrome OK; **Firefox needs ≥128** (manifest
  currently `strict_min_version: 109` → MAIN-world won't run on older Firefox).
- Store review: low rejection risk for the main-world variants (no extra
  permission, official `world:MAIN`, bundled code).

## BMAD state — resume here

We are **mid `bmad-correct-course`**, paused on purpose to build prototypes first.
Checklist sections 1–4 are effectively done (trigger, epic impact = none beyond
1.2/1.3, artifact impact, path = Option 1 "direct adjustment"; classification
**Moderate**). **Not yet produced:** the Sprint Change Proposal + user approval.

When a variant is chosen, resume `bmad-correct-course` to produce the proposal,
then apply edits:
- **DD §4.3** — replace the appearance-time/WeakMap mechanism with json3 timedtext.
- **DD §4.2** — adapter gains caption-timing capability (note: `seekTo` already
  drifted to `: boolean` in story 1.3).
- **DD §8 / manifest** — only if the `webRequest` variant were chosen (it's not).
- **considerations.md** — new trade-off (T-24): json3/main-world fragility.
- **Stories 1.2 (re-open via correct-course) + 1.3** — capture mechanism change;
  AC-02 ±1 s is the acceptance target.
