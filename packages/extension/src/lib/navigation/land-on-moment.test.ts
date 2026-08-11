import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { landOnMoment, cancelCurrentLanding } from './land-on-moment'
import { LAND_POLL_MS, LAND_TIMEOUT_MS, LAND_HOLD_FOR_CARD_MS } from '../tuning'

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
  afterEach(() => {
    // The current landing is module state (it belongs to the document, not to whoever
    // armed it), so it is retired between tests like any other shared fixture.
    cancelCurrentLanding()
    vi.useRealTimers()
  })

  it('places the moment immediately when the arriving media is already seekable', () => {
    const a = fakeArrival()
    landOnMoment(a.opts)

    expect(a.state.seeks).toEqual([TARGET])
    // Two things survive the landing: the watch that notices the card claiming the hold,
    // and the deadline that hands playback back if none ever does. The landing poll and
    // the arrival ceiling are both torn down.
    expect(vi.getTimerCount()).toBe(2)
    vi.advanceTimersByTime(LAND_HOLD_FOR_CARD_MS)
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
    vi.advanceTimersByTime(LAND_HOLD_FOR_CARD_MS)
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

  it('keeps waiting through the pre-arrival window and lands when the router gets there', () => {
    // BEFORE the first arrival, "not at the destination" is the normal state — the
    // router has simply not swapped yet — so the poll must survive it. This is the
    // behaviour the abandon-on-leave latch below must not break.
    const a = fakeArrival({ atDestination: false })
    landOnMoment(a.opts)

    vi.advanceTimersByTime(LAND_POLL_MS * 20)
    expect(a.state.seeks).toEqual([])

    a.state.atDestination = true
    vi.advanceTimersByTime(LAND_POLL_MS)
    expect(a.state.seeks).toEqual([TARGET])
  })

  it('abandons the landing for good once the user leaves the destination', () => {
    // The user clicks a deck card for video B, changes their mind mid-navigation and
    // goes to video C, then comes back to B from the start a minute later. The ceiling
    // is five minutes, so a watcher that only knew "not there yet" would still be armed
    // and would seek B to the abandoned moment and pause it. Having ARRIVED and then
    // left is the signal that this landing no longer belongs to anything the user asked
    // for.
    const a = fakeArrival({ media: null })
    landOnMoment(a.opts)

    // Arrived (the router swapped) but the destination media has not loaded yet, so
    // there is nothing to seek and the poll is still running.
    vi.advanceTimersByTime(LAND_POLL_MS * 2)
    expect(a.state.seeks).toEqual([])
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    // Off to another video — the landing is now dead.
    a.state.atDestination = false
    vi.advanceTimersByTime(LAND_POLL_MS)
    expect(vi.getTimerCount()).toBe(0)

    // ...and back on this video, from its beginning, with seekable media: still nothing.
    a.state.atDestination = true
    a.state.media = { hasMetadata: true, duration: DURATION }
    vi.advanceTimersByTime(LAND_TIMEOUT_MS)
    expect(a.state.seeks).toEqual([])
    expect(a.state.acts).toEqual([])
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
    vi.advanceTimersByTime(LAND_HOLD_FOR_CARD_MS * 2)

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
    vi.advanceTimersByTime(LAND_HOLD_FOR_CARD_MS / 4)
    a.state.playing = false // ...and pauses at the phrase end, deliberately

    vi.advanceTimersByTime(LAND_HOLD_FOR_CARD_MS * 2)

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

    vi.advanceTimersByTime(LAND_HOLD_FOR_CARD_MS)

    expect(a.state.acts).toEqual(['hold', 'release'])
    expect(a.state.playing).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does nothing once cancelled', () => {
    const a = fakeArrival({ media: { hasMetadata: false, duration: NaN } })
    const cancel = landOnMoment(a.opts)
    // The arrival poll and the ceiling are both live while we wait for metadata.
    expect(vi.getTimerCount()).toBe(2)

    cancel()
    // Cancelling tears both down on the spot.
    expect(vi.getTimerCount()).toBe(0)
    a.state.media = { hasMetadata: true, duration: DURATION }
    vi.advanceTimersByTime(LAND_TIMEOUT_MS)

    expect(a.state.seeks).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })
})

// One landing per DOCUMENT, owned here rather than by whoever armed it. The caller that
// retires a landing is usually not the caller that armed it: the toolbar switch cancels
// from the content entrypoint, whose adapter never navigates, and even a second deck
// jump normally comes from a rebuilt App.vue holding a fresh adapter. While the handle
// was a field on the adapter instance, both of those retired nothing.
describe('landOnMoment — the current landing belongs to the document', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    cancelCurrentLanding()
    vi.useRealTimers()
  })

  it('arming a second landing retires the first, with no handle passed between them', () => {
    const first = fakeArrival({ media: { hasMetadata: false, duration: NaN } })
    landOnMoment(first.opts)
    const second = fakeArrival({ media: { hasMetadata: false, duration: NaN } })
    landOnMoment(second.opts)

    // One landing's worth of timers (its poll and its ceiling), not two landings'.
    expect(vi.getTimerCount()).toBe(2)

    first.state.media = { hasMetadata: true, duration: DURATION }
    second.state.media = { hasMetadata: true, duration: DURATION }
    vi.advanceTimersByTime(LAND_POLL_MS)

    expect(first.state.seeks).toEqual([])
    expect(second.state.seeks).toEqual([TARGET])
  })

  it('cancelCurrentLanding retires a landing armed by someone else entirely', () => {
    const a = fakeArrival({ media: { hasMetadata: false, duration: NaN } })
    landOnMoment(a.opts) // the returned handle is deliberately thrown away
    expect(vi.getTimerCount()).toBe(2)

    cancelCurrentLanding()

    expect(vi.getTimerCount()).toBe(0)
    a.state.media = { hasMetadata: true, duration: DURATION }
    vi.advanceTimersByTime(LAND_TIMEOUT_MS)
    expect(a.state.seeks).toEqual([])
  })

  it('cancelling reaches the hold as well, so nothing restarts playback afterwards', () => {
    // The landing has already seeked and is holding the moment for the card. If the user
    // switches SayAgain off inside that window, the safety valve must not fire: handing
    // playback back would be the extension starting the video while it is switched off.
    const a = fakeArrival()
    landOnMoment(a.opts)
    expect(a.state.acts).toEqual(['hold'])

    cancelCurrentLanding()
    vi.advanceTimersByTime(LAND_HOLD_FOR_CARD_MS * 2)

    expect(a.state.acts).toEqual(['hold'])
    expect(a.state.playing).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does nothing at all when no landing is armed, however often it is called', () => {
    // The gate calls this on every switch-off, which a user can press repeatedly and
    // from a page that never made a deck jump. A throw here would take the rest of the
    // teardown — the page-level stylesheet removal — with it.
    expect(() => {
      cancelCurrentLanding()
      cancelCurrentLanding()
    }).not.toThrow()

    const a = fakeArrival({ media: { hasMetadata: false, duration: NaN } })
    landOnMoment(a.opts)
    cancelCurrentLanding()
    expect(() => cancelCurrentLanding()).not.toThrow()
    expect(vi.getTimerCount()).toBe(0)
  })
})
