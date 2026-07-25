import { describe, it, expect } from 'vitest'
import { createPlayerClock } from './embedded-player'

// The clock exists because the embedded player reports its position only in bursts, while
// useLoop polls a position every frame. Everything below is about that gap.
function harness() {
  let now = 1_000
  const clock = createPlayerClock(() => now)
  return { clock, advance: (ms: number) => { now += ms } }
}

describe('createPlayerClock', () => {
  it('holds the last reported position while paused', () => {
    const { clock, advance } = harness()
    clock.onProgress(12, { playing: false })
    advance(5_000)
    expect(clock.getCurrentTime()).toBe(12)
  })

  it('interpolates from the wall clock while playing', () => {
    const { clock, advance } = harness()
    clock.onProgress(12, { playing: true })
    advance(500)
    expect(clock.getCurrentTime()).toBeCloseTo(12.5, 6)
    advance(500)
    expect(clock.getCurrentTime()).toBeCloseTo(13, 6)
  })

  it('scales interpolation by the playback rate', () => {
    const { clock, advance } = harness()
    clock.onProgress(10, { playing: true, rate: 2 })
    advance(1_000)
    expect(clock.getCurrentTime()).toBeCloseTo(12, 6)
    expect(clock.getPlaybackRate()).toBe(2)
  })

  it('re-anchors on every report, so drift cannot accumulate', () => {
    const { clock, advance } = harness()
    clock.onProgress(10, { playing: true })
    advance(1_000)
    // The player says it is actually at 30 (the user scrubbed) — the clock must follow it,
    // not its own extrapolation.
    clock.onProgress(30, { playing: true })
    expect(clock.getCurrentTime()).toBeCloseTo(30, 6)
    advance(200)
    expect(clock.getCurrentTime()).toBeCloseTo(30.2, 6)
  })

  it('freezes the INTERPOLATED position when playback stops, not the last reported one', () => {
    // The bug this guards: pausing 900 ms after the last report must stop at ~10.9, not
    // snap back to 10 — otherwise a segment would look like it ended early.
    const { clock, advance } = harness()
    clock.onProgress(10, { playing: true })
    advance(900)
    clock.setPlaying(false)
    advance(5_000)
    expect(clock.getCurrentTime()).toBeCloseTo(10.9, 6)
  })

  it('resumes advancing from where it froze', () => {
    const { clock, advance } = harness()
    clock.onProgress(10, { playing: true })
    advance(500)
    clock.setPlaying(false)
    advance(2_000)
    clock.setPlaying(true)
    advance(500)
    expect(clock.getCurrentTime()).toBeCloseTo(11, 6)
  })

  it('reset pins the position (a seek lands exactly, with no leftover drift)', () => {
    const { clock, advance } = harness()
    clock.onProgress(10, { playing: true })
    advance(1_000)
    clock.reset(42)
    expect(clock.getCurrentTime()).toBeCloseTo(42, 6)
  })

  it('keeps the last known rate when a report omits it', () => {
    const { clock, advance } = harness()
    clock.onProgress(10, { playing: true, rate: 1.5 })
    clock.onProgress(11, { playing: true })
    advance(1_000)
    expect(clock.getPlaybackRate()).toBe(1.5)
    expect(clock.getCurrentTime()).toBeCloseTo(12.5, 6)
  })

  it('ignores a nonsense rate rather than freezing time', () => {
    const { clock, advance } = harness()
    clock.onProgress(10, { playing: true, rate: 0 })
    advance(1_000)
    expect(clock.getPlaybackRate()).toBe(1)
    expect(clock.getCurrentTime()).toBeCloseTo(11, 6)
  })
})
