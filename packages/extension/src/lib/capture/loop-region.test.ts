import { describe, it, expect } from 'vitest'
import { computeLoopEnd, LOOP_DEFAULT_SPAN_SEC } from './loop-region'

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
