// Pure helper for the capture popup's Loop (Story 5.4 / T-53 — a plain repeat, no
// automatic looping or timing calibration). Given the transcript's ordered cue START
// times (ms) and the captured phrase's start (seconds), the loop END is the NEXT cue's
// start — i.e. the boundary of the cue the phrase falls in. When there is no usable
// transcript, or the phrase is in the last cue, fall back to a fixed span so Loop still
// works on captionless videos.
export const LOOP_DEFAULT_SPAN_SEC = 6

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
