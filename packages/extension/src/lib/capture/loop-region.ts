import { findSelectionEndMs, type TranscriptWord } from './timedtext'
import { LOOP_DEFAULT_SPAN_SEC } from '../tuning'

// Pure helper for the capture popup's Loop (Story 5.4 / T-53 — a plain repeat, no
// automatic looping or timing calibration). Given the transcript's ordered cue START
// times (ms) and the captured phrase's start (seconds), the loop END is the NEXT cue's
// start — i.e. the boundary of the cue the phrase falls in. When there is no usable
// transcript, or the phrase is in the last cue, fall back to a fixed span (tuned in
// lib/tuning.ts, §3) so Loop still works on captionless videos.

export function computeLoopEnd(
  cueStartsMs: number[],
  phraseStartSec: number,
  defaultSpanSec: number = LOOP_DEFAULT_SPAN_SEC,
): number {
  const tMs = phraseStartSec * 1000
  // Last cue whose start is at/before the phrase (cues are in chronological order).
  let idx = -1
  for (let i = 0; i < cueStartsMs.length; i++) {
    if (cueStartsMs[i] <= tMs) idx = i
    else break
  }
  const nextStart = idx >= 0 ? cueStartsMs[idx + 1] : undefined
  if (nextStart !== undefined && nextStart / 1000 > phraseStartSec) return nextStart / 1000
  return phraseStartSec + defaultSpanSec
}

// The single seam for "where does a loop/replay segment END (sec)". Both callers — the
// capture card / deck (a captured PHRASE) and the strip pill / line click (a WHOLE LINE) —
// go through here so the end-of-segment logic lives in ONE place:
//   • WHOLE LINE: omit `words`/`phraseText` → the boundary of the cue the start falls in
//     (the next cue's start), or a fixed span at the last cue / on a captionless video.
//   • CAPTURED PHRASE: pass the transcript `words` + the phrase `text` → the spoken end of
//     the phrase's LAST word (per-word timing), so a sub-phrase stops at the phrase and a
//     two-line phrase plays through to its real end. Falls back to the same cue boundary /
//     fixed span when per-word timing can't place it (manual captions / no transcript).
// Behaviour is exactly what the two call sites did inline before this seam existed — the
// phrase-vs-line difference is now a parameter, not two separate code paths.
export function resolveLoopEnd(opts: {
  cueStartsMs: number[]
  startSec: number
  words?: TranscriptWord[]
  phraseText?: string
  defaultSpanSec?: number
}): number {
  const { cueStartsMs, startSec, words, phraseText, defaultSpanSec } = opts
  if (words && phraseText !== undefined) {
    const endMs = findSelectionEndMs(words, phraseText, startSec * 1000)
    if (endMs !== undefined && endMs / 1000 > startSec) return endMs / 1000
  }
  return computeLoopEnd(cueStartsMs, startSec, defaultSpanSec)
}
