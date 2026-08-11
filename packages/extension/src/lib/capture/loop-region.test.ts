import { describe, it, expect } from 'vitest'
import { computeLoopEnd, resolveLoopEnd } from './loop-region'
import { LOOP_DEFAULT_SPAN_SEC } from '../tuning'
import type { TranscriptWord } from './timedtext'

describe('computeLoopEnd', () => {
  // Cue starts in ms: cues at 0–2s, 2–5s, 5–9s, 9s–end.
  const cues = [0, 2000, 5000, 9000]

  it('returns the next cue boundary as the loop end', () => {
    expect(computeLoopEnd(cues, 3)).toBe(5) // 3s sits in [2s,5s) → end 5s
    expect(computeLoopEnd(cues, 0)).toBe(2) // exactly on a boundary → next boundary
    expect(computeLoopEnd(cues, 6.5)).toBe(9)
  })

  it('falls back to a fixed span for a phrase in the last cue', () => {
    expect(computeLoopEnd(cues, 10)).toBe(10 + LOOP_DEFAULT_SPAN_SEC)
  })

  it('falls back to a fixed span with no transcript', () => {
    expect(computeLoopEnd([], 4)).toBe(4 + LOOP_DEFAULT_SPAN_SEC)
  })

  it('honors a custom span', () => {
    expect(computeLoopEnd([], 4, 3)).toBe(7)
  })
})

describe('resolveLoopEnd', () => {
  const cues = [0, 2000, 5000, 9000]
  // A per-word run: "alpha bravo charlie delta" spoken 1.0s / 1.5s / 2.0s / 2.6s.
  const words: TranscriptWord[] = [
    { w: 'alpha', startMs: 1000 },
    { w: 'bravo', startMs: 1500 },
    { w: 'charlie', startMs: 2000 },
    { w: 'delta', startMs: 2600 },
  ]

  it('whole-line mode (no words) is the cue boundary — same as computeLoopEnd', () => {
    expect(resolveLoopEnd({ cueStartsMs: cues, startSec: 3 })).toBe(computeLoopEnd(cues, 3))
    expect(resolveLoopEnd({ cueStartsMs: cues, startSec: 3 })).toBe(5)
  })

  it('phrase mode ends at the spoken end of the phrase’s last word', () => {
    // "alpha bravo" → ends at the start of the next word "charlie" (2.0s), NOT the cue
    // boundary at 5s.
    expect(resolveLoopEnd({ cueStartsMs: cues, startSec: 1, words, phraseText: 'alpha bravo' })).toBe(2)
  })

  it('phrase mode falls back to the cue boundary when the phrase is not found', () => {
    expect(resolveLoopEnd({ cueStartsMs: cues, startSec: 3, words, phraseText: 'not in transcript' })).toBe(
      computeLoopEnd(cues, 3),
    )
  })

  it('honors a custom fallback span in whole-line mode', () => {
    expect(resolveLoopEnd({ cueStartsMs: [], startSec: 4, defaultSpanSec: 3 })).toBe(7)
  })
})
