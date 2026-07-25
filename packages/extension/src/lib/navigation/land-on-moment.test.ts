import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { landOnMoment, LAND_POLL_MS, LAND_TIMEOUT_MS, HOLD_FOR_CARD_MS } from './land-on-moment'

// Pure timing over injected probes — `environment: 'node'`, fake timers, no DOM.

const TARGET = 120
const DURATION = 1200

type Media = { hasMetadata: boolean; duration: number } | null

/** A stand-in for the arriving player, scripted per test. */
function fakeArrival(
  over: { atDestination?: boolean; ad?: boolean; media?: Media; time?: number } = {},
) {
  const state = {
    atDestination: over.atDestination ?? true,
    ad: over.ad ?? false,
    media: 'media' in over ? (over.media as Media) : { hasMetadata: true, duration: DURATION },
    time: over.time ?? 0,
    playing: true,
    seeks: [] as number[],
    acts: [] as string[],
  }
  return {
    state,
    opts: {
      target: TARGET,
      isAtDestination: () => state.atDestination,
      isAdPlaying: () => state.ad,
      media: () => state.media,
      getTime: () => state.time,
      seek: (to: number) => {
        state.seeks.push(to)
        state.time = to
      },
      hold: () => {
        state.playing = false
        state.acts.push('hold')
      },
      isPlaying: () => state.playing,
      release: () => {
        state.playing = true
        state.acts.push('release')
      },
    },
  }
}

describe('landOnMoment', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('places the moment immediately when the arriving media is already seekable', () => {
    const a = fakeArrival()
    landOnMoment(a.opts)

    expect(a.state.seeks).toEqual([TARGET])
    // Two things survive the landing: the watch that notices the card claiming the hold,
    // and the deadline that hands playback back if none ever does. The landing poll and
    // the arrival ceiling are both torn down.
    expect(vi.getTimerCount()).toBe(2)
    vi.advanceTimersByTime(HOLD_FOR_CARD_MS)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits for the destination media, then lands exactly once', () => {
    // Until metadata arrives a seek would not stick — this is the window the user
    // currently spends watching the opening of the video.
    const a = fakeArrival({ media: { hasMetadata: false, duration: NaN } })
    landOnMoment(a.opts)

    vi.advanceTimersByTime(LAND_POLL_MS * 5)
    expect(a.state.seeks).toEqual([])

    a.state.media = { hasMetadata: true, duration: DURATION }
    vi.advanceTimersByTime(LAND_POLL_MS)
    expect(a.state.seeks).toEqual([TARGET])

    // The poll is torn down on landing — no second seek, ever.
    vi.advanceTimersByTime(LAND_POLL_MS * 10)
    expect(a.state.seeks).toEqual([TARGET])
    vi.advanceTimersByTime(HOLD_FOR_CARD_MS)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('never scrubs while the player still holds the video we navigated away from', () => {
    // The router flips the URL synchronously but swaps the media a beat later. Seeking
    // in that window moved the PREVIOUS video's timeline — observed live.
    const a = fakeArrival({ media: null })
    landOnMoment(a.opts)

    vi.advanceTimersByTime(LAND_POLL_MS * 10)
    expect(a.state.seeks).toEqual([])

    a.state.media = { hasMetadata: true, duration: DURATION }
    vi.advanceTimersByTime(LAND_POLL_MS)
    expect(a.state.seeks).toEqual([TARGET])
  })

  it('waits out an ad without scrubbing it', () => {
    const a = fakeArrival({ ad: true, media: { hasMetadata: true, duration: 20 } })
    landOnMoment(a.opts)

    vi.advanceTimersByTime(LAND_POLL_MS * 20)
    expect(a.state.seeks).toEqual([])

    a.state.ad = false
    a.state.media = { hasMetadata: true, duration: DURATION }
    vi.advanceTimersByTime(LAND_POLL_MS)
    expect(a.state.seeks).toEqual([TARGET])
  })

  it('does nothing while the router is still on the video we came from', () => {
    const a = fakeArrival({ atDestination: false })
    landOnMoment(a.opts)

    vi.advanceTimersByTime(LAND_POLL_MS * 10)
    expect(a.state.seeks).toEqual([])
  })

  it('refuses a target at the very end, which would run the video out', () => {
    // Observed live during Story 11.3: seeking within a couple of seconds of the end
    // finishes the video and autoplay carries the user to a different one.
    const a = fakeArrival({ media: { hasMetadata: true, duration: TARGET + 1 } })
    landOnMoment(a.opts)

    expect(a.state.seeks).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('leaves the position alone once the destination is past its beginning', () => {
    // Either the user started watching or the DD-17 opener got there first. The ceiling
    // is generous (a long pre-roll can delay arrival), so this guard is what keeps a
    // late arrival from yanking someone who has settled in.
    const a = fakeArrival({ time: 90 })
    landOnMoment(a.opts)

    vi.advanceTimersByTime(LAND_TIMEOUT_MS)
    expect(a.state.seeks).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('still lands after a long unskippable pre-roll', () => {
    const a = fakeArrival({ ad: true, media: { hasMetadata: true, duration: 193 } })
    landOnMoment(a.opts)

    // Live testing hit a 193-second unskippable pre-roll — the ceiling must outlast it.
    vi.advanceTimersByTime(193_000)
    expect(a.state.seeks).toEqual([])

    a.state.ad = false
    a.state.media = { hasMetadata: true, duration: DURATION }
    vi.advanceTimersByTime(LAND_POLL_MS)
    expect(a.state.seeks).toEqual([TARGET])
  })

  it('gives up at the ceiling, leaving the DD-17 opener to place the position', () => {
    const a = fakeArrival({ media: { hasMetadata: false, duration: NaN } })
    landOnMoment(a.opts)

    vi.advanceTimersByTime(LAND_TIMEOUT_MS)
    expect(vi.getTimerCount()).toBe(0)

    a.state.media = { hasMetadata: true, duration: DURATION }
    vi.advanceTimersByTime(LAND_TIMEOUT_MS)
    expect(a.state.seeks).toEqual([])
  })

  it('holds the moment so the card, not the arrival, plays it', () => {
    // Without the hold the phrase is heard twice: once because we landed on it and
    // playback carried on, and again when the card opens and replays it.
    const a = fakeArrival()
    landOnMoment(a.opts)

    expect(a.state.seeks).toEqual([TARGET])
    expect(a.state.acts).toEqual(['hold'])
    expect(a.state.playing).toBe(false)
  })

  it('leaves playback alone once the card has claimed the hold', () => {
    const a = fakeArrival()
    landOnMoment(a.opts)

    // The card opened and started the fragment — exactly what the hold was for.
    a.state.playing = true
    vi.advanceTimersByTime(HOLD_FOR_CARD_MS * 2)

    expect(a.state.acts).toEqual(['hold'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not restart the video when the card pauses at the end of the phrase', () => {
    // The card's replay plays the phrase and then PAUSES at its end by design. A safety
    // that judged by "is it playing right now?" would land in that pause, decide nobody
    // took the hold, and start the video underneath the user — which is exactly what
    // Lev reported: a couple of seconds of pause and then playback carrying on.
    const a = fakeArrival()
    landOnMoment(a.opts)

    a.state.playing = true // the card starts the fragment
    vi.advanceTimersByTime(HOLD_FOR_CARD_MS / 4)
    a.state.playing = false // ...and pauses at the phrase end, deliberately

    vi.advanceTimersByTime(HOLD_FOR_CARD_MS * 2)

    expect(a.state.acts).toEqual(['hold'])
    expect(a.state.playing).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('hands playback back if no card ever claims the hold', () => {
    // The card was dismissed, its record expired, the app failed to mount — whatever the
    // reason, the user must not be left staring at a frozen frame.
    const a = fakeArrival()
    landOnMoment(a.opts)
    expect(a.state.playing).toBe(false)

    vi.advanceTimersByTime(HOLD_FOR_CARD_MS)

    expect(a.state.acts).toEqual(['hold', 'release'])
    expect(a.state.playing).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does nothing once cancelled', () => {
    const a = fakeArrival({ media: { hasMetadata: false, duration: NaN } })
    const cancel = landOnMoment(a.opts)

    cancel()
    a.state.media = { hasMetadata: true, duration: DURATION }
    vi.advanceTimersByTime(LAND_TIMEOUT_MS)

    expect(a.state.seeks).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })
})
